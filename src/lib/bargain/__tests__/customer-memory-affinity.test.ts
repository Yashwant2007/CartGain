import {
  scoreRecoCandidate,
  type RecoCandidate,
  type RecoScoreOptions,
} from '../recommendations'

function candidate(overrides: Partial<RecoCandidate> = {}): RecoCandidate {
  return {
    productId: 'prod_1',
    title: 'Test Product',
    handle: 'test-product',
    productType: 'skincare',
    vendor: 'TestBrand',
    tags: ['serum', 'vitamin'],
    variantTitle: 'Default',
    options: ['Default'],
    imageUrl: null,
    productUrl: 'https://store.com/products/test-product',
    variantId: 'variant_1',
    price: 1000,
    compareAtPrice: 1200,
    available: true,
    onSale: true,
    ...overrides,
  }
}

describe('scoreRecoCandidate — purchase-history affinity', () => {
  const baseOpts: RecoScoreOptions = {
    budget: null,
    need: null,
    referencePrice: null,
    objection: null,
    similarProduct: null,
    history: undefined,
    excludedProductIds: [],
    purchasedProductIds: [],
    customerMemory: null,
  }

  it('penalizes already-purchased products heavily', () => {
    const c = candidate({ productId: 'prod_1' })
    const opts: RecoScoreOptions = {
      ...baseOpts,
      purchasedProductIds: ['prod_1'],
    }
    const score = scoreRecoCandidate(c, opts)
    const withoutPurchase = scoreRecoCandidate(c, baseOpts)
    expect(score).toBeLessThan(withoutPurchase)
    expect(score).toBeLessThan(0) // -500 penalty + base 100 availability
  })

  it('does not penalize unpurchased products', () => {
    const c = candidate({ productId: 'prod_1' })
    const score = scoreRecoCandidate(c, {
      ...baseOpts,
      purchasedProductIds: ['prod_999'],
    })
    expect(score).toBeGreaterThan(0)
  })

  it('boosts products in previously bought categories', () => {
    const c = candidate({ productType: 'skincare', tags: ['serum'] })
    const score = scoreRecoCandidate(c, {
      ...baseOpts,
      customerMemory: {
        preferredCategories: ['serum'],
        priceBand: { min: null, max: null },
      },
    })
    const withoutMemory = scoreRecoCandidate(c, baseOpts)
    expect(score).toBeGreaterThan(withoutMemory)
  })

  it('boosts products within accepted price band', () => {
    const c = candidate({ price: 1000 })
    const score = scoreRecoCandidate(c, {
      ...baseOpts,
      customerMemory: {
        priceBand: { min: 800, max: 1500 },
        preferredCategories: [],
      },
    })
    const withoutMemory = scoreRecoCandidate(c, baseOpts)
    expect(score).toBeGreaterThan(withoutMemory)
  })

  it('boosts products matching accepted discount band', () => {
    const c = candidate({ price: 850, compareAtPrice: 1000, onSale: true }) // 15% off
    const score = scoreRecoCandidate(c, {
      ...baseOpts,
      customerMemory: {
        averageAcceptedDiscountPercent: 15,
        preferredCategories: [],
        priceBand: { min: null, max: null },
      },
    })
    const withoutMemory = scoreRecoCandidate(c, baseOpts)
    expect(score).toBeGreaterThan(withoutMemory)
  })

  it('does not boost when customerMemory is null', () => {
    const c = candidate({ productType: 'skincare' })
    const withNull = scoreRecoCandidate(c, { ...baseOpts, customerMemory: null })
    const withoutMemory = scoreRecoCandidate(c, baseOpts)
    expect(withNull).toBe(withoutMemory)
  })

  it('applies both category and price-band boosts cumulatively', () => {
    const c = candidate({ productType: 'skincare', tags: ['serum'], price: 1000 })
    const score = scoreRecoCandidate(c, {
      ...baseOpts,
      customerMemory: {
        preferredCategories: ['serum'],
        priceBand: { min: 800, max: 1500 },
      },
    })
    const baseScore = scoreRecoCandidate(c, baseOpts)
    expect(score).toBeGreaterThan(baseScore)
  })
})
