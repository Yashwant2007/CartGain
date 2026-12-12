// Same-SKU bulk ("buy two") pricing for the single-product bargain engine.
//
// The negotiation engine is single-unit: it accepts/counters a per-unit price.
// A shopper who asks for 2+ of the SAME product ("two for 1600", "how much for
// two", "I'll take 2 for 800") must not be left to the model, which tends to
// mistake a bulk total for a single-unit price and deflect ("that's for the
// whole set"). This module computes a deterministic, floor-safe per-unit volume
// price and settles it against the shopper's bid.
//
// Invariants:
//  - The quoted per-unit price is ALWAYS >= the merchant floor (minPrice) and
//    <= the list price. A discount is only ever expressed as "the merchant
//    floor is respected", so this can never sell below margin.
//  - "Accept" only ever presents a per-unit price strictly below list, so the
//    accept path can always mint a real percentage code (0% is a no-op).
//  - Never reveal the floor or any margin number to the shopper.

const MAX_BULK_QUANTITY = 20
const MAX_BULK_PERCENT = 50
const DEFAULT_BULK_PERCENT = 10

const round2 = (n: number) => Math.round(n * 100) / 100

export type BulkQuoteInput = {
  originalUnit: number
  floorUnit: number
  quantity: number
  discountPercent?: number | null
}

export type BulkQuote = {
  quantity: number
  originalUnit: number
  floorUnit: number
  /** Per-unit price we offer for the bulk quantity (>= floorUnit, <= originalUnit). */
  unitPrice: number
  /** unitPrice * quantity. */
  total: number
  /** originalUnit * quantity. */
  listTotal: number
  /** floorUnit * quantity (internal only — never sent to the shopper). */
  floorTotal: number
  /** Realised per-unit discount percent (0 when the floor leaves no room). */
  discountPercent: number
}

/**
 * Build a floor-safe bulk quote, or null when a bulk quote makes no sense
 * (quantity < 2, non-positive list price). The discount percent is clamped to
 * [0, 50] and can never push the per-unit price below the merchant floor.
 */
export function buildBulkQuote(input: BulkQuoteInput): BulkQuote | null {
  const rawQty = Math.floor(input.quantity)
  if (!(rawQty >= 2) || !(input.originalUnit > 0) || !Number.isFinite(input.originalUnit)) {
    return null
  }
  const quantity = Math.min(rawQty, MAX_BULK_QUANTITY)
  const originalUnit = round2(input.originalUnit)
  const floorUnit = round2(Math.min(Math.max(0, Number.isFinite(input.floorUnit) ? input.floorUnit : 0), originalUnit))
  const requestedPercent = input.discountPercent == null ? DEFAULT_BULK_PERCENT : input.discountPercent
  const percent = Number.isFinite(requestedPercent)
    ? Math.min(MAX_BULK_PERCENT, Math.max(0, requestedPercent))
    : DEFAULT_BULK_PERCENT

  const rawUnit = originalUnit * (1 - percent / 100)
  const unitPrice = round2(Math.max(floorUnit, Math.min(originalUnit, rawUnit)))
  const discountPercent = round2(Math.max(0, (1 - unitPrice / originalUnit) * 100))

  return {
    quantity,
    originalUnit,
    floorUnit,
    unitPrice,
    total: round2(unitPrice * quantity),
    listTotal: round2(originalUnit * quantity),
    floorTotal: round2(floorUnit * quantity),
    discountPercent,
  }
}

export type BulkSettlement = {
  /** Per-unit price we present (always >= floorUnit, always < originalUnit so a code can be minted). */
  unitPrice: number
  /** unitPrice * quantity. */
  total: number
  /** True when the shopper's bid met/exceeded our bundle rate. */
  accepted: boolean
}

/**
 * Settle the shopper's per-unit bid against the quote.
 *  - No bid: present the bundle rate.
 *  - Bid >= our rate: accept at their per-unit bid (capped at list).
 *  - Floor <= bid < our rate: meet in the middle (never below floor).
 *  - Bid < floor: hold the bundle rate.
 * The returned unit price is always strictly below list so the accept path can
 * express it as a real percentage discount.
 */
export function settleBulkOffer(quote: BulkQuote, bidUnit: number | null | undefined): BulkSettlement {
  const presentBelowList = (unit: number) => {
    const capped = quote.discountPercent > 0
      ? Math.min(unit, quote.originalUnit - 0.01)
      : unit
    const perUnit = round2(Math.max(quote.floorUnit, Math.min(quote.originalUnit, capped)))
    return { unitPrice: perUnit, total: round2(perUnit * quote.quantity) }
  }

  if (bidUnit == null || !Number.isFinite(bidUnit) || bidUnit <= 0) {
    return { ...presentBelowList(quote.unitPrice), accepted: false }
  }
  const bid = round2(bidUnit)

  if (bid >= quote.unitPrice) {
    return { ...presentBelowList(bid), accepted: true }
  }
  if (bid >= quote.floorUnit) {
    const meet = round2(Math.max(quote.floorUnit, Math.min(quote.unitPrice, (bid + quote.unitPrice) / 2)))
    return { ...presentBelowList(meet), accepted: false }
  }
  return { ...presentBelowList(quote.unitPrice), accepted: false }
}

export type BulkPersona = 'friendly_shopkeeper' | 'strict_negotiator' | 'playful_friend' | string

export type BulkReplyArgs = {
  quote: BulkQuote
  settlement: BulkSettlement
  persona: BulkPersona
  language?: string | null
  /** Whether the shopper actually named a price this turn. */
  hasBid: boolean
  /** Formats a number into a currency string (never returns the floor). */
  money: (amount: number) => string
}

/**
 * A clean, persona-aware reply that quotes the per-unit AND total bulk price.
 * Never mentions the floor, margin, or any internal number.
 */
export function bulkOfferReply(args: BulkReplyArgs): string {
  const { quote, settlement, persona, hasBid, money } = args
  const unit = money(settlement.unitPrice)
  const total = money(settlement.total)
  const qty = quote.quantity
  const countWord = qty === 2 ? 'two' : String(qty)

  if (!hasBid) {
    if (persona === 'strict_negotiator') {
      return `For ${countWord}, I can do ${unit} each — ${total} for both. That's my volume rate; shall I lock it in?`
    }
    if (persona === 'playful_friend') {
      return `${qty === 2 ? 'Ooh, two' : `${qty} it is`}? Now we're talking — ${unit} each, ${total} for both. Want me to set that up?`
    }
    return `Happy to do ${countWord} — ${unit} each, so ${total} for both. Want me to lock that in?`
  }

  if (settlement.accepted) {
    return `Deal — ${unit} each for ${countWord}, ${total} total. Tap Accept and I'll generate your code.`
  }

  if (persona === 'strict_negotiator') {
    return `${unit} each for ${countWord} (${total} for both) is my best volume price. Take it or leave it — it still beats buying one.`
  }
  if (persona === 'playful_friend') {
    return `I can stretch to ${unit} each for ${countWord} — that's ${total} for both. Still a steal. Deal?`
  }
  return `${unit} each for ${countWord} — ${total} for both — is the best I can do on a bundle. Want it?`
}
