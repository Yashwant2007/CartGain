// The WhatsApp `{{3}}` offer line. The merchant's store comes first, the
// shopper's item is concrete, and the checkout link is primary because Meta's
// approved button can point at a static URL we cannot change from code. A
// secondary negotiation link may follow it when one exists.
// Keep it short so WhatsApp doesn't collapse it behind "Read more".

const MAX_PRODUCT_CHARS = 32
const MAX_STORE_CHARS = 18

function oneLine(value: string | null | undefined): string {
  return (value || '').replace(/\s+/g, ' ').trim()
}

function shorten(value: string, max: number): string {
  if (value.length <= max) return value
  const cut = value.slice(0, max - 1)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`
}

export type RecoveryOfferLineInput = {
  firstName?: string | null
  /** Merchant store name, so the line reads as coming from that store. */
  storeName?: string | null
  productSummary?: string | null
  productPrice?: number | null
  productQty?: number | null
  discountLabel?: string | null
  code?: string | null
  /** Currency symbol to show with the product price (e.g. ₹, $). */
  currencySymbol?: string | null
  /** 'checkout' → reminder 1, 'bargain' → reminder 2+. Null = no link text. */
  linkType?: 'checkout' | 'bargain' | null
  /** Short redirect URL to append as text when linkType is set. */
  linkUrl?: string | null
  /** Optional negotiation link, kept secondary to the checkout link. */
  bargainUrl?: string | null
  includeLink?: boolean
  /**
   * The message body that will sit directly before this offer line. When set,
   * the offer line drops any fact (store, product, price, code, shipping note)
   * the body already states, so the shopper never reads the same detail twice.
   */
  bodyText?: string | null
}

function currencyAmount(symbol: string, value: number): string {
  return `${symbol}${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(2)}`
}

export function buildRecoveryOfferLine(input: RecoveryOfferLineInput): string {
  const productName = shorten(oneLine(input.productSummary), MAX_PRODUCT_CHARS)
  const products = productName || 'cart'
  const storeName = shorten(oneLine(input.storeName), MAX_STORE_CHARS)
  const discount = oneLine(input.discountLabel)
  const code = oneLine(input.code)

  // Only restate a fact the preceding body does not already carry.
  const body = input.bodyText ? oneLine(input.bodyText).toLowerCase() : ''
  const bodyHasStore = Boolean(storeName && body.includes(storeName.toLowerCase()))
  const bodyHasProduct = Boolean(
    productName && productName.length >= 3 && body.includes(productName.toLowerCase()),
  )
  const bodyHasCode = Boolean(code && body.includes(code.toLowerCase()))
  const bodyHasShipping = /shipping|taxes|calculated at checkout/.test(body)
  const bodyDigits = body.replace(/[^\d.]/g, '')
  const bodyHasPrice =
    typeof input.productPrice === 'number' &&
    input.productPrice > 0 &&
    (bodyDigits.includes(String(Number(input.productPrice))) ||
      bodyDigits.includes(Number(input.productPrice).toFixed(2)))

  const storeBit = storeName && !bodyHasStore ? `At ${storeName}, ` : ''
  const productBit = bodyHasProduct ? 'your order' : `your ${products}`

  let priceBit = ''
  if (typeof input.productPrice === 'number' && input.productPrice > 0 && !bodyHasPrice) {
    const symbol = oneLine(input.currencySymbol)
    priceBit = ` (${currencyAmount(symbol, input.productPrice)}`
    if (input.productQty && input.productQty > 1) priceBit += ` × ${input.productQty}`
    priceBit += ')'
  }

  // A code is only advertised when the merchant/Shopify actually produced one.
  let offer = ''
  if (!bodyHasCode) {
    if (discount && code) {
      offer = ` — ${discount} with ${code}`
    } else if (code) {
      offer = ` — code ${code}`
    }
  }

  const shippingBit = bodyHasShipping ? '' : ' Shipping/taxes calculated at checkout.'
  const base = `${storeBit}${productBit}${priceBit} is waiting${offer}.${shippingBit}`

  // Append one link as text: Meta's approved button may be static, so the
  // customer needs a reliable in-message CTA to the merchant's own store.
  let linkLine = ''
  if (input.includeLink !== false && input.linkType && input.linkUrl) {
    const checkoutLabel = 'Complete purchase:'
    const bargainLabel = 'Bargain now:'
    const label = input.linkType === 'bargain' ? bargainLabel : checkoutLabel
    linkLine = `\n${label} ${input.linkUrl}`
    if (input.bargainUrl && input.linkType !== 'bargain') {
      linkLine += `\n${bargainLabel} ${input.bargainUrl}`
    }
  }

  return `${base}${linkLine}`
}
