import { buildBulkQuote, settleBulkOffer, bulkOfferReply } from '../bulk'

const money = (n: number) => `₹${n}`

describe('buildBulkQuote', () => {
  it('returns null for a single unit or invalid price', () => {
    expect(buildBulkQuote({ originalUnit: 1000, floorUnit: 800, quantity: 1 })).toBeNull()
    expect(buildBulkQuote({ originalUnit: 0, floorUnit: 0, quantity: 2 })).toBeNull()
  })

  it('applies the requested discount and derives the total', () => {
    const q = buildBulkQuote({ originalUnit: 1000, floorUnit: 700, quantity: 2, discountPercent: 10 })!
    expect(q.unitPrice).toBe(900)
    expect(q.total).toBe(1800)
    expect(q.listTotal).toBe(2000)
    expect(q.discountPercent).toBe(10)
  })

  it('never dips below the merchant floor even with a deep discount', () => {
    const q = buildBulkQuote({ originalUnit: 1000, floorUnit: 950, quantity: 2, discountPercent: 50 })!
    expect(q.unitPrice).toBe(950)
    expect(q.discountPercent).toBe(5)
    expect(q.unitPrice).toBeGreaterThanOrEqual(q.floorUnit)
  })

  it('turns a zero discount into a no-op quote (discountPercent 0)', () => {
    const q = buildBulkQuote({ originalUnit: 1000, floorUnit: 1000, quantity: 2, discountPercent: 10 })!
    expect(q.unitPrice).toBe(1000)
    expect(q.discountPercent).toBe(0)
  })

  it('caps quantity to keep a sane bound', () => {
    const q = buildBulkQuote({ originalUnit: 1000, floorUnit: 800, quantity: 999 })!
    expect(q.quantity).toBe(20)
  })

  it('defaults to a conservative 10% when no discount configured', () => {
    const q = buildBulkQuote({ originalUnit: 1000, floorUnit: 500, quantity: 2 })!
    expect(q.unitPrice).toBe(900)
  })
})

describe('settleBulkOffer', () => {
  const quote = buildBulkQuote({ originalUnit: 1000, floorUnit: 800, quantity: 2, discountPercent: 10 })!

  it('presents the bundle rate when there is no bid', () => {
    const s = settleBulkOffer(quote, null)
    expect(s.unitPrice).toBe(900)
    expect(s.total).toBe(1800)
    expect(s.accepted).toBe(false)
  })

  it('accepts a bid at or above the bundle rate (capped at list)', () => {
    const s = settleBulkOffer(quote, 950)
    expect(s.unitPrice).toBe(950)
    expect(s.total).toBe(1900)
    expect(s.accepted).toBe(true)
  })

  it('never accepts above list and still leaves a mintable discount', () => {
    const s = settleBulkOffer(quote, 2000)
    expect(s.unitPrice).toBeLessThan(quote.originalUnit)
    expect(s.accepted).toBe(true)
  })

  it('meets in the middle between floor and bundle rate', () => {
    const s = settleBulkOffer(quote, 850)
    expect(s.unitPrice).toBe(875)
    expect(s.accepted).toBe(false)
  })

  it('holds the bundle rate for a below-floor bid and never reveals the floor', () => {
    const s = settleBulkOffer(quote, 400)
    expect(s.unitPrice).toBe(900)
    expect(s.unitPrice).toBeGreaterThanOrEqual(quote.floorUnit)
    expect(s.accepted).toBe(false)
  })

  it('NEVER settles below the floor for any bid, and never above list', () => {
    for (let bid = 0; bid <= quote.originalUnit * 2; bid += 25) {
      const s = settleBulkOffer(quote, bid)
      expect(s.unitPrice).toBeGreaterThanOrEqual(quote.floorUnit)
      expect(s.unitPrice).toBeLessThanOrEqual(quote.originalUnit)
      expect(s.total).toBeGreaterThanOrEqual(quote.floorUnit * quote.quantity - 0.01)
    }
  })
})

describe('bulkOfferReply', () => {
  const quote = buildBulkQuote({ originalUnit: 1000, floorUnit: 800, quantity: 2, discountPercent: 10 })!

  it('quotes per-unit and total when there is no bid', () => {
    const reply = bulkOfferReply({
      quote,
      settlement: settleBulkOffer(quote, null),
      persona: 'friendly_shopkeeper',
      hasBid: false,
      money,
    })
    expect(reply).toContain('₹900')
    expect(reply).toContain('₹1800')
  })

  it('does not use the old repeated playful two-item line', () => {
    const reply = bulkOfferReply({
      quote,
      settlement: settleBulkOffer(quote, null),
      persona: 'playful_friend',
      hasBid: false,
      money,
    })
    expect(reply).not.toMatch(/Now we.re talking|Ooh, two/i)
  })

  it('confirms a deal when the bid is accepted', () => {
    const reply = bulkOfferReply({
      quote,
      settlement: settleBulkOffer(quote, 950),
      persona: 'friendly_shopkeeper',
      hasBid: true,
      money,
    })
    expect(reply.toLowerCase()).toMatch(/deal|works|tap accept/)
    expect(reply).toContain('₹950')
  })

  it('never leaks the floor in a held bid', () => {
    const reply = bulkOfferReply({
      quote,
      settlement: settleBulkOffer(quote, 400),
      persona: 'strict_negotiator',
      hasBid: true,
      money,
    })
    expect(reply).not.toContain('₹800')
    expect(reply).not.toMatch(/floor|margin/i)
    expect(reply).toContain('₹900')
  })
})
