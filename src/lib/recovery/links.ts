/**
 * Recovery links — the ONLY places a cart-recovery message may send someone.
 *
 * Every link goes through our own `/r/<cartId>` redirect first so the click is
 * recorded before the shopper lands on the store (attribution), then the
 * redirect decides where "the sale" actually continues:
 *
 *   cart     → our branded recovery page (cart + checkout + bargain widget)
 *   bargain  → our branded recovery page with the negotiation panel already open
 *   checkout → the store's own cart/checkout with the code pre-applied
 *
 * Keeping the builders here means the job, the email template and the WhatsApp
 * template can never drift apart (a link that "works" in one channel but 404s
 * in another was a real bug class).
 */

import { cartHasResumeToken } from './checkout-url'
import { CANONICAL_ORIGIN } from '@/lib/seo'

export type RecoveryLinkKind = 'cart' | 'bargain' | 'checkout'

const CODE_RE = /^[A-Za-z0-9_-]{3,40}$/

export function isSafeDiscountCode(code: unknown): code is string {
  return typeof code === 'string' && CODE_RE.test(code)
}

/** The public origin our redirect links live on. */
export function recoveryAppBase(appUrl?: string | null): string {
  const raw = (appUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? CANONICAL_ORIGIN).trim()
  return (raw || CANONICAL_ORIGIN).replace(/\/$/, '')
}

/**
 * A tracked recovery link.
 *
 * `https://cart-gain.com/r/<cartId>?c=whatsapp&to=bargain`
 */
export function buildRecoveryLink(opts: {
  appUrl?: string | null
  cartId: string
  channel: 'email' | 'whatsapp'
  kind?: RecoveryLinkKind
  /** Applied at the store checkout; only used by `kind: 'checkout'`. */
  discountCode?: string | null
}): string {
  const base = recoveryAppBase(opts.appUrl)
  const params = new URLSearchParams()
  params.set('c', opts.channel)
  if (opts.kind && opts.kind !== 'cart') params.set('to', opts.kind)
  if (opts.kind === 'checkout' && isSafeDiscountCode(opts.discountCode)) {
    params.set('code', opts.discountCode)
  }
  return `${base}/r/${encodeURIComponent(opts.cartId)}?${params.toString()}`
}

function normalizeDomain(domain: string): string {
  return domain.replace(/^https?:\/\//, '').replace(/\/$/, '')
}

function numericId(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const match = String(value).match(/\d+/)
  return match && Number(match[0]) > 0 ? match[0] : null
}

function itemQty(value: unknown): number {
  const qty = Number(value)
  return Number.isFinite(qty) && qty > 0 ? Math.min(99, Math.floor(qty)) : 1
}

function lineItems(items: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(items)) return []
  return items.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
}

/**
 * Shopify cart permalink rebuilt from the saved items (never a token guess).
 *
 * Returns an empty string unless EVERY saved line can be represented by a
 * variant. A partial permalink is worse than no permalink: Shopify rebuilds the
 * cart from only the listed variants and silently drops the rest, so the
 * shopper checks out for a different (usually cheaper) subset than the reminder
 * or the negotiation window showed. When we cannot faithfully rebuild the whole
 * cart we return '' so the caller falls back to the resumable cart token or the
 * storefront cart instead.
 */
function buildShopifyCartPermalink(items: unknown): string {
  const entries = lineItems(items)
  if (entries.length === 0) return ''
  const lines: string[] = []
  for (const item of entries) {
    const variant = numericId(item.variantId ?? item.variant_id ?? item.shopifyVariantId)
    if (!variant) return ''
    lines.push(`${variant}:${itemQty(item.quantity)}`)
    // Shopify permalinks are bounded; a cart with more lines than this cannot be
    // fully represented, so treat it as incomplete rather than truncate.
    if (lines.length > 5) return ''
  }
  return `/cart/${lines.join(',')}`
}

/**
 * The store's own checkout, with the discount already applied when we have a
 * code. Shopify's shareable `/discount/<code>?redirect=<path>` link sets the
 * discount cookie and then forwards to the cart. Saved variant permalinks are
 * preferred over abandoned-checkout tokens: tokens can expire and 404, while
 * a variant permalink rebuilds the cart from the items we actually captured.
 */
export function buildStoreCheckoutLink(opts: {
  domain: string
  shopifyCartId?: string | null
  discountCode?: string | null
  items?: unknown
  /**
   * Cart.recoveryUrlStatus. A missing/denied/invalid Shopify recovery URL
   * means the cart token cannot resume the original checkout — rebuild the
   * cart from saved variants instead of fabricating `/cart/<invalid-token>`.
   */
  recoveryUrlStatus?: string | null
}): string {
  const domain = normalizeDomain(opts.domain)
  const permalink = buildShopifyCartPermalink(opts.items)
  const resumable = cartHasResumeToken({
    cartId: opts.shopifyCartId,
    recoveryUrlStatus: opts.recoveryUrlStatus,
  })
  const cartPath = permalink || (resumable
    ? `/cart/${encodeURIComponent((opts.shopifyCartId || '').trim())}`
    : '')
  if (isSafeDiscountCode(opts.discountCode)) {
    const redirect = cartPath ? `?redirect=${encodeURIComponent(cartPath)}` : ''
    return `https://${domain}/discount/${encodeURIComponent(opts.discountCode)}${redirect}`
  }
  return cartPath ? `https://${domain}${cartPath}` : `https://${domain}`
}

function firstWooProductId(items: unknown): string | null {
  if (!Array.isArray(items)) return null
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const raw = item.variationId ?? item.variation_id ?? item.productId ?? item.product_id ?? item.shopifyProductId
    const id = typeof raw === 'string' || typeof raw === 'number' ? String(raw) : ''
    const match = id.match(/\d+/)
    if (match && Number(match[0]) > 0) return match[0]
  }
  return null
}

export function buildPlatformCheckoutLink(opts: {
  platform?: string | null
  domain: string
  cartId: string
  recoveryUrlStatus?: string | null
  discountCode?: string | null
  items?: unknown
}): string {
  if (opts.platform === 'woocommerce') {
    const domain = normalizeDomain(opts.domain)
    const url = new URL(`https://${domain}/cart/`)
    if (isSafeDiscountCode(opts.discountCode)) {
      url.searchParams.set('coupon_code', opts.discountCode)
    }
    const productId = firstWooProductId(opts.items)
    if (productId) url.searchParams.set('product_id', productId)
    return url.toString()
  }
  return buildStoreCheckoutLink({
    domain: opts.domain,
    shopifyCartId: opts.cartId,
    recoveryUrlStatus: opts.recoveryUrlStatus,
    discountCode: opts.discountCode,
    items: opts.items,
  })
}

/**
 * A tracked bargain link lands on our cart page with the negotiation panel open,
 * independent of the merchant theme. Without a cart id this legacy deep link
 * falls back to the merchant storefront cart with `cg_bargain=open`.
 */
export function buildPlatformBargainLink(opts: {
  platform?: string | null
  domain: string
  items?: unknown
  appUrl?: string | null
  cartId?: string
}): string {
  if (opts.cartId) {
    return `${recoveryAppBase(opts.appUrl)}/cart/${encodeURIComponent(opts.cartId)}?focus=bargain#bargain`
  }
  const domain = normalizeDomain(opts.domain)
  if (opts.platform === 'woocommerce') {
    const productId = firstWooProductId(opts.items)
    const url = new URL(`https://${domain}/cart/`)
    if (productId) url.searchParams.set('product_id', productId)
    url.searchParams.set('cg_bargain', 'open')
    return url.toString()
  }
  const cartPath = buildShopifyCartPermalink(opts.items)
  const query = 'storefront=true&cg_bargain=open'
  return cartPath
    ? `https://${domain}${cartPath}?${query}`
    : `https://${domain}/cart/?${query}`
}
