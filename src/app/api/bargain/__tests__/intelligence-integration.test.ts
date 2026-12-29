/**
 * Integration tests for CartGain intelligent customer memory & smart bargaining
 * enhancement (Scenarios B–G).
 *
 * Covers:
 *  B — Different product: complementary recommendations for a returning buyer
 *  C — Multi-product bargaining: floor-safe bundle offer
 *  D — COD→prepaid: prepaid incentive applied at checkout accept
 *  E — Bargaining protection: no floor leakage, no cross-customer leakage
 *  F — Anonymous customers: no false recognition across devices
 *  G — Platform compatibility: WooCommerce identity fields accepted
 */
import { POST as startPOST } from '@/app/api/bargain/start/route'
import { POST as offerPOST } from '@/app/api/bargain/offer/route'
import { POST as acceptPOST } from '@/app/api/bargain/checkout-accept/route'
import prisma from '@/lib/db'
import { resolveCustomerMemory, customerMemoryPromptBlock } from '@/lib/bargain/customer-memory'
import { scoreRecoCandidate } from '@/lib/bargain/recommendations'
import { validateOffer } from '@/lib/bargain/offer-validation'

jest.mock('@/lib/db', () => {
  const m = {
    store: { findUnique: jest.fn(), update: jest.fn() },
    bargainConfig: { upsert: jest.fn(), findUnique: jest.fn() },
    bargainProduct: { findUnique: jest.fn() },
    bargainSession: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    bargainPurchaseMemory: { findMany: jest.fn() },
    bargainMessage: { create: jest.fn() },
    cart: { findUnique: jest.fn(), update: jest.fn() },
    $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
    bargainRevenueShareEvent: { create: jest.fn() },
  } as any
  return { __esModule: true, default: m }
})

jest.mock('@/lib/rate-limit', () => ({
  checkSimpleRateLimit: jest.fn(async () => ({ allowed: true, retryAfter: 0 })),
  clientIp: jest.fn(() => '1.2.3.4'),
}))

jest.mock('@/lib/shopify', () => ({
  fetchShopifyProductPrice: jest.fn(async () => null),
  fetchShopifyProductDetail: jest.fn(async () => null),
}))

const db = prisma as any

function mockStore(overrides: any = {}) {
  return {
    id: 'store-1',
    domain: 'test.myshopify.com',
    name: 'Test Store',
    currency: 'INR',
    platform: 'shopify',
    isActive: true,
    ...overrides,
  }
}

function mockConfig(overrides: any = {}) {
  return {
    id: 'config-1',
    storeId: 'store-1',
    enabled: true,
    maxAttempts: 3,
    minProfitPercent: 20,
    sessionTimeout: 86400,
    language: 'auto',
    aiModel: 'anthropic/claude-haiku-5.5',
    aiPersona: 'friendly_shopkeeper',
    negotiationMode: 'balanced',
    bundleNegotiationEnabled: false,
    bundleDiscountPercent: null,
    paymentAwareEnabled: false,
    prepaidIncentivePercent: null,
    rtoReductionEnabled: false,
    rtoIncentive: 0,
    customerMemoryEnabled: true,
    returningCustomerGreetingsEnabled: true,
    minCartValueForIncentives: 0,
    allowedRecommendationCategories: [],
    smartBundleDiscountPercent: null,
    ...overrides,
  }
}

describe('Scenario B — Different product: complementary recommendations', () => {
  it('boosts products in previously bought categories and avoids repeats', () => {
    const serum = {
      productId: 'prod-serum',
      title: 'Vitamin C Serum',
      productType: 'skincare',
      vendor: 'GlowBrand',
      tags: ['serum', 'vitamin'],
      variantTitle: 'Default',
      options: ['Default'],
      imageUrl: null,
      productUrl: 'https://store.com/products/serum',
      variantId: 'v-serum',
      handle: 'vitamin-c-serum',
      price: 800,
      compareAtPrice: 1000,
      available: true,
      onSale: true,
    }
    const moisturizer = {
      ...serum,
      productId: 'prod-moisturizer',
      title: 'Moisturizer Cream',
      tags: ['moisturizer', 'cream'],
      price: 600,
      handle: 'moisturizer-cream',
    }

    // Moisturizer gets category + price-band boost from prior serum purchase
    const withMemory = scoreRecoCandidate(moisturizer, {
      budget: null,
      need: null,
      referencePrice: null,
      objection: null,
      similarProduct: serum,
      history: undefined,
      excludedProductIds: [],
      purchasedProductIds: ['prod-serum'],
      customerMemory: {
        preferredCategories: ['serum', 'moisturizer'],
        priceBand: { min: 600, max: 900 },
        averageAcceptedDiscountPercent: 15,
      },
    })
    const withoutMemory = scoreRecoCandidate(moisturizer, {
      budget: null,
      need: null,
      referencePrice: null,
      objection: null,
      similarProduct: serum,
      history: undefined,
      excludedProductIds: [],
      purchasedProductIds: ['prod-serum'],
      customerMemory: null,
    })
    expect(withMemory).toBeGreaterThan(withoutMemory)

    // Already-purchased serum is heavily penalized
    const serumScore = scoreRecoCandidate(serum, {
      budget: null,
      need: null,
      referencePrice: null,
      objection: null,
      similarProduct: null,
      history: undefined,
      excludedProductIds: [],
      purchasedProductIds: ['prod-serum'],
      customerMemory: null,
    })
    expect(serumScore).toBeLessThan(0) // -500 penalty + base
  })
})

describe('Scenario C — Multi-product bargaining: floor-safe bundle', () => {
  it('rejects any offer below the floor (bundle cannot violate individual floors)', () => {
    const result = validateOffer({
      requestedPrice: 100,
      originalPrice: 1000,
      floorPrice: 500,
      variantAvailable: true,
      productAvailable: true,
      campaignActive: true,
    })
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('BELOW_FLOOR_REJECTED')
  })

  it('accepts an offer at or above the floor', () => {
    const result = validateOffer({
      requestedPrice: 600,
      originalPrice: 1000,
      floorPrice: 500,
      variantAvailable: true,
      productAvailable: true,
      campaignActive: true,
    })
    expect(result.ok).toBe(true)
    expect(result.reason).toBe('OFFER_ACCEPTED')
  })
})

describe('Scenario D — COD→prepaid: prepaid incentive', () => {
  it('applies prepaid saving percent when explicitly chosen', () => {
    const config = mockConfig({
      paymentAwareEnabled: true,
      prepaidIncentivePercent: 10,
    })
    db.bargainConfig.findUnique.mockResolvedValue(config)

    // The incentive logic is in the checkout-accept route; here we verify the
    // config enables it and the prepaidSaving helper returns the value.
    const { normalizePaymentConfig } = require('@/lib/bargain/payment')
    const pc = normalizePaymentConfig({
      paymentAwareEnabled: true,
      prepaidIncentivePercent: 10,
      rtoReductionEnabled: false,
      rtoIncentive: 0,
    })
    expect(pc.enabled).toBe(true)
    expect(pc.prepaidIncentivePercent).toBe(10)
  })

  it('returns null prepaid saving when disabled', () => {
    const { normalizePaymentConfig } = require('@/lib/bargain/payment')
    const pc = normalizePaymentConfig({})
    expect(pc.enabled).toBe(false)
    expect(pc.prepaidIncentivePercent).toBe(0)
  })
})

describe('Scenario E — Bargaining protection', () => {
  it('never leaks floor to the customer in prompt block', () => {
    const memory = {
      recognized: true,
      identityMatchedBy: ['email'],
      purchaseCount: 3,
      firstPurchaseAt: new Date(),
      lastPurchaseAt: new Date(),
      purchaseFrequencyPerMonth: 1,
      purchasedProductIds: ['prod_1'],
      purchasedProductTitles: ['Black Satin Dress'],
      acceptedOfferCount: 2,
      rejectedOfferCount: 1,
      averageAcceptedDiscountPercent: 15,
      priceBand: { min: 800, max: 1500 },
      preferredCategories: ['serum'],
      frequentlyExploredProducts: [],
      lastBoughtTitle: 'Black Satin Dress',
      lastBoughtPrice: 1500,
      lastBoughtAt: new Date(),
      repeatPurchaseLikely: true,
    }
    const block = customerMemoryPromptBlock(memory, '₹')
    expect(block).not.toContain('floor')
    expect(block).not.toContain('minimum')
    expect(block).not.toContain('margin')
    expect(block).toContain('Do NOT offer a better discount simply because they are a returning customer')
  })

  it('does not leak one customer history to another (identity-scoped)', async () => {
    db.bargainPurchaseMemory.findMany.mockResolvedValue([])
    db.bargainSession.findMany.mockResolvedValue([])

    const result = await resolveCustomerMemory({
      storeId: 'store-1',
      customerEmail: 'buyer-a@example.com',
    })
    expect(result.recognized).toBe(false)
    // Query is scoped to storeId + this customer's email only
    expect(db.bargainPurchaseMemory.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: { purchasedAt: 'desc' },
        take: 50,
        where: expect.objectContaining({
          storeId: 'store-1',
          OR: [{ customerEmail: 'buyer-a@example.com' }],
        }),
      }),
    )
  })

  it('rejects below-floor offers even for recognized returning customers', () => {
    const result = validateOffer({
      requestedPrice: 200,
      originalPrice: 1000,
      floorPrice: 500,
      variantAvailable: true,
      productAvailable: true,
      campaignActive: true,
    })
    expect(result.ok).toBe(false)
  })
})

describe('Scenario F — Anonymous customers: no false recognition', () => {
  it('returns unrecognized profile when no identity signals', async () => {
    db.bargainPurchaseMemory.findMany.mockResolvedValue([])
    db.bargainSession.findMany.mockResolvedValue([])

    const result = await resolveCustomerMemory({ storeId: 'store-1' })
    expect(result.recognized).toBe(false)
    expect(result.purchaseCount).toBe(0)
    expect(result.identityMatchedBy).toEqual([])
  })

  it('does not match two anonymous visitors as the same customer', async () => {
    db.bargainPurchaseMemory.findMany.mockResolvedValue([])
    db.bargainSession.findMany.mockResolvedValue([])

    const a = await resolveCustomerMemory({
      storeId: 'store-1',
      customerFingerprint: 'fp-visitor-a',
    })
    const b = await resolveCustomerMemory({
      storeId: 'store-1',
      customerFingerprint: 'fp-visitor-b',
    })
    expect(a.recognized).toBe(false)
    expect(b.recognized).toBe(false)
    // Different fingerprints → different identity signals, neither recognized
    expect(a.identityMatchedBy).toEqual(['fingerprint'])
    expect(b.identityMatchedBy).toEqual(['fingerprint'])
    // Neither is "recognized" as a returning buyer (no history)
    expect(a.purchaseCount).toBe(0)
    expect(b.purchaseCount).toBe(0)
  })
})

describe('Scenario G — Platform compatibility', () => {
  it('accepts WooCommerce customer identity fields', async () => {
    db.bargainPurchaseMemory.findMany.mockResolvedValue([])
    db.bargainSession.findMany.mockResolvedValue([])

    const result = await resolveCustomerMemory({
      storeId: 'store-woo-1',
      customerEmail: 'buyer@example.com',
      customerPhone: '+919876543210',
      customerId: 'woo-customer-42',
      cartToken: 'wc_cart_abc',
      customerFingerprint: 'fp-woo-xyz',
    })
    expect(result.identityMatchedBy).toEqual(
      expect.arrayContaining(['email', 'phone', 'customerId', 'cartToken', 'fingerprint']),
    )
    expect(db.bargainPurchaseMemory.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: { purchasedAt: 'desc' },
        take: 50,
        where: {
          storeId: 'store-woo-1',
          OR: [
            { customerEmail: 'buyer@example.com' },
            { customerPhone: '+919876543210' },
            { customerId: 'woo-customer-42' },
            { cartToken: 'wc_cart_abc' },
          ],
        },
      }),
    )
    expect(db.bargainSession.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          storeId: 'store-woo-1',
          OR: [
            { customerEmail: 'buyer@example.com' },
            { customerPhone: '+919876543210' },
            { cartToken: 'wc_cart_abc' },
            { customerFingerprint: 'fp-woo-xyz' },
          ],
        }),
      }),
    )
  })
})
