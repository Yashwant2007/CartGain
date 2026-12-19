import { buildSellingBridge, sellingBridgeAnchors } from '../selling-bridge'
import {
  normalizeProduct,
  productContextToCompactPromptBlock,
  type ShopifyProductSource,
} from '../product-context'
import { buildSystemPrompt, type NegotiationContext } from '../../services/bargain'
import { analyzeLiveTurn } from '../live-turn'
import { neutralSignals } from '../behavior'

const source = (over: Partial<ShopifyProductSource> = {}): ShopifyProductSource => ({
  id: '9001',
  title: 'Retro Runner Sneakers',
  handle: 'retro-runner-sneakers',
  vendor: 'Stepwell',
  product_type: 'Footwear',
  tags: 'shoes, running, sale',
  body_html: '<p>Breathable mesh upper.</p><p>All-day comfort foam.</p>',
  variants: [
    { id: '77', title: 'M / Black', price: '1200.00', compare_at_price: '1600.00', available: true, inventory_quantity: 9, inventory_policy: 'deny' },
  ],
  ...over,
})

describe('sellingBridgeAnchors', () => {
  it('leads with the merchant-approved selling points, then the catalog identity', () => {
    const product = normalizeProduct(source(), {
      currency: 'INR',
      overrides: { approvedSellingPoints: ['Feather-light for long walks'] },
    })
    const anchors = sellingBridgeAnchors(product)
    expect(anchors[0]).toBe('Feather-light for long walks')
    expect(anchors[1]).toBe('Footwear by Stepwell')
    expect(anchors.length).toBeLessThanOrEqual(3)
  })

  it('never invents anchors when the catalog could not be verified', () => {
    const product = normalizeProduct(source(), { currency: 'INR' })
    expect(sellingBridgeAnchors({ ...product, fetchFailed: true })).toEqual([])
  })

  it('uses a real compare-at saving as an anchor', () => {
    const product = normalizeProduct(source(), { currency: 'INR' })
    const anchors = sellingBridgeAnchors(product)
    expect(anchors.some((anchor) => anchor.includes('normally INR 1600'))).toBe(true)
  })
})

describe('buildSellingBridge', () => {
  it('ties the shopper need to the verified product anchors', () => {
    const product = normalizeProduct(source(), { currency: 'INR' })
    const bridge = buildSellingBridge({
      product,
      productTitle: product.title,
      need: 'for long walks',
      persona: 'friendly_shopkeeper',
      liveTurnMode: 'playful',
    })
    expect(bridge).toContain('SELLING BRIDGE')
    expect(bridge).toContain('for long walks')
    expect(bridge).toContain('Retro Runner Sneakers')
    expect(bridge).toContain('ONE question')
    expect(bridge).toContain('Never invent')
  })

  it('asks a clarifying question instead of inventing facts when nothing is verified', () => {
    const bridge = buildSellingBridge({ product: null, productTitle: null })
    expect(bridge).toContain('No verified product facts')
    expect(bridge).toContain('Never invent')
  })

  it('never leaks internal pricing rules or the floor', () => {
    const product = normalizeProduct(source(), { currency: 'INR' })
    const bridge = buildSellingBridge({ product, productTitle: product.title, need: 'cheap' })
    expect(bridge).not.toMatch(/minPrice|floor|minimum price/i)
  })

  it('stays bounded', () => {
    const product = normalizeProduct(source({ body_html: 'x'.repeat(2000) }), { currency: 'INR' })
    const bridge = buildSellingBridge({ product, productTitle: 'x'.repeat(300), need: 'y'.repeat(300) })
    expect(bridge.length).toBeLessThanOrEqual(701)
  })
})

describe('compact product block', () => {
  it('keeps the facts the shopkeeper needs and drops the long tails', () => {
    const product = normalizeProduct(source(), { currency: 'INR', variantId: '77' })
    const block = productContextToCompactPromptBlock(product, '₹')
    expect(block).toContain('Title: Retro Runner Sneakers')
    expect(block).toContain('Footwear')
    expect(block).toContain('Stepwell')
    expect(block).toContain('₹1200.00')
    expect(block).toContain('Selected variant for THIS bargaining session: M / Black')
    expect(block).toContain('RULES FOR PRODUCT FACTS')
  })

  it('never claims stock when the catalog could not be verified', () => {
    const product = normalizeProduct(source(), { currency: 'INR' })
    const block = productContextToCompactPromptBlock({ ...product, fetchFailed: true }, '₹')
    expect(block).toContain('could not be verified')
    expect(block).not.toMatch(/in stock/i)
  })
})

describe('selling bridge prompt integration', () => {
  const ctxWithProduct = (): NegotiationContext => {
    const product = normalizeProduct(source(), { currency: 'INR' })
    return {
      storeName: 'Stepwell',
      currencySymbol: '₹',
      originalPrice: 1200,
      minPrice: 950,
      attemptsUsed: 0,
      maxAttempts: 3,
      persona: 'friendly_shopkeeper',
      productTitle: product.title,
      product,
      liveTurn: analyzeLiveTurn({ message: 'hello' }),
      sessionMemory: undefined as any,
    } as unknown as NegotiationContext
  }

  it('puts the selling bridge and the verified product facts first', () => {
    const prompt = buildSystemPrompt(ctxWithProduct(), { signals: neutralSignals() } as any)
    const bridgeAt = prompt.indexOf('SELLING BRIDGE (internal')
    const productAt = prompt.indexOf('PRODUCT CONTEXT (verified facts only')
    expect(bridgeAt).toBeGreaterThan(-1)
    expect(productAt).toBeGreaterThan(-1)
    expect(bridgeAt).toBeLessThan(productAt)
    // ...and both come before the long scenario playbook.
    expect(productAt).toBeLessThan(prompt.indexOf('SCENARIO PLAYBOOK'))
  })

  it('keeps the selling bridge and the compact product facts inside the compact budget', () => {
    const ctx = ctxWithProduct()
    ctx.customerContext = 'x'.repeat(8000)
    const prompt = buildSystemPrompt(ctx, { signals: neutralSignals() } as any, { compact: true })
    expect(prompt).toContain('SELLING BRIDGE')
    expect(prompt).toContain('PRODUCT CONTEXT')
    expect(prompt).toContain('Retro Runner Sneakers')
  })
})
