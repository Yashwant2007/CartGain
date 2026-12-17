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
import { buildProductContext } from '@/lib/bargain/product-fetcher'

export const dynamic = 'force-dynamic'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
}

const ALLOWED_SOURCES = new Set([
  'storefront_product',
  'storefront_cart',
  'checkout_extension',
])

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
 * Public, explicit reminder opt-in for the storefront theme block and the
 * checkout UI extension.
 *
 * Anonymous product views do not expose an email or phone, so this endpoint is
 * the consent boundary: it stores the contact the shopper typed (or Shopify
 * gave the checkout) and the channels they explicitly opted into. It never
 * infers WhatsApp consent from a Shopify phone number.
 */
export async function POST(request: NextRequest) {
  try {
    const rate = await checkSimpleRateLimit(`recovery_optin_${clientIp(request.headers)}`)
    if (!rate.allowed) {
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

    const email = normalizeRecipientEmail(text((body as any).email, 320))
    const phone = normalizeRecipientPhone(text((body as any).phone, 40))
    const name = cleanCustomerName(text((body as any).name, 120), email)
    const consentEmail = (body as any).consentEmail === true
    const consentWhatsApp = (body as any).consentWhatsApp === true
    const source = ALLOWED_SOURCES.has(String((body as any).source || ''))
      ? String((body as any).source)
      : 'storefront_product'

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
    const contactRate = await checkSimpleRateLimit(`recovery_optin_contact_${contactHash}`)
    if (!contactRate.allowed) {
      return json({ message: 'Too many requests. Please try again later.' }, 429)
    }

    const consentSource = `${source}_opt_in`
    const identity = await recordRecipientConsent({
      storeId,
      email,
      phone,
      name,
      source: consentSource,
      consentEmail,
      consentWhatsApp,
      overrideOptOut: false,
    })
    if (!identity) {
      return json({ message: 'Could not save your reminder preference' }, 400)
    }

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

    const cartToken = text((body as any).cartToken, 255)
    let linkedCart = false
    let linkedCartId: string | null = null
    let linkedCartPending = false

    if (cartToken) {
      const cart = await prisma.cart.findUnique({
        where: { storeId_cartId: { storeId, cartId: cartToken } },
        select: {
          id: true,
          customerEmail: true,
          customerPhone: true,
          customerName: true,
          convertedAt: true,
          isRecovered: true,
        },
      })
      if (cart) {
        linkedCart = true
        linkedCartId = cart.id
        linkedCartPending = !cart.convertedAt && !cart.isRecovered
        const update: {
          customerEmail?: string
          customerPhone?: string
          customerName?: string
        } = {}
        if (!cart.customerEmail && email) update.customerEmail = email
        if (!cart.customerPhone && phone) update.customerPhone = phone
        if (!cart.customerName && name) update.customerName = name
        if (Object.keys(update).length > 0) {
          await prisma.cart.update({ where: { id: cart.id }, data: update }).catch(() => {})
        }
      }
    }

    // A captured cart is already owned by the abandoned-cart job, so do not
    // create a second product-browse journey that could double-message the
    // shopper. Without a cart, schedule a single product reminder.
    const productId = text((body as any).productId, 255)
    const sessionId = text((body as any).sessionId, 128)

    // Product title/link/image are NEVER trusted from the public form: a
    // crafted request could otherwise use the merchant's brand to send
    // arbitrary copy or a phishing link to any email address. Resolve the
    // product from the connected storefront and drop the reminder if it cannot be verified.
    let productTitle: string | null = null
    let productUrl: string | null = null
    let productImage: string | null = null
    let productPrice: number | null = null
    let productVariantId: string | null = null
    let productCurrency: string | null = null
    if (!linkedCart && productId) {
      const store = await prisma.store.findFirst({
        where: { id: storeId },
        select: {
          id: true,
          domain: true,
          currency: true,
          platform: true,
          apiKey: true,
          shopifyRefreshToken: true,
          shopifyTokenExpiresAt: true,
        },
      })
      if (store) {
        const context = await buildProductContext({
          store,
          storeId,
          shopifyProductId: productId,
          platform: store.platform,
          platformProductId: productId,
          currency: store.currency || 'USD',
          baseUrl: `https://${store.domain}`,
          useCache: true,
        }).catch(() => null)
        if (context && !context.fetchFailed) {
          productTitle = context.title || null
          productUrl = context.productUrl || null
          productImage = context.imageUrl || null
          productPrice = Number.isFinite(context.price) && context.price > 0 ? context.price : null
          productVariantId = context.variantId || null
          productCurrency = context.currency || null
        }
      }
    }

    let reminderScheduled = false
    if (!linkedCart && productId && productTitle && (emailApplied || whatsappApplied)) {
      const recent = await prisma.recoveryJourney.findFirst({
        where: {
          storeId,
          customerIdentityId: identity.id,
          journeyType: 'product_browse',
          productId,
          status: { in: ['OBSERVED', 'IDENTIFIED', 'ELIGIBILITY_CHECKED', 'SCHEDULED', 'SENT'] },
          createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        },
        select: { id: true },
      })
      if (!recent) {
        await createOrUpdateJourney({
          storeId,
          journeyType: 'product_browse',
          customerIdentityId: identity.id,
          sessionId,
          productId,
          priority: 3,
          // Send the reminder as soon as the sweep next runs, not an hour
          // later. The shopper explicitly asked for a reminder just now, so a
          // 60-minute wait made opt-ins look broken.
          delayMinutes: 0,
          metadata: {
            source,
            productTitle,
            productUrl,
            productImage,
            productId,
            productPrice,
            variantId: productVariantId,
            currency: productCurrency,
          },
        })
        reminderScheduled = true
      }
    }

    // Any channel the shopper just opted into should fire the immediate
    // checkout reminder. Previously only WhatsApp did, so an "Email me my
    // cart" opt-in from the checkout extension scheduled nothing at all.
    // The dedupe is per channel: a WhatsApp message 2h ago must not stop the
    // email reminder the shopper just asked for (and vice versa).
    const channelsWanted = [
      ...(whatsappApplied ? (['whatsapp'] as const) : []),
      ...(emailApplied ? (['email'] as const) : []),
    ]
    let journeyId: string | null = null
    if (channelsWanted.length > 0 && linkedCartId && linkedCartPending) {
      const recent = await prisma.recoveryJourney.findFirst({
        where: {
          storeId,
          cartId: linkedCartId,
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
      if (!recent) {
        const journey = await createOrUpdateJourney({
          storeId,
          journeyType: 'checkout_abandon',
          customerIdentityId: identity.id,
          sessionId,
          cartId: linkedCartId,
          priority: 10,
          delayMinutes: 0,
          rescheduleImmediate: true,
          metadata: {
            source,
            optInImmediate: true,
            cartUrl: `https://${shop}/cart/${encodeURIComponent(cartToken!)}`,
          },
        })
        journeyId = journey?.id || null
        reminderScheduled = true
      }
    }

    // Claim the fresh journey before sending. The 5-minute sweep uses the same
    // atomic claim, so it can never deliver a second copy of the reminder while
    // this request is still sending.
    let journeyClaimed = false
    if (journeyId) {
      const claim = await prisma.recoveryJourney
        .updateMany({
          where: {
            id: journeyId,
            status: { in: ['OBSERVED', 'IDENTIFIED', 'ELIGIBILITY_CHECKED', 'SCHEDULED'] },
          },
          data: { status: 'SENDING', lastProcessedAt: new Date() },
        })
        .catch(() => null)
      journeyClaimed = (claim?.count ?? 0) === 1
    }

    // The shopper pressed "send my reminder": deliver it NOW on every channel
    // they consented to, and keep the scheduled journey alive for follow-ups.
    // The sends are awaited (never fire-and-forget): a serverless function
    // stops executing once the response is returned, so an un-awaited send
    // was silently dropped.
    const channels = { email: emailApplied, whatsapp: whatsappApplied }
    let whatsappSent = false
    let emailSent = false
    let whatsappError: string | null = null
    let emailError: string | null = null
    let reminderSent = false

    if (
      linkedCartId &&
      linkedCartPending &&
      (emailApplied || whatsappApplied) &&
      (!journeyId || journeyClaimed)
    ) {
      const store = await prisma.store.findFirst({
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
      const cart = await prisma.cart.findUnique({
        where: { id: linkedCartId },
      })
      if (store && cart) {
        const reminder = await sendRecoveryReminder({
          cartId: cart.id,
          identity,
          store: store as any,
          cart: cart as any,
          journeyId,
          meta: { source },
          channels,
        }).catch((error) => {
          console.warn('[RECOVERY_OPT_IN] immediate reminder failed:', error?.message || error)
          return null
        })
        if (reminder) {
          whatsappSent = reminder.whatsappSent === true
          emailSent = reminder.emailSent === true
          whatsappError = reminder.whatsappError ?? null
          emailError = reminder.emailError ?? null
          reminderSent = reminder.ok === true
        }
        // The shopper just got the immediate reminder on every consented channel.
        // Mark the journey SENT so the sweep does not fire a second copy seconds
        // later. Follow-ups still run from the journey's normal schedule. If no
        // channel accepted, release the claim so the sweep can retry.
        if (journeyId && journeyClaimed) {
          await prisma.recoveryJourney.update({
            where: { id: journeyId },
            data: reminderSent
              ? { status: 'SENT', reasonCode: null, lastProcessedAt: new Date() }
              : { status: 'SCHEDULED', lastProcessedAt: null },
          }).catch(() => {})
        }
      }
    }

    // A cart-linked journey owns delivery (it was just sent, or the sweep owns
    // the claim and will send); only cart-less product reminders fall back to a
    // confirmation here. This is what prevents a reminder + confirmation pair.
    if (!reminderSent && !journeyId) {
      const confirmation = await sendOptInConfirmation({
        identity,
        store: { id: storeId, name: shop, currency: 'USD' },
        channels,
      }).catch((error) => {
        console.warn('[RECOVERY_OPT_IN] confirmation failed:', error?.message || error)
        return null
      })
      if (confirmation) {
        whatsappSent = confirmation.whatsappSent === true
        emailSent = confirmation.emailSent === true
        whatsappError = confirmation.whatsappError ?? null
        emailError = confirmation.emailError ?? null
        reminderSent = confirmation.ok === true
      }
    }

    return json({
      ok: true,
      email: emailApplied,
      whatsapp: whatsappApplied,
      emailSent,
      whatsappSent,
      reminderSent,
      whatsappError,
      emailError,
      linkedCart,
      reminderScheduled,
    })
  } catch (error: any) {
    console.error('[RECOVERY_OPT_IN]', error?.message || error)
    return json({ message: 'Something went wrong' }, 500)
  }
}
