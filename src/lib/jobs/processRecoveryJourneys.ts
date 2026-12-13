import prisma from '@/lib/db'
import { canSendToIdentity } from '@/lib/recovery/journeys/service'
import { EmailTemplates, sendEmail } from '@/lib/services/email'
import { WhatsAppTemplates, sendWhatsAppMessage } from '@/lib/services/whatsapp'
import { isWhatsAppConfigured, resolveWhatsAppUtilityTemplateName } from '@/lib/whatsapp/config'
import { decideWhatsAppMessage } from '@/lib/whatsapp/decision'
import { buildOptOutUrl } from '@/lib/opt-out'
import { isWithinQuietHours } from '@/lib/conversation/variety'
import { loadStoreVoiceSettings, type StoreVoiceSettings } from '@/lib/conversation/store'
import { DEFAULT_VOICE } from '@/lib/conversation/voice'
import { composeRecoveryMessage, singleLineMessage, stripLeadingGreeting } from '@/lib/conversation/recovery'
import { trustedFirstName } from '@/lib/conversation/facts'
import { buildRecoveryOfferLine } from '@/lib/recovery/offer-line'
import { checkReminderCooldown, recordReminderSent } from '@/lib/recovery/reminder-cooldown'
import { buildRecoveryLink, isSafeDiscountCode, type RecoveryLinkKind } from '@/lib/recovery/links'
import { getRecoveryShortLink } from '@/lib/recovery/short-links'
import { currencySymbolFor } from '@/lib/bargain/i18n'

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
          const price = Number(entry.finalPrice ?? entry.final_price ?? entry.price ?? entry.linePrice ?? entry.line_price ?? 0)
          const qty = Number(entry.quantity ?? 1)
          const description = String(entry.variantTitle ?? entry.variant_title ?? entry.description ?? '').trim().slice(0, 140)
          const image = itemImage(entry.image ?? entry.featured_image ?? entry.image_url ?? entry.imageUrl)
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

/**
 * Direct bargain link for a product-browse journey (no captured cart).
 *
 * The normal recovery links are keyed to a `Cart` row, so a browse-only visit
 * has none. The storefront embed accepts verified product params directly, so
 * we can still give the shopper a "name your price" entry point. Only built
 * when we have a product id and a positive price, because the embed rejects
 * anything else and would render an invisible frame.
 */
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
  cartId: string
  channel: 'email' | 'whatsapp'
  kind: RecoveryLinkKind
  appUrl: string
  discountCode?: string | null
}): Promise<{ code: string; url: string }> {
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

export async function processRecoveryJourneys(limit = 50) {
  const now = new Date()

  // A function can time out after claiming a journey; without this the row
  // would stay SENDING forever and never retry or send.
  await prisma.recoveryJourney
    .updateMany({
      where: {
        status: 'SENDING',
        lastProcessedAt: { lt: new Date(now.getTime() - 10 * 60 * 1000) },
      },
      data: { status: 'SCHEDULED', lastProcessedAt: null },
    })
    .catch(() => {})

  const journeys = await prisma.recoveryJourney.findMany({
    where: {
      status: { in: ['IDENTIFIED', 'ELIGIBILITY_CHECKED', 'SCHEDULED'] },
      scheduledFor: { lte: now },
    },
    include: { store: true },
    orderBy: [{ priority: 'desc' }, { scheduledFor: 'asc' }],
    take: limit,
  })

  let sent = 0
  let failed = 0
  let suppressed = 0

  for (const journey of journeys) {
    try {
      // Claim the journey atomically so the immediate opt-in send and this
      // sweep can never both deliver the same reminder.
      const claim = await prisma.recoveryJourney.updateMany({
        where: {
          id: journey.id,
          status: { in: ['IDENTIFIED', 'ELIGIBILITY_CHECKED', 'SCHEDULED'] },
        },
        data: { status: 'SENDING', lastProcessedAt: new Date() },
      })
      if (claim.count !== 1) {
        suppressed++
        continue
      }

      const store = await prisma.store.findUnique({
        where: { id: journey.storeId },
        select: { id: true, name: true, domain: true, currency: true, platform: true, isActive: true },
      })
      if (!store?.isActive) {
        await prisma.recoveryJourney.update({
          where: { id: journey.id },
          data: { status: 'SUPPRESSED', reasonCode: 'store_inactive' },
        })
        suppressed++
        continue
      }

      let cart: any = null
      if (journey.cartId) {
        cart = await prisma.cart.findUnique({
          where: { id: journey.cartId },
          select: {
            id: true,
            cartId: true,
            items: true,
            totalValue: true,
            currency: true,
            platform: true,
            recoveryUrlStatus: true,
            isRecovered: true,
            convertedAt: true,
            platformStatus: true,
            recoveredCart: { select: { id: true } },
          },
        })
        const purchased = Boolean(
          cart?.recoveredCart ||
            cart?.isRecovered ||
            cart?.convertedAt ||
            cart?.platformStatus === 'purchased' ||
            cart?.platformStatus === 'converted',
        )
        if (purchased) {
          await prisma.recoveryJourney.update({
            where: { id: journey.id },
            data: { status: 'CONVERTED', convertedAt: new Date(), reasonCode: 'already_converted' },
          })
          suppressed++
          continue
        }
      }

      let identity: any = null
      if (journey.customerIdentityId) {
        identity = await prisma.customerIdentity.findUnique({ where: { id: journey.customerIdentityId } })
      }

      const gate = await canSendToIdentity(identity)
      if (!gate.ok) {
        await prisma.recoveryJourney.update({
          where: { id: journey.id },
          data: { status: 'SUPPRESSED', reasonCode: gate.reason },
        })
        suppressed++
        continue
      }

      const storedVoice = await loadStoreVoiceSettings(store.id).catch(() => null)
      const voice: StoreVoiceSettings = storedVoice || {
        ...DEFAULT_VOICE,
        quietHoursStart: null,
        quietHoursEnd: null,
      }
      if (
        voice.quietHoursStart != null &&
        voice.quietHoursEnd != null &&
        isWithinQuietHours(new Date(), { start: voice.quietHoursStart, end: voice.quietHoursEnd })
      ) {
        await prisma.recoveryJourney.update({
          where: { id: journey.id },
          data: { scheduledFor: new Date(Date.now() + 60 * 60 * 1000), status: 'SCHEDULED' },
        })
        continue
      }

      const email = identity?.email
      const phone = identity?.phone

      if (!email && !phone) {
        await prisma.recoveryJourney.update({
          where: { id: journey.id },
          data: { status: 'SUPPRESSED', reasonCode: 'no_contact' },
        })
        suppressed++
        continue
      }

      const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://cart-gain.com').replace(/\/$/, '')
      const meta = journey.metadata && typeof journey.metadata === 'object'
        ? (journey.metadata as Record<string, any>)
        : {}
      const productTitle = typeof meta.productTitle === 'string' && meta.productTitle.trim()
        ? meta.productTitle.trim().slice(0, 200)
        : null
      const productUrl = safeHttpUrl(meta.productUrl)
      const productImage = safeHttpUrl(meta.productImage) || safeHttpUrl(meta.image)
      const productId = typeof journey.productId === 'string' && journey.productId.trim()
        ? journey.productId.trim()
        : null
      const productVariantId = typeof meta.variantId === 'string' && meta.variantId.trim()
        ? meta.variantId.trim()
        : null

      // ── Per-customer per-product reminder cooldown ─────────────────────
      // Prevents the same shopper from being reminded about the same product
      // too frequently. If a reminder was already sent within the cooldown
      // window, or the customer is in cooling-off suppression, skip this
      // journey entirely (both channels).
      if (identity && productId) {
        const cooldown = await checkReminderCooldown(store.id, identity.id, productId)
        if (!cooldown.allowed) {
          await prisma.recoveryJourney.update({
            where: { id: journey.id },
            data: {
              status: 'SUPPRESSED',
              reasonCode: cooldown.reason ?? 'cooldown',
              lastProcessedAt: new Date(),
            },
          })
          suppressed++
          continue
        }
      }
      const productPrice = Number(meta.productPrice ?? meta.price)
      const fallbackCartUrl = `${storefrontBase(store)}/cart`
      const firstName = trustedFirstName(identity?.name) ||
        trustedFirstName(email ? String(email).split('@')[0] : null) ||
        'there'
      const displayCurrency =
        (typeof meta.currency === 'string' && meta.currency.trim()) ||
        cart?.currency ||
        store.currency ||
        'USD'
      const currencySymbol = currencySymbolFor(displayCurrency)
      const items = journeyItems(cart?.items, productTitle, productImage)
      if (!cart && items.length === 1 && Number.isFinite(productPrice) && productPrice > 0) {
        // A browse-only reminder has no cart total, but the verified product
        // price is a real fact and belongs on the item row.
        items[0].price = productPrice
      }
      const cartTotal = Number(cart?.totalValue) || 0
      const productSummary = items.map((item) => item.name).join(', ').slice(0, 140) || productTitle || 'cart'
      const headerImage = itemImage(items.find((item) => item.image)?.image) ||
        productImage ||
        process.env.WHATSAPP_TEMPLATE_HEADER_IMAGE_URL ||
        'https://cart-gain.com/logo.png'
      const discountCode = isSafeDiscountCode(meta.discountCode) ? meta.discountCode : null

      const emailCartLink = cart
        ? await trackedLink({ cartId: cart.id, channel: 'email', kind: 'cart', appUrl, discountCode })
        : null
      const emailCheckoutLink = cart
        ? await trackedLink({ cartId: cart.id, channel: 'email', kind: 'checkout', appUrl, discountCode })
        : null
      const emailBargainLink = cart
        ? await trackedLink({ cartId: cart.id, channel: 'email', kind: 'bargain', appUrl })
        : null
      const productBargainUrl = cart
        ? null
        : productBargainLink({
            appUrl,
            platform: store.platform,
            storeId: store.id,
            storeDomain: store.domain || null,
            productId,
            variantId: productVariantId,
            title: productTitle,
            price: Number.isFinite(productPrice) ? productPrice : 0,
            currency: displayCurrency,
            image: productImage,
          })
      const cartUrl = emailCartLink?.url || safeHttpUrl(meta.cartUrl) || productUrl || fallbackCartUrl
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
        voice,
      }

      let didSend = false
      const utilityTemplateName = resolveWhatsAppUtilityTemplateName()
      const whatsappGate = await canSendToIdentity(identity, 'whatsapp')
      if (phone && whatsappGate.ok) {
        // Idempotency: opt-in immediate send can race with the sweep. Skip if
        // this journey already sent a WhatsApp reminder in the last hour.
        const recentWhatsAppReminder = await prisma.recoveryReminder.findFirst({
          where: {
            journeyId: journey.id,
            channel: 'whatsapp',
            sentAt: { gte: new Date(Date.now() - 60 * 60 * 1000) },
          },
          select: { id: true },
        })
        if (recentWhatsAppReminder) {
          console.warn(`journey whatsapp skipped: already_sent_recently journey=${journey.id}`)
        } else {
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
            cartActivityAt: journey.createdAt,
            utilityTemplateName,
          })

          if (decision.action.kind === 'skip') {
            console.warn(`journey whatsapp skipped: ${decision.reason}`)
          } else {
            // Browse-only reminders have no Cart row, so the marketing
            // template's dynamic button link cannot be minted and Meta
            // rejects the whole message without it. Fall back to the
            // approved utility template (no cart link needed) if one is
            // configured; otherwise skip WhatsApp and let email deliver.
            if (!cart && decision.action.kind === 'send_template') {
              if (utilityTemplateName) {
                decision.action = { kind: 'send_utility_template', templateName: utilityTemplateName }
                decision.reason = 'Browse-only reminder via utility template (no cart link needed)'
              } else {
                console.warn('journey whatsapp skipped: product_browse_no_cart_link')
              }
            }

            if (
              decision.action.kind === 'send_utility_template' ||
              decision.action.kind === 'send_template' ||
              decision.action.kind === 'send_free_form'
            ) {
              const whatsappCheckoutLink = cart
                ? await trackedLink({ cartId: cart.id, channel: 'whatsapp', kind: 'checkout', appUrl, discountCode })
                : null
              const whatsappBargainLink = cart
                ? await trackedLink({ cartId: cart.id, channel: 'whatsapp', kind: 'bargain', appUrl })
                : null
              const whatsappCheckoutUrl = cart
                ? whatsappCheckoutLink?.url || checkoutUrl
                : productUrl || undefined
              const whatsappBargainUrl = cart ? whatsappBargainLink?.url || null : productBargainUrl
              const composed = await composeRecoveryMessage({
                ...sharedFacts,
                channel: 'whatsapp',
              }).catch(() => null)
              const body = composed?.body ||
                `Your ${productSummary} from ${store.name} is still available.`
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
              })
              const result = decision.action.kind === 'send_free_form'
                ? await sendWhatsAppMessage({
                    to: phone,
                    content: [
                      singleLineMessage(stripLeadingGreeting(body, firstName)),
                      offerLine,
                    ]
                      .filter(Boolean)
                      .join('\n\n'),
                  })
                : await sendWhatsAppMessage({
                    to: phone,
                    templateName:
                      decision.action.kind === 'send_utility_template'
                        ? decision.action.templateName
                        : WhatsAppTemplates.abandoned_cart.name,
                    templateParams: WhatsAppTemplates.abandoned_cart.generateParams(
                      firstName,
                      singleLineMessage(stripLeadingGreeting(body, firstName)),
                      offerLine,
                      headerImage,
                      {
                        buttonUrlSuffix: whatsappCheckoutLink?.code || undefined,
                        buttonText: 'Complete Your Order',
                      },
                    ),
                  })
              if (result.success || result.messageId) {
                didSend = true
                await prisma.recoveryReminder.create({
                  data: {
                    journeyId: journey.id,
                    storeId: store.id,
                    channel: 'whatsapp',
                    status: 'sent',
                    scheduledFor: now,
                    sentAt: new Date(),
                    providerId: result.messageId || null,
                  },
                })
                if (identity && productId) {
                  await recordReminderSent(store.id, identity.id, productId).catch(() => {})
                }
              }
            }
          }
        } catch (e) {
          console.warn('journey whatsapp send failed')
        }
        } // close the idempotency else block
      }

      const emailGate = await canSendToIdentity(identity, 'email')
      if (!didSend && email && emailGate.ok) {
        // Idempotency: opt-in immediate send can race with the sweep. Skip if
        // this journey already sent an email reminder in the last hour.
        const recentEmailReminder = await prisma.recoveryReminder.findFirst({
          where: {
            journeyId: journey.id,
            channel: 'email',
            sentAt: { gte: new Date(Date.now() - 60 * 60 * 1000) },
          },
          select: { id: true },
        })
        if (recentEmailReminder) {
          console.warn(`journey email skipped: already_sent_recently journey=${journey.id}`)
        } else {
          try {
          const optOutUrl = buildOptOutUrl(appUrl, { storeId: store.id, email })
          const composed = await composeRecoveryMessage({
            ...sharedFacts,
            channel: 'email',
          }).catch(() => null)
          const subject = composed?.subject?.trim().slice(0, 80) ||
            (productTitle
              ? `Your ${productTitle} is waiting at ${store.name}`
              : `Your picks at ${store.name} are waiting`)
          const body = composed?.body ||
            `Your ${productSummary} at ${store.name} is saved and ready when you are.`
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
              emoji: voice.emojiIntensity !== 'off',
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
            text: [
              body,
              checkoutUrl ? `Complete your order: ${checkoutUrl}` : `View your pick: ${cartUrl}`,
              bargainUrl ? `Name Your Price: ${bargainUrl}` : '',
              `Unsubscribe: ${optOutUrl}`,
            ]
              .filter(Boolean)
              .join('\n\n'),
            unsubscribeUrl: optOutUrl,
          } as any)
          if (result.success || result.messageId) {
            didSend = true
            await prisma.recoveryReminder.create({
              data: {
                journeyId: journey.id,
                storeId: store.id,
                channel: 'email',
                status: 'sent',
                scheduledFor: now,
                sentAt: new Date(),
                providerId: result.messageId || null,
              },
            })
            if (identity && productId) {
              await recordReminderSent(store.id, identity.id, productId).catch(() => {})
            }
          }
        } catch (e) {
          console.warn('journey email send failed')
        }
        } // close the idempotency else block
      }

      if (didSend) {
        await prisma.recoveryJourney.update({
          where: { id: journey.id },
          data: { status: 'SENT', reasonCode: null, lastProcessedAt: new Date() },
        })
        sent++
      } else {
        await prisma.recoveryJourney.update({
          where: { id: journey.id },
          data: { status: 'FAILED', reasonCode: 'send_failed', lastProcessedAt: new Date() },
        })
        failed++
      }
    } catch (err) {
      console.error('journey processing error:', err)
      // Give the claim back only if we still own it, so the next sweep retries
      // instead of leaving the journey stuck in SENDING.
      await prisma.recoveryJourney
        .updateMany({
          where: { id: journey.id, status: 'SENDING' },
          data: { status: 'SCHEDULED', lastProcessedAt: null },
        })
        .catch(() => {})
      failed++
    }
  }

  return { sent, failed, suppressed, processed: journeys.length }
}
