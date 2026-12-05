import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/db'
import { checkSimpleRateLimit } from '@/lib/rate-limit'
import { sendRecoveryReminder } from '@/lib/recovery/send'
import { createOrUpdateJourney } from '@/lib/recovery/journeys/service'
import { canSendToIdentity } from '@/lib/recovery/journeys/service'
import {
  normalizeRecipientEmail,
  normalizeRecipientPhone,
} from '@/lib/recovery/recipients'

export const dynamic = 'force-dynamic'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
}

/** Per-merchant window for the manual send action. */
const USER_MAX_REQUESTS = 10
const USER_WINDOW_MS = 5 * 60 * 1000
/** Per-cart window: one cart can only be nudged so often. */
const CART_MAX_REQUESTS = 3
const CART_WINDOW_MS = 60 * 60 * 1000

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, max) : null
}

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: CORS_HEADERS })
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS })
}

/**
 * Merchant-triggered "send this reminder now".
 *
 * The merchant picks one of their own carts and asks us to deliver the
 * reminder immediately, instead of waiting for the next sweep. Everything the
 * message contains is resolved from our own database:
 *   • the cart must belong to the signed-in merchant's store,
 *   • the recipient must be a consented identity of that same store (matched
 *     through the cart's own journey or contact fields) — a caller can never
 *     name a phone number or email address to message,
 *   • the discount code must be one of the merchant's own campaign codes,
 *   • the journey must belong to the merchant's store.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return json({ message: 'Unauthorized' }, 401)
    }

    const userRate = await checkSimpleRateLimit(`recovery-send-now:${session.user.id}`, {
      maxRequests: USER_MAX_REQUESTS,
      windowMs: USER_WINDOW_MS,
    })
    if (!userRate.allowed) {
      return json({ message: 'Too many requests. Please try again later.' }, 429)
    }

    const body = await req.json().catch(() => ({}))
    const cartRef = text((body as any).cartId, 255)
    const storeRef = text((body as any).storeId, 255)
    if (!cartRef) {
      return json({ message: 'cartId is required' }, 400)
    }

    // The store is always the signed-in merchant's own store.
    let store: any = null
    if (storeRef) {
      store = await prisma.store.findFirst({ where: { id: storeRef, userId: session.user.id } })
    }
    if (!store) {
      store = await prisma.store.findFirst({
        where: { userId: session.user.id },
        orderBy: { createdAt: 'asc' },
      })
    }
    if (!store) {
      return json({ message: 'Store not found' }, 404)
    }

    const cartRate = await checkSimpleRateLimit(`recovery-send-now-cart:${store.id}:${cartRef}`, {
      maxRequests: CART_MAX_REQUESTS,
      windowMs: CART_WINDOW_MS,
    })
    if (!cartRate.allowed) {
      return json({ message: 'Too many requests for this cart. Please try again later.' }, 429)
    }

    // The cart must belong to this merchant: address it by internal id or by
    // the storefront cart token, always scoped to the merchant's store.
    const cart = await prisma.cart.findFirst({
      where: {
        storeId: store.id,
        OR: [{ id: cartRef }, { cartId: cartRef }],
      },
    })
    if (!cart) {
      return json({ message: 'Cart not found' }, 404)
    }

    // Resolve the recipient from our own records: the journey that owns this
    // cart first, then the consented identity matching the cart's contact.
    const identity = await resolveCartIdentity(store.id, cart)
    if (!identity) {
      return json(
        { message: 'This shopper has not consented to reminders yet. Ask them to opt in first.' },
        409,
      )
    }

    const emailGate = await canSendToIdentity(identity, 'email')
    const whatsappGate = await canSendToIdentity(identity, 'whatsapp')
    if (!emailGate.ok && !whatsappGate.ok) {
      return json(
        { message: 'This shopper has not consented to reminders yet. Ask them to opt in first.' },
        409,
      )
    }

    // Only the merchant's own campaign codes may be attached to the message.
    const requestedCode = text((body as any).discountCode, 64)
    let discountCode: string | null = null
    if (requestedCode) {
      const campaign = await prisma.campaign.findFirst({
        where: { storeId: store.id, discountCode: requestedCode },
        select: { id: true },
      })
      if (campaign) discountCode = requestedCode
    }

    const journey = await createOrUpdateJourney({
      storeId: store.id,
      journeyType: 'checkout_abandon',
      customerIdentityId: identity.id,
      cartId: cart.id,
      priority: 10,
      delayMinutes: 60,
      rescheduleImmediate: false,
      metadata: { source: 'merchant_send_now' },
    })

    const result = await sendRecoveryReminder({
      cartId: cart.id,
      identity,
      store,
      cart,
      journeyId: journey?.id || null,
      meta: { discountCode },
    })

    return json({
      ok: result.ok,
      channel: result.channel,
      reason: result.reason,
      messageId: result.messageId,
      journeyId: journey?.id || null,
    })
  } catch (err: any) {
    console.error('[RECOVERY_SEND_NOW]', err)
    return json({ message: 'Internal server error' }, 500)
  }
}

/**
 * The consented identity that owns this cart.
 *
 * Order matters: the journey link is the authoritative link, the contact
 * fields are only a fallback. Both are restricted to the merchant's store.
 */
async function resolveCartIdentity(storeId: string, cart: any): Promise<any | null> {
  const journey = await prisma.recoveryJourney.findFirst({
    where: { storeId, cartId: cart.id },
    orderBy: { createdAt: 'desc' },
    select: { customerIdentityId: true },
  })
  if (journey?.customerIdentityId) {
    const linked = await prisma.customerIdentity.findFirst({
      where: { id: journey.customerIdentityId, storeId },
    })
    if (linked) return linked
  }

  const email = normalizeRecipientEmail(cart.customerEmail)
  const phone = normalizeRecipientPhone(cart.customerPhone)
  if (!email && !phone) return null

  const candidates = await prisma.customerIdentity.findMany({
    where: { storeId },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      consentEmail: true,
      consentWhatsApp: true,
      consentSms: true,
      optedOutAt: true,
      suppressed: true,
    },
  })

  for (const candidate of candidates) {
    const candidateEmail = normalizeRecipientEmail(candidate.email)
    const candidatePhone = normalizeRecipientPhone(candidate.phone)
    if ((email && candidateEmail && email === candidateEmail)
      || (phone && candidatePhone && phone === candidatePhone)) {
      return candidate
    }
  }
  return null
}
