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
import { recoveryAppBase } from '@/lib/recovery/links'
import { buildOptOutUrl } from '@/lib/opt-out'
import { buildProductContext } from '@/lib/bargain/product-fetcher'
import { sendWhatsAppMessage } from '@/lib/services/whatsapp'
import { sendEmail } from '@/lib/services/email'
import { resolveWhatsAppUtilityTemplateName, isWhatsAppConfigured } from '@/lib/whatsapp/config'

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

// The confirmation email interpolates the shopper name and the verified product
// title. A name is customer-supplied and a product title is merchant-supplied,
// so both must be escaped before they reach the HTML body.
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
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
    if ((emailApplied || whatsappApplied) && linkedCartId && linkedCartPending) {
      const recent = await prisma.recoveryJourney.findFirst({
        where: {
          storeId,
          cartId: linkedCartId,
          createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
          status: { in: ['SCHEDULED', 'SENT'] },
          reminders: {
            some: {
              channel: 'whatsapp',
              sentAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
            },
          },
        },
        select: { id: true },
      })
      if (!recent) {
        await createOrUpdateJourney({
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
        reminderScheduled = true
      }
    }

    // Immediate confirmation so the shopper (and the reviewer) sees proof that
    // the reminder was saved. WhatsApp uses the approved UTILITY template (not
    // marketing, so it is not subject to the per-user marketing limit) and email
    // sends a plain receipt. Marketing reminders still follow via the sweep job.
    const confirmName = name || 'there'
    const confirmProduct = productTitle || 'your item'
    // One signed link that suppresses every contact we just stored. Binding it
    // to email and/or phone means the exact channels the customer opted into
    // can be unsubscribed with one click; it points at our real opt-out route,
    // never a dead `?cg_optout=1` on the merchant storefront. Consent is already
    // saved, so a missing link secret must not turn a successful opt-in into a
    // 500 — fall back to a plain "reply STOP" email without the link.
    let optOutUrl: string | null = null
    try {
      optOutUrl = buildOptOutUrl(recoveryAppBase(), {
        storeId,
        email: emailApplied ? identityEmail : null,
        phone: whatsappApplied ? identityPhone : null,
      })
    } catch {
      optOutUrl = null
    }
    if (whatsappApplied && identityPhone) {
      const templateName = resolveWhatsAppUtilityTemplateName()
      if (!isWhatsAppConfigured() || !templateName) {
        console.warn('[RECOVERY_OPT_IN] WhatsApp not configured or no utility template; skipping confirmation')
      } else {
        sendWhatsAppMessage({
          to: identityPhone,
          templateName,
          templateParams: { body: [confirmName] },
          templateLanguage: process.env.WHATSAPP_TEMPLATE_LANG || 'en',
        }).catch((err) =>
          console.error('[RECOVERY_OPT_IN] WhatsApp confirm failed:', err?.message || err)
        )
      }
    }
    if (emailApplied && identityEmail) {
      const safeName = escapeHtml(confirmName)
      const safeProduct = escapeHtml(confirmProduct)
      const unsubHtml = optOutUrl
        ? `<p><a href="${escapeHtml(optOutUrl)}">Unsubscribe</a></p>`
        : `<p>Reply STOP to stop these reminders.</p>`
      const unsubText = optOutUrl
        ? ` Unsubscribe: ${optOutUrl}`
        : ' Reply STOP to stop these reminders.'
      sendEmail({
        to: identityEmail,
        subject: `Your reminder is set, ${confirmName}`,
        html: `<p>Hi ${safeName},</p><p>Your reminder for <strong>${safeProduct}</strong> is saved. We'll email you a reminder shortly.</p>${unsubHtml}`,
        text: `Hi ${confirmName}, your reminder for ${confirmProduct} is saved. We'll email you a reminder shortly.${unsubText}`,
      }).catch((err) => console.error('[RECOVERY_OPT_IN] email confirm failed', err?.message || err))
    }

    return json({
      ok: true,
      email: emailApplied,
      whatsapp: whatsappApplied,
      linkedCart,
      reminderScheduled,
    })
  } catch (error: any) {
    console.error('[RECOVERY_OPT_IN]', error?.message || error)
    return json({ message: 'Something went wrong' }, 500)
  }
}
