import { createHash } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { cleanCustomerName } from '@/lib/names'
import { checkSimpleRateLimit, clientIp } from '@/lib/rate-limit'
import { resolveActiveStoreIdByShopDomain } from '@/lib/stores/resolve-by-domain'
import {
  normalizeRecipientEmail,
  normalizeRecipientPhone,
  recordRecipientConsent,
} from '@/lib/recovery/recipients'
import { createOrUpdateJourney } from '@/lib/recovery/journeys/service'
import { sendOptInConfirmation, sendRecoveryReminder } from '@/lib/recovery/send'

export const dynamic = 'force-dynamic'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
}

/** Per-IP window for the public storefront endpoint. */
const IP_MAX_REQUESTS = 10
const IP_WINDOW_MS = 5 * 60 * 1000
/** Per-contact window: one contact can only ask for so many confirmations. */
const CONTACT_MAX_REQUESTS = 5
const CONTACT_WINDOW_MS = 60 * 60 * 1000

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
 * Public storefront "send my reminder" request.
 *
 * The shopper types their contact, ticks the channels they consent to and
 * presses one button. We record the consent, link it to their cart and send
 * the reminder straight away instead of waiting for the next sweep.
 *
 * This endpoint is public (it runs on the merchant storefront), so it is
 * deliberately narrow:
 *   • the shop must resolve to a real connected store,
 *   • the contact is rate-limited per IP AND per contact,
 *   • the consent that comes back must actually apply to the contact that was
 *     submitted (a mismatched email/phone must never be messaged),
 *   • the cart is resolved by the store's own cart token, so no cart from
 *     another merchant can be touched,
 *   • product/cart copy is read from our own database, never from the request.
 */
export async function POST(request: NextRequest) {
  try {
    const ipRate = await checkSimpleRateLimit(`recovery_reminder_set_${clientIp(request.headers)}`, {
      maxRequests: IP_MAX_REQUESTS,
      windowMs: IP_WINDOW_MS,
    })
    if (!ipRate.allowed) {
      return json({ message: 'Too many requests. Please try again later.' }, 429)
    }

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return json({ message: 'Invalid request' }, 400)
    }

    const shop = text((body as any).shop, 255)
    if (!shop) return json({ message: 'shop is required' }, 400)

    const storeId = await resolveActiveStoreIdByShopDomain(prisma, shop)
    if (!storeId) return json({ message: 'Store not found' }, 404)

    const store = await prisma.store.findUnique({
      where: { id: storeId },
      select: {
        id: true,
        name: true,
        domain: true,
        currency: true,
        platform: true,
        isActive: true,
      },
    })
    if (!store) return json({ message: 'Store not found' }, 404)

    const email = normalizeRecipientEmail(text((body as any).email, 320))
    const phone = normalizeRecipientPhone(text((body as any).phone, 40))
    const name = cleanCustomerName(text((body as any).name, 120), email)
    const consentEmail = (body as any).consentEmail === true
    const consentWhatsApp = (body as any).consentWhatsApp === true

    if (consentEmail && !email) {
      return json({ message: 'A valid email is required for email reminders' }, 400)
    }
    if (consentWhatsApp && !phone) {
      return json({ message: 'A valid phone number is required for WhatsApp reminders' }, 400)
    }
    if (!consentEmail && !consentWhatsApp) {
      return json({ message: 'Choose at least one reminder channel' }, 400)
    }
    if (!email && !phone) {
      return json({ message: 'Enter an email or phone number' }, 400)
    }

    const contactKey = email || phone!.replace(/\D/g, '')
    const contactHash = createHash('sha256').update(contactKey).digest('hex').slice(0, 24)
    const contactRate = await checkSimpleRateLimit(`recovery_reminder_set_contact_${contactHash}`, {
      maxRequests: CONTACT_MAX_REQUESTS,
      windowMs: CONTACT_WINDOW_MS,
    })
    if (!contactRate.allowed) {
      return json({ message: 'Too many requests. Please try again later.' }, 429)
    }

    const identity = await recordRecipientConsent({
      storeId,
      email,
      phone,
      name,
      source: 'storefront_reminder_opt_in',
      consentEmail,
      consentWhatsApp,
      overrideOptOut: false,
    })
    if (!identity) {
      return json({ message: 'Could not save your reminder preference' }, 400)
    }

    // The consent must apply to the contact that was actually submitted. If it
    // does not, the stored identity belongs to somebody else and must never be
    // messaged with this request.
    const identityEmail = normalizeRecipientEmail(identity.email)
    const identityPhone = normalizeRecipientPhone(identity.phone)
    const emailApplied =
      consentEmail &&
      (!identityEmail || email === identityEmail) &&
      identity.consentEmail === true
    const whatsappApplied =
      consentWhatsApp &&
      (!identityPhone || phone === identityPhone) &&
      identity.consentWhatsApp === true
    if (!emailApplied && !whatsappApplied) {
      return json(
        { message: 'These details do not match the saved contact. Check your email or phone and try again.' },
        400,
      )
    }

    // The cart is addressed by the store's own cart token, so a token from
    // another merchant can never resolve here.
    const cartToken = text((body as any).cartToken, 255) || text((body as any).cartId, 255)
    let linkedCart = null as Awaited<ReturnType<typeof prisma.cart.findFirst>> | null
    if (cartToken) {
      linkedCart = await prisma.cart.findFirst({
        where: { storeId, cartId: cartToken },
      })
      if (linkedCart) {
        const update: {
          customerEmail?: string
          customerPhone?: string
          customerName?: string
        } = {}
        if (!linkedCart.customerEmail && email) update.customerEmail = email
        if (!linkedCart.customerPhone && phone) update.customerPhone = phone
        if (!linkedCart.customerName && name) update.customerName = name
        if (Object.keys(update).length > 0) {
          const updated = await prisma.cart
            .update({ where: { id: linkedCart.id }, data: update })
            .catch(() => null)
          if (updated) linkedCart = { ...linkedCart, ...updated }
        }
      }
    }

    // A double submit must not create a second journey while the first send is
    // still in flight. Mirror the storefront opt-in: look for a recent reminder
    // on either requested channel before creating or sending anything.
    const channelsWanted = [
      ...(whatsappApplied ? (['whatsapp'] as const) : []),
      ...(emailApplied ? (['email'] as const) : []),
    ]
    let alreadyRemindedRecently = false
    if (linkedCart && channelsWanted.length > 0) {
      const recent = await prisma.recoveryJourney
        .findFirst({
          where: {
            storeId,
            cartId: linkedCart.id,
            createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
            status: { in: ['SCHEDULED', 'SENT'] },
            reminders: {
              some: {
                channel: { in: [...channelsWanted] },
                sentAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
              },
            },
          },
          select: { id: true },
        })
        .catch(() => null)
      alreadyRemindedRecently = Boolean(recent)
    }

    // Keep a journey for follow-ups, but deliver this immediate reminder only once.
    let journey: { id: string } | null = null
    if (linkedCart && !alreadyRemindedRecently && (emailApplied || whatsappApplied)) {
      journey = await createOrUpdateJourney({
        storeId,
        journeyType: 'checkout_abandon',
        customerIdentityId: identity.id,
        cartId: linkedCart.id,
        priority: 10,
        delayMinutes: 60,
        rescheduleImmediate: false,
        metadata: { source: 'storefront_reminder_opt_in' },
      })
    }

    // Claim the journey before sending. The sweep uses the same atomic claim,
    // so it cannot deliver a second copy while this request is in flight.
    let journeyClaimed = false
    if (journey?.id) {
      const claim = await prisma.recoveryJourney
        .updateMany({
          where: {
            id: journey.id,
            status: { in: ['OBSERVED', 'IDENTIFIED', 'ELIGIBILITY_CHECKED', 'SCHEDULED'] },
          },
          data: { status: 'SENDING', lastProcessedAt: new Date() },
        })
        .catch(() => null)
      journeyClaimed = (claim?.count ?? 0) === 1
    }

    // The shopper pressed "send my reminder": deliver it now instead of
    // waiting for the next sweep. The cart copy comes from our own row, never
    // from the request body.
    type ReminderOutcome = {
      ok: boolean
      channel: string
      reason?: string
      emailSent?: boolean
      whatsappSent?: boolean
      whatsappError?: string | null
      emailError?: string | null
    }
    let reminder: ReminderOutcome | null = null
    if (
      linkedCart &&
      !alreadyRemindedRecently &&
      (emailApplied || whatsappApplied) &&
      (!journey?.id || journeyClaimed)
    ) {
      reminder = await sendRecoveryReminder({
        cartId: linkedCart.id,
        identity,
        store: store as any,
        cart: linkedCart as any,
        journeyId: journey?.id || null,
        meta: { source: 'storefront_reminder_set' },
        channels: { email: emailApplied, whatsapp: whatsappApplied },
      }).catch((error) => {
        console.warn('[RECOVERY_REMINDER_SET] send failed:', error?.message || error)
        return null
      })
      // Mark SENT so the sweep does not fire a duplicate seconds later. If no
      // channel accepted, release the claim so the sweep can retry.
      if (journey?.id && journeyClaimed) {
        await prisma.recoveryJourney.update({
          where: { id: journey.id },
          data: reminder?.ok
            ? { status: 'SENT', reasonCode: null, lastProcessedAt: new Date() }
            : { status: 'SCHEDULED', lastProcessedAt: null },
        }).catch(() => {})
      }
    } else if (!linkedCart && (emailApplied || whatsappApplied)) {
      // No cart to remind about: still confirm the opt-in so the shopper has
      // proof that we saved their preference.
      const confirmation = await sendOptInConfirmation({
        identity,
        store: store as any,
        channels: { email: emailApplied, whatsapp: whatsappApplied },
      }).catch((error) => {
        console.warn('[RECOVERY_REMINDER_SET] confirmation failed:', error?.message || error)
        return null
      })
      reminder = confirmation
    }

    const emailSent = reminder?.emailSent === true
    const whatsappSent = reminder?.whatsappSent === true
    return json({
      ok: Boolean(reminder?.ok),
      email: emailApplied,
      whatsapp: whatsappApplied,
      linkedCart: Boolean(linkedCart),
      reminderSent: Boolean(reminder?.ok),
      alreadyRemindedRecently,
      channel: reminder?.channel || 'none',
      emailSent,
      whatsappSent,
      whatsappError: reminder?.whatsappError ?? null,
      emailError: reminder?.emailError ?? null,
      journeyId: journey?.id || null,
      message: alreadyRemindedRecently
        ? 'A reminder was already sent. Check your inbox or WhatsApp.'
        : reminder?.ok
          ? 'Reminder sent - check your inbox or WhatsApp.'
          : 'Your preference is saved. We will remind you shortly.',
    })
  } catch (error: any) {
    console.error('[RECOVERY_REMINDER_SET]', error?.message || error)
    return json({ message: 'Something went wrong' }, 500)
  }
}
