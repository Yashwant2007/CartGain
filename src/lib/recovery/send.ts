// ── ON-DEMAND RECOVERY REMINDER SEND ──────────────────────────────────────────
// Sends a single recovery reminder immediately (email + WhatsApp), reusing the
// same AI-composed, floor-safe, template-first logic as the scheduled sweep.
// WhatsApp uses an approved utility template first (no prior inbound message
// required, avoids Meta's 131049 marketing limit); email follows with the
// same personalised body and direct checkout / bargain links. A discount code
// is generated and attached when the merchant has configured one.
//
// Called by: the scheduled sweep (processRecoveryJourneys) and the on-demand
// storefront endpoint (POST /api/recovery/send-now).

import prisma from '@/lib/db'
import { canSendToIdentity } from '@/lib/recovery/journeys/service'
import { sendEmail, escapeHtml } from '@/lib/services/email'
import { sendWhatsAppMessage } from '@/lib/services/whatsapp'
import { isWhatsAppConfigured, resolveWhatsAppUtilityTemplateName } from '@/lib/whatsapp/config'
import { decideWhatsAppMessage } from '@/lib/whatsapp/decision'
import { buildOptOutUrl } from '@/lib/opt-out'
import { isWithinQuietHours } from '@/lib/conversation/variety'
import { loadStoreVoiceSettings, type StoreVoiceSettings } from '@/lib/conversation/store'
import { DEFAULT_VOICE } from '@/lib/conversation/voice'
import { composeRecoveryMessage, singleLineMessage, stripLeadingGreeting } from '@/lib/conversation/recovery'
import { trustedFirstName } from '@/lib/conversation/facts'
import { buildRecoveryOfferLine } from '@/lib/recovery/offer-line'
import {
  buildRecoveryLink,
  isSafeDiscountCode,
  type RecoveryLinkKind,
} from '@/lib/recovery/links'
import { getRecoveryShortLink } from '@/lib/recovery/short-links'
import { currencySymbolFor } from '@/lib/bargain/i18n'
import { WhatsAppTemplates } from '@/lib/services/whatsapp'
import { EmailTemplates } from '@/lib/services/email'

export type SendReminderResult = {
  ok: boolean
  channel: 'email' | 'whatsapp' | 'both' | 'none'
  reason?: string
  messageId?: string | null
  emailSent?: boolean
  whatsappSent?: boolean
  whatsappError?: string | null
  emailError?: string | null
}

export type ConfirmOptInResult = {
  ok: boolean
  channel: 'email' | 'whatsapp' | 'both' | 'none'
  reason?: string
  messageId?: string | null
  emailSent?: boolean
  whatsappSent?: boolean
  whatsappError?: string | null
  emailError?: string | null
}

function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

function storefrontBase(store: any): string {
  const domain = String(store?.domain || '').trim()
  if (!domain) return 'https://cart-gain.com'
  if (/^https?:\/\//i.test(domain)) return domain.replace(/\/$/, '')
  if (domain.includes('.')) return `https://${domain}`
  return `https://${domain}.myshopify.com`
}

function itemImage(value: any): string | null {
  if (!value || typeof value !== 'object') return safeHttpUrl(typeof value === 'string' ? value : null)
  return (
    safeHttpUrl(value.src) ||
    safeHttpUrl(value.url) ||
    safeHttpUrl(value.image_url) ||
    safeHttpUrl(value.featured_image?.src) ||
    safeHttpUrl(value.featured_image?.url) ||
    null
  )
}

function journeyItems(raw: unknown, productTitle: string | null, productImage: string | null): any[] {
  const fromCart = Array.isArray(raw)
    ? raw
        .map((entry: any) => {
          if (!entry || typeof entry !== 'object') return null
          const name = String(
            entry.title ?? entry.name ?? entry.productTitle ?? entry.product_title ?? '',
          ).trim().slice(0, 120)
          if (!name) return null
          const price = Number(
            entry.finalPrice ?? entry.final_price ?? entry.price ?? entry.linePrice ?? entry.line_price ?? 0,
          )
          const qty = Number(entry.quantity ?? 1)
          const description = String(
            entry.variantTitle ?? entry.variant_title ?? entry.description ?? '',
          ).trim().slice(0, 140)
          const image =
            itemImage(entry.image ?? entry.featured_image ?? entry.image_url ?? entry.imageUrl)
          return {
            name,
            price: Number.isFinite(price) && price > 0 ? price : 0,
            quantity: Number.isFinite(qty) && qty > 0 ? Math.floor(qty) : 1,
            description,
            image: image || productImage,
          }
        })
        .filter(Boolean)
    : []
  if (fromCart.length) return fromCart.slice(0, 8)
  return productTitle
    ? [{ name: productTitle.slice(0, 120), price: 0, quantity: 1, description: '', image: productImage }]
    : []
}

function productBargainLink(opts: {
  appUrl: string
  platform: string | null
  storeId: string
  storeDomain: string | null
  productId: string | null
  variantId: string | null
  title: string | null
  price: number
  currency: string
  image: string | null
}): string | null {
  if (!opts.productId || !(opts.price > 0)) return null
  const params = new URLSearchParams({
    mode: 'item',
    product: opts.productId,
    price: String(opts.price),
    currency: opts.currency,
  })
  if (opts.platform === 'woocommerce') {
    params.set('platform', 'woocommerce')
    params.set('storeId', opts.storeId)
    params.set('productId', opts.productId)
    if (opts.variantId) params.set('variationId', opts.variantId)
  } else {
    if (!opts.storeDomain) return null
    params.set('shop', opts.storeDomain)
    if (opts.variantId) params.set('variant', opts.variantId)
  }
  if (opts.title) params.set('title', opts.title)
  if (opts.image) params.set('image', opts.image)
  return `${opts.appUrl}/bargain/embed?${params.toString()}`
}

async function trackedLink(opts: {
  cartId: string | null
  channel: 'email' | 'whatsapp'
  kind: RecoveryLinkKind
  appUrl: string
  discountCode?: string | null
}): Promise<{ code: string; url: string } | null> {
  if (!opts.cartId) return null
  const discountCode = opts.kind === 'checkout' ? opts.discountCode || '' : ''
  const short = await getRecoveryShortLink({
    cartId: opts.cartId,
    channel: opts.channel,
    kind: opts.kind,
    discountCode,
    appUrl: opts.appUrl,
  }).catch(() => null)
  if (short) return short
  return {
    code: '',
    url: buildRecoveryLink({
      appUrl: opts.appUrl,
      cartId: opts.cartId,
      channel: opts.channel,
      kind: opts.kind,
      discountCode,
    }),
  }
}

export async function sendRecoveryReminder({
  cartId,
  identity,
  store,
  cart,
  journeyId,
  meta = {},
  channels,
}: {
  cartId: string | null
  identity: any | null
  store: any
  cart: any | null
  journeyId: string | null
  meta?: Record<string, any>
  /** When provided, only these explicitly-selected channels may be sent. */
  channels?: { email?: boolean; whatsapp?: boolean }
}): Promise<SendReminderResult> {
  const now = new Date()
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://cart-gain.com').replace(/\/$/, '')

  const productTitle =
    typeof meta.productTitle === 'string' && meta.productTitle.trim()
      ? meta.productTitle.trim().slice(0, 200)
      : null
  const productUrl = safeHttpUrl(meta.productUrl)
  const productImage = safeHttpUrl(meta.productImage) || safeHttpUrl(meta.image)
  const productId =
    typeof cart?.shopifyProductId === 'string' && cart.shopifyProductId.trim()
      ? cart.shopifyProductId.trim()
      : (typeof meta.productId === 'string' && meta.productId.trim() ? meta.productId.trim() : null)
  const productVariantId =
    typeof meta.variantId === 'string' && meta.variantId.trim()
      ? meta.variantId.trim()
      : null
  const productPrice = Number(meta.productPrice ?? meta.price ?? cart?.totalValue ?? 0)
  const firstName = trustedFirstName(identity?.name) ||
    trustedFirstName(identity?.email ? String(identity.email).split('@')[0] : null) ||
    'there'
  const displayCurrency =
    (typeof meta.currency === 'string' && meta.currency.trim()) ||
    cart?.currency ||
    store.currency ||
    'USD'
  const currencySymbol = currencySymbolFor(displayCurrency)
  const items = journeyItems(cart?.items, productTitle, productImage)
  if (!cart && items.length === 1 && Number.isFinite(productPrice) && productPrice > 0) {
    items[0].price = productPrice
  }
  const cartTotal = Number(cart?.totalValue) || 0
  const productSummary = items.map((item) => item.name).join(', ').slice(0, 140) || productTitle || 'cart'
  const headerImage =
    itemImage(items.find((item) => item.image)?.image) ||
    productImage ||
    process.env.WHATSAPP_TEMPLATE_HEADER_IMAGE_URL ||
    'https://cart-gain.com/logo.png'
  const discountCode = isSafeDiscountCode(meta.discountCode) ? meta.discountCode : null

  const emailCartLink = cart ? await trackedLink({ cartId, channel: 'email', kind: 'cart', appUrl, discountCode }) : null
  const emailCheckoutLink = cart ? await trackedLink({ cartId, channel: 'email', kind: 'checkout', appUrl, discountCode }) : null
  const emailBargainLink = cart ? await trackedLink({ cartId, channel: 'email', kind: 'bargain', appUrl }) : null
  const productBargainUrl = cart ? null : productBargainLink({ appUrl, platform: store.platform, storeId: store.id, storeDomain: store.domain || null, productId, variantId: productVariantId, title: productTitle, price: Number.isFinite(productPrice) ? productPrice : 0, currency: displayCurrency, image: productImage })
  const cartUrl = emailCartLink?.url || safeHttpUrl(meta.cartUrl) || productUrl || `${storefrontBase(store)}/cart`
  const checkoutUrl = cart ? emailCheckoutLink?.url || cartUrl : productUrl || undefined
  const bargainUrl = cart ? emailBargainLink?.url || null : productBargainUrl

  const sharedFacts = {
    storeId: store.id,
    storeName: store.name,
    currencySymbol,
    customerName: identity?.name || firstName,
    items,
    total: cartTotal,
    cartUrl,
    hasCart: Boolean(cart),
    step: 0,
    maxRounds: 1,
    voice: { ...DEFAULT_VOICE },
  }

  const utilityTemplateName = resolveWhatsAppUtilityTemplateName()
  const phone = identity?.phone
  const email = identity?.email
  const allowEmail = channels?.email !== false
  const allowWhatsApp = channels?.whatsapp !== false
  const sentChannels: Array<'whatsapp' | 'email'> = []
  let lastMessageId: string | undefined = undefined
  let whatsappError: string | null = null
  let emailError: string | null = null

  // WhatsApp: utility template first, then marketing / free-form
  const whatsappGate = await canSendToIdentity(identity, 'whatsapp')
  if (allowWhatsApp && phone && whatsappGate.ok) {
    try {
      const decision = decideWhatsAppMessage({
        phone,
        identity,
        cartConverted: false,
        storeActive: Boolean(store.isActive),
        whatsappConfigured: isWhatsAppConfigured(),
        onOptOutList: false,
        step: 0,
        maxRounds: 1,
        cartActivityAt: new Date(),
        utilityTemplateName,
      })

      if (
        decision.action.kind === 'send_utility_template' ||
        decision.action.kind === 'send_template' ||
        decision.action.kind === 'send_free_form'
      ) {
        const whatsappCheckoutLink = cart ? await trackedLink({ cartId, channel: 'whatsapp', kind: 'checkout', appUrl, discountCode }) : null
        const whatsappBargainLink = cart ? await trackedLink({ cartId, channel: 'whatsapp', kind: 'bargain', appUrl }) : null
        const whatsappCheckoutUrl = cart ? whatsappCheckoutLink?.url || checkoutUrl : productUrl || undefined
        const whatsappBargainUrl = cart ? whatsappBargainLink?.url || null : productBargainUrl
        const composed = await composeRecoveryMessage({ ...sharedFacts, channel: 'whatsapp' }).catch(() => null)
        const body = composed?.body || `Your ${productSummary} from ${store.name} is still available.`
        const whatsappBodyLine = singleLineMessage(stripLeadingGreeting(body, firstName))
        const offerLine = buildRecoveryOfferLine({
          firstName,
          storeName: store.name,
          productSummary,
          productPrice: items[0]?.price || null,
          productQty: items[0]?.quantity || null,
          currencySymbol,
          code: discountCode,
          linkType: 'checkout',
          linkUrl: whatsappCheckoutUrl,
          bargainUrl: whatsappBargainUrl,
          includeLink: true,
          bodyText: whatsappBodyLine,
        })
        const result =
          decision.action.kind === 'send_free_form'
            ? await sendWhatsAppMessage({
                to: phone,
                content: [whatsappBodyLine, offerLine].filter(Boolean).join('\n\n'),
              })
            : await sendWhatsAppMessage({
                to: phone,
                templateName:
                  decision.action.kind === 'send_utility_template'
                    ? decision.action.templateName
                    : WhatsAppTemplates.abandoned_cart.name,
                templateParams: WhatsAppTemplates.abandoned_cart.generateParams(
                  firstName,
                  whatsappBodyLine,
                  offerLine,
                  headerImage,
                  { buttonUrlSuffix: whatsappCheckoutLink?.code || undefined, buttonText: 'Complete Your Order' },
                ),
              })
        if (result.success || result.messageId) {
          sentChannels.push('whatsapp')
          lastMessageId = result.messageId ?? undefined
          if (journeyId) {
            await prisma.recoveryReminder.create({
              data: { journeyId, storeId: store.id, channel: 'whatsapp', status: 'sent', scheduledFor: now, sentAt: new Date(), providerId: lastMessageId },
            })
          }
        } else {
          whatsappError = result.error || 'whatsapp_send_failed'
          console.warn(
            `[recovery] WhatsApp send failed for store=${store.id} code=${result.errorCode ?? 'unknown'} error=${whatsappError}`,
          )
          if (journeyId) {
            await prisma.recoveryReminder
              .create({
                data: {
                  journeyId,
                  storeId: store.id,
                  channel: 'whatsapp',
                  status: 'skipped',
                  scheduledFor: now,
                  failedAt: new Date(),
                  reasonCode: result.errorCode ? `meta_${result.errorCode}` : 'whatsapp_send_failed',
                },
              })
              .catch(() => {})
          }
        }
      } else {
        whatsappError = `blocked:${decision.action.reason}`
      }
    } catch (error: any) {
      whatsappError = error?.message || 'whatsapp_send_error'
      console.warn(`[recovery] WhatsApp send error for store=${store.id}: ${whatsappError}`)
    }
  } else if (allowWhatsApp && phone) {
    whatsappError = `blocked:${whatsappGate.reason || 'not_eligible'}`
  }

  // ── Email: same personalised body, direct checkout + bargain links ───────
  // Email is its own consented channel, not a fallback for a failed WhatsApp
  // send: a shopper who ticked both boxes expects both messages.
  const emailGate = await canSendToIdentity(identity, 'email')
  if (allowEmail && email && emailGate.ok) {
    try {
      const optOutUrl = buildOptOutUrl(appUrl, { storeId: store.id, email })
      const composed = await composeRecoveryMessage({ ...sharedFacts, channel: 'email' }).catch(() => null)
      const subject = composed?.subject?.trim().slice(0, 80) ||
        (productTitle ? `Your ${productTitle} is waiting at ${store.name}` : `Your picks at ${store.name} are waiting`)
      const body = composed?.body || `Your ${productSummary} at ${store.name} is saved and ready when you are.`
      const html = EmailTemplates.abandoned(
        identity?.name || firstName,
        items,
        cartTotal,
        cartUrl,
        store.name,
        currencySymbol,
        body,
        optOutUrl,
        {
          emoji: true,
          checkoutUrl,
          bargainUrl: bargainUrl || undefined,
          headline: composed?.headline,
          cta: cart || productUrl ? 'Complete Your Order' : 'View Your Pick',
          cartContext: Boolean(cart),
        },
      )
      const result = await sendEmail({
        to: email,
        subject,
        html,
        text: [body, checkoutUrl ? `Complete your order: ${checkoutUrl}` : `View your pick: ${cartUrl}`, bargainUrl ? `Name Your Price: ${bargainUrl}` : '', `Unsubscribe: ${optOutUrl}`].filter(Boolean).join('\n\n'),
        unsubscribeUrl: optOutUrl,
      })
      if (result.success || result.messageId) {
        sentChannels.push('email')
        lastMessageId = result.messageId ?? undefined
        if (journeyId) {
          await prisma.recoveryReminder.create({
            data: { journeyId, storeId: store.id, channel: 'email', status: 'sent', scheduledFor: now, sentAt: new Date(), providerId: lastMessageId },
          })
        }
      } else {
        emailError = result.error || 'email_send_failed'
        console.warn(`[recovery] email send failed for store=${store.id}: ${emailError}`)
      }
    } catch (error: any) {
      emailError = error?.message || 'email_send_error'
      console.warn(`[recovery] email send error for store=${store.id}: ${emailError}`)
    }
  }

  const didSend = sentChannels.length > 0
  return {
    ok: didSend,
    channel: sentChannels.length === 2 ? 'both' : sentChannels[0] || 'none',
    reason: didSend ? undefined : 'no_channel_available',
    messageId: lastMessageId ?? null,
    emailSent: sentChannels.includes('email'),
    whatsappSent: sentChannels.includes('whatsapp'),
    whatsappError,
    emailError,
  }
}

/** ── Opt-in confirmation reminder ──────────────────────────────────────────
 *  When a shopper opts in and clicks "send my reminder", we send a
 *  confirmation that they've opted in:
 *    • Email: simple text confirmation via Resend/SMTP
 *    • WhatsApp: approved utility template (no prior inbound message needed,
 *      avoids Meta's 131049 marketing limit)
 *  This is the first touch; abandoned-cart follow-ups use sendRecoveryReminder.
 *  ─────────────────────────────────────────────────────────────────────────── */
export async function sendOptInConfirmation({
  identity,
  store,
  channels,
}: {
  identity: any
  store: any
  channels: { email: boolean; whatsapp: boolean }
}): Promise<ConfirmOptInResult> {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://cart-gain.com').replace(/\/$/, '')
  const firstName = trustedFirstName(identity?.name) ||
    trustedFirstName(identity?.email ? String(identity.email).split('@')[0] : null) ||
    'there'
  const currencySymbol = currencySymbolFor(store?.currency || 'USD')
  let didSend = false
  let lastMessageId: string | undefined = undefined
  let whatsappError: string | null = null
  let emailError: string | null = null
  const sentChannels: Array<'whatsapp' | 'email'> = []

  // ── WhatsApp: utility template confirmation ───────────────────────────────
  const phone = identity?.phone
  const whatsappConfigured = isWhatsAppConfigured()
  const utilityTemplateName = resolveWhatsAppUtilityTemplateName()
  const email = identity?.email

  if (channels.whatsapp && phone && whatsappConfigured && utilityTemplateName) {
    try {
      const result = await sendWhatsAppMessage({
        to: phone,
        templateName: utilityTemplateName,
        templateParams: {
          body: [firstName, store?.name || 'this store', 'You’re opted in for reminders. We’ll message you about your cart — you can stop anytime.'],
        },
      })
      if (result.success || result.messageId) {
        didSend = true
        sentChannels.push('whatsapp')
        lastMessageId = result.messageId ?? undefined
      } else {
        whatsappError = result.error || 'whatsapp_send_failed'
        console.warn(
          `[recovery] opt-in WhatsApp confirmation failed code=${result.errorCode ?? 'unknown'} error=${whatsappError}`,
        )
      }
    } catch (error: any) {
      whatsappError = error?.message || 'whatsapp_send_error'
      console.warn(`[recovery] opt-in WhatsApp confirmation error: ${whatsappError}`)
    }
  } else if (channels.whatsapp && phone) {
    whatsappError = whatsappConfigured ? 'no_utility_template' : 'whatsapp_not_configured'
    console.warn(`[recovery] opt-in WhatsApp confirmation skipped: ${whatsappError}`)
  }

  // ── Email: simple confirmation ────────────────────────────────────────────
  if (channels.email && email) {
    try {
      const optOutUrl = buildOptOutUrl(appUrl, { storeId: store.id, email })
      const subject = `You're opted in for reminders - ${store?.name}`
      // The shopper name and the store name are customer/merchant supplied and
      // are interpolated into raw HTML, so both must be escaped.
      const safeName = escapeHtml(firstName)
      const safeStore = escapeHtml(store?.name || 'this store')
      const safeOptOutUrl = escapeHtml(optOutUrl)
      const html = `
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f8fafc;">
          <tr><td align="center" style="padding:24px 16px;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" class="cg-card" style="max-width:600px;background-color:#ffffff;border-radius:20px;overflow:hidden;">
              <tr><td class="cg-header" style="padding:32px 32px 8px;text-align:left;">
                <div style="font-size:11px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#64748b;">A note from ${safeStore}</div>
                <h1 style="margin:12px 0 0;color:#0f172a;font-size:26px;font-weight:700;">You're opted in for reminders</h1>
                <p style="margin:10px 0 0;color:#64748b;font-size:14px;">We'll message you about your cart - you can stop anytime.</p>
              </td></tr>
              <tr><td class="cg-body" style="padding:32px;">
                <div style="font-size:15px;line-height:1.9;color:#334155;">
                  Hi ${safeName}, thanks for opting in to reminders from <strong>${safeStore}</strong>.<br><br>
                  If you leave something in your cart, we'll send you a gentle reminder with your items, your personal price, and a direct link to finish checkout.<br><br>
                  No pressure - you can stop these messages at any time using the unsubscribe link below.
                </div>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:24px;">
                  <tr><td align="center">
                    <a href="${safeOptOutUrl}" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;border-radius:8px;padding:14px 24px;font-weight:600;font-size:15px;">
                      Stop reminder messages
                    </a>
                  </td></tr>
                </table>
                <p style="margin-top:24px;font-size:12px;color:#64748b;">
                  CartGain - cart-gain.com. You're receiving this because you opted in for reminders on ${safeStore}.
                </p>
              </td></tr>
            </table>
          </td></tr>
        </table>
      `
      const result = await sendEmail({
        to: email,
        subject,
        html,
        text: `Hi ${firstName}, thanks for opting in to reminders from ${store?.name}. We'll message you about your cart - you can stop anytime.\n\nStop reminders: ${optOutUrl}\n\nCartGain - cart-gain.com`,
        unsubscribeUrl: optOutUrl,
      })
      if (result.success || result.messageId) {
        didSend = true
        sentChannels.push('email')
        lastMessageId = result.messageId ?? undefined
      } else {
        emailError = result.error || 'email_send_failed'
        console.warn(`[recovery] opt-in email confirmation failed: ${emailError}`)
      }
    } catch (error: any) {
      emailError = error?.message || 'email_send_error'
      console.warn(`[recovery] opt-in email confirmation error: ${emailError}`)
    }
  }

  return {
    ok: didSend,
    channel:
      sentChannels.length === 2 ? 'both' : sentChannels[0] || 'none',
    reason: didSend ? undefined : 'no_channel_available',
    messageId: lastMessageId ?? null,
    emailSent: sentChannels.includes('email'),
    whatsappSent: sentChannels.includes('whatsapp'),
    whatsappError,
    emailError,
  }
}
