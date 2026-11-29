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
          const image = itemImage(entry.image ?? entry.featured_image ?? entry.image_url)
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
      const freshJourney = await prisma.recoveryJourney.findUnique({
        where: { id: journey.id },
        select: { id: true, status: true },
      })
      if (
        !freshJourney ||
        !['IDENTIFIED', 'ELIGIBILITY_CHECKED', 'SCHEDULED'].includes(freshJourney.status)
      ) {
        suppressed++
        continue
      }

      const store = await prisma.store.findUnique({
        where: { id: journey.storeId },
        select: { id: true, name: true, domain: true, currency: true, isActive: true },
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
      const fallbackCartUrl = `${storefrontBase(store)}/cart`
      const firstName = trustedFirstName(identity?.name) ||
        trustedFirstName(email ? String(email).split('@')[0] : null) ||
        'there'
      const currencySymbol = currencySymbolFor(store.currency || cart?.currency || 'USD')
      const items = journeyItems(cart?.items, productTitle, productImage)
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
      const cartUrl = emailCartLink?.url || safeHttpUrl(meta.cartUrl) || productUrl || fallbackCartUrl
      const checkoutUrl = cart ? emailCheckoutLink?.url || cartUrl : undefined
      const bargainUrl = cart ? emailBargainLink?.url || null : null

      const sharedFacts = {
        storeId: store.id,
        storeName: store.name,
        currencySymbol,
        customerName: identity?.name || firstName,
        items,
        total: cartTotal,
        cartUrl,
        step: 0,
        maxRounds: 1,
        voice,
      }

      let didSend = false
      const whatsappGate = await canSendToIdentity(identity, 'whatsapp')
      if (phone && whatsappGate.ok) {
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
            utilityTemplateName: resolveWhatsAppUtilityTemplateName(),
          })

          if (decision.action.kind === 'skip') {
            console.warn(`journey whatsapp skipped: ${decision.reason}`)
          } else {
            const whatsappCheckoutLink = cart
              ? await trackedLink({ cartId: cart.id, channel: 'whatsapp', kind: 'checkout', appUrl, discountCode })
              : null
            const whatsappBargainLink = cart
              ? await trackedLink({ cartId: cart.id, channel: 'whatsapp', kind: 'bargain', appUrl })
              : null
            const whatsappCheckoutUrl = cart ? whatsappCheckoutLink?.url || checkoutUrl : undefined
            const whatsappBargainUrl = cart ? whatsappBargainLink?.url || null : null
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
            }
          }
        } catch (e) {
          console.warn('journey whatsapp send failed')
        }
      }

      const emailGate = await canSendToIdentity(identity, 'email')
      if (!didSend && email && emailGate.ok) {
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
              cta: cart ? 'Complete Your Order' : 'View Your Pick',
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
          }
        } catch (e) {
          console.warn('journey email send failed')
        }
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
      failed++
    }
  }

  return { sent, failed, suppressed, processed: journeys.length }
}
