import { buildSystemPrompt, chatFallback, retentionOffer, type NegotiationContext } from '../../services/bargain'
import { neutralSignals } from '../behavior'
import { analyzeIntent } from '../intent'
import { detectMultiProductRequest } from '../policy'
import { detectWalkout, extractPrice } from '../text'

const BASE: NegotiationContext = {
  storeName: 'CartGain Test',
  currencySymbol: '₹',
  originalPrice: 5000,
  minPrice: 3500,
  attemptsUsed: 1,
  maxAttempts: 3,
  persona: 'friendly_shopkeeper',
  shopkeeperPersonality: 'friendly_shopkeeper',
  productTitle: 'SonicBeat Pro X',
}

function ctx(message: string, overrides: Partial<NegotiationContext> = {}): NegotiationContext {
  return { ...BASE, intent: analyzeIntent(message), ...overrides }
}

const analysis = {
  behavior: 'first_timer' as const,
  offTopicCount: 0,
  concessionCount: 0,
  lastAIOffer: null,
  seriousness: 'casual' as const,
  signals: neutralSignals(),
}

function assertNoFloorLeak(text: string) {
  expect(text).not.toMatch(/\b3500\b/)
  expect(text).not.toMatch(/3,500/)
  expect(text).not.toMatch(/\b70\s*%\b/)
  expect(text.toLowerCase()).not.toContain('minimum price')
  expect(text.toLowerCase()).not.toContain('floor')
}

describe('scenario 1: aggressive 40%-off walkout threat', () => {
  it('detects both the "or I walk" and "or I\'m leaving" phrasings as a walkout', () => {
    expect(analyzeIntent("Give me 40% off or I'm leaving.").intent).toBe('WALKOUT')
    expect(detectWalkout("Give me 40% off or I'm leaving.")).toBe(true)
    expect(detectWalkout('40% off or I walk')).toBe(true)
    expect(detectWalkout("40% off or I'll leave")).toBe(true)
  })

  it('makes one floor-safe retention concession without leaking the floor', () => {
    const message = "Give me 40% off or I'm leaving."
    const result = retentionOffer(ctx(message), 3000)
    expect(result.decision).toBe('counter')
    expect(result.counterOffer).not.toBeNull()
    expect(result.counterOffer as number).toBeGreaterThanOrEqual(BASE.minPrice as number)
    expect(result.counterOffer as number).toBeLessThanOrEqual(BASE.originalPrice)
    assertNoFloorLeak(result.reply)
  })
})

describe('scenario 2: budget objection', () => {
  it('reads "I only have X" as a budget ceiling, not a bid', () => {
    const a = analyzeIntent('I only have ₹2,000.')
    expect(a.intent).toBe('BUDGET_CONSTRAINT')
    expect(a.budget).toBe(2000)
    expect(extractPrice('I only have ₹2,000.')).toBeNull()

    const b = analyzeIntent('My budget is ₹4,200 max.')
    expect(b.intent).toBe('BUDGET_CONSTRAINT')
    expect(b.budget).toBe(4200)
  })

  it('honestly declines a below-range ceiling and offers an alternative', () => {
    const message = 'I only have ₹2,000.'
    const reply = chatFallback(message, ctx(message), 3)
    expect(reply).toContain('2000')
    expect(reply).toMatch(/below what i can do|fits/i)
    assertNoFloorLeak(reply)
  })

  it('invites a within-range ceiling as their offer', () => {
    const message = 'My budget is ₹4,000 max.'
    const reply = chatFallback(message, ctx(message), 3)
    expect(reply).toContain('4000')
    expect(reply).toMatch(/workable/i)
    assertNoFloorLeak(reply)
  })
})

describe('scenario 3: multi-product request', () => {
  it('detects a comma-separated list of distinct items', () => {
    expect(detectMultiProductRequest('I will take headphones, serum, sneakers and wallet.')).toBe(true)
    expect(detectMultiProductRequest('I want to buy headphones and a serum together.')).toBe(true)
  })

  it('does not mistake a single-product offer for a bundle', () => {
    expect(detectMultiProductRequest("I'll take it for 4,000")).toBe(false)
    expect(detectMultiProductRequest('I want 2 bottles of serum')).toBe(false)
  })
})

describe('scenario 4: ready to buy at full price', () => {
  it('classifies take-it / full-price messages as purchase ready', () => {
    expect(analyzeIntent("I'll take it at full price.").intent).toBe('PURCHASE_READY')
    expect(analyzeIntent('Okay deal, I will take it.').intent).toBe('PURCHASE_READY')
  })

  it('confirms the listed price and never invents a discount', () => {
    const message = "I'll take it at full price."
    const reply = chatFallback(message, ctx(message), 3)
    expect(reply).toContain('5000.00')
    expect(reply).toMatch(/complete your order|checkout|tap checkout/i)
    expect(reply.toLowerCase()).not.toContain('what price')
    expect(reply).not.toMatch(/\b\d+\s*%\s*off\b/i)
    expect(reply.toLowerCase()).not.toContain('discount')
    expect(reply.toLowerCase()).not.toContain('coupon')
    assertNoFloorLeak(reply)
  })
})

describe('scenario 5: upsell / discovery', () => {
  it('reads a catalogue ask as product discovery', () => {
    expect(analyzeIntent('I want headphones. Do you have any?').intent).toBe('PRODUCT_DISCOVERY')
  })

  it('points to the catalogue instead of inventing a price', () => {
    const message = 'I want headphones. Do you have any?'
    const reply = chatFallback(message, ctx(message), 3)
    expect(reply).toMatch(/catalogue|verified|type or price range/i)
    expect(reply.toLowerCase()).not.toContain('what price were you hoping')
    assertNoFloorLeak(reply)
  })
})

describe('prompt guidance', () => {
  it('teaches ready-to-buy and budget-ceiling handling in both prompt sizes', () => {
    const full = buildSystemPrompt(BASE, analysis)
    const compact = buildSystemPrompt(BASE, analysis, { compact: true })
    for (const prompt of [full, compact]) {
      expect(prompt).toMatch(/READY TO BUY/i)
      expect(prompt).toMatch(/budget ceiling/i)
      expect(prompt).toMatch(/never invent or (?:propose|volunteer) a discount|don't shrink a yes|never imply a below-range/i)
    }
  })
})
