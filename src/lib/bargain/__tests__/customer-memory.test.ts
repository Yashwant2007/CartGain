import {
  resolveCustomerMemory,
  customerMemoryPromptBlock,
  returningCustomerGreeting,
  purchasedProductIdSet,
  type CustomerMemoryProfile,
} from '../customer-memory'

// Mock prisma
jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    bargainPurchaseMemory: {
      findMany: jest.fn(),
    },
    bargainSession: {
      findMany: jest.fn(),
    },
  },
}))

import prisma from '@/lib/db'

const mockedPrisma = prisma as any

const baseDate = new Date('2026-01-15T10:00:00Z')

function mockPurchases(purchases: Array<{
  shopifyOrderId: string
  shopifyProductId?: string | null
  productTitle?: string | null
  price?: number | null
  currency?: string | null
  purchasedAt: Date | string
}>) {
  mockedPrisma.bargainPurchaseMemory.findMany.mockResolvedValue(
    purchases.map((p) => ({
      ...p,
      purchasedAt: typeof p.purchasedAt === 'string' ? new Date(p.purchasedAt) : p.purchasedAt,
    })),
  )
}

function mockSessions(sessions: Array<{
  status: string
  startedAt: Date | string
  originalPrice: number
  finalPrice?: number | null
  shopifyProductId: string
}>) {
  mockedPrisma.bargainSession.findMany.mockResolvedValue(
    sessions.map((s) => ({
      ...s,
      startedAt: typeof s.startedAt === 'string' ? new Date(s.startedAt) : s.startedAt,
    })),
  )
}

describe('resolveCustomerMemory', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockedPrisma.bargainPurchaseMemory.findMany.mockResolvedValue([])
    mockedPrisma.bargainSession.findMany.mockResolvedValue([])
  })

  it('returns empty profile when no identity signals', async () => {
    const result = await resolveCustomerMemory({ storeId: 'store_1' })
    expect(result.recognized).toBe(false)
    expect(result.purchaseCount).toBe(0)
    expect(result.identityMatchedBy).toEqual([])
  })

  it('returns empty profile when no history found', async () => {
    const result = await resolveCustomerMemory({
      storeId: 'store_1',
      customerEmail: 'buyer@example.com',
    })
    expect(result.recognized).toBe(false)
  })

  it('builds profile from purchases with email match', async () => {
    mockPurchases([
      {
        shopifyOrderId: 'order_1',
        shopifyProductId: 'prod_1',
        productTitle: 'Black Satin Dress',
        price: 1500,
        currency: 'INR',
        purchasedAt: '2026-01-10T10:00:00Z',
      },
      {
        shopifyOrderId: 'order_2',
        shopifyProductId: 'prod_2',
        productTitle: 'Vitamin C Serum',
        price: 800,
        currency: 'INR',
        purchasedAt: '2026-01-12T10:00:00Z',
      },
    ])

    const result = await resolveCustomerMemory({
      storeId: 'store_1',
      customerEmail: 'buyer@example.com',
    })

    expect(result.recognized).toBe(true)
    expect(result.identityMatchedBy).toContain('email')
    expect(result.purchaseCount).toBe(2)
    expect(result.lastBoughtTitle).toBe('Vitamin C Serum')
    expect(result.lastBoughtPrice).toBe(800)
    expect(result.purchasedProductIds).toContain('prod_1')
    expect(result.purchasedProductIds).toContain('prod_2')
    expect(result.purchasedProductTitles).toContain('Black Satin Dress')
    expect(result.purchasedProductTitles).toContain('Vitamin C Serum')
  })

  it('matches by multiple identity signals when history exists', async () => {
    mockPurchases([
      { shopifyOrderId: 'order_1', shopifyProductId: 'prod_1', productTitle: 'Item A', price: 1000, purchasedAt: '2026-01-10T10:00:00Z' },
    ])
    const result = await resolveCustomerMemory({
      storeId: 'store_1',
      customerEmail: 'buyer@example.com',
      customerPhone: '+919876543210',
      customerFingerprint: 'fp_abc123',
    })
    expect(result.recognized).toBe(true)
    expect(result.identityMatchedBy).toEqual(
      expect.arrayContaining(['email', 'phone', 'fingerprint']),
    )
  })

  it('computes accepted/rejected offer counts and average discount', async () => {
    mockPurchases([])
    mockSessions([
      { status: 'accepted', startedAt: '2026-01-10T10:00:00Z', originalPrice: 1000, finalPrice: 800, shopifyProductId: 'prod_1' },
      { status: 'accepted', startedAt: '2026-01-11T10:00:00Z', originalPrice: 500, finalPrice: 400, shopifyProductId: 'prod_2' },
      { status: 'rejected', startedAt: '2026-01-12T10:00:00Z', originalPrice: 2000, finalPrice: null, shopifyProductId: 'prod_3' },
    ])

    const result = await resolveCustomerMemory({
      storeId: 'store_1',
      customerEmail: 'buyer@example.com',
    })

    expect(result.acceptedOfferCount).toBe(2)
    expect(result.rejectedOfferCount).toBe(1)
    expect(result.averageAcceptedDiscountPercent).toBe(20)
    expect(result.priceBand).toEqual({ min: 400, max: 800 })
  })

  it('price band is null when no accepted offers', async () => {
    mockPurchases([])
    mockSessions([
      { status: 'rejected', startedAt: '2026-01-10T10:00:00Z', originalPrice: 1000, finalPrice: null, shopifyProductId: 'prod_1' },
    ])
    const result = await resolveCustomerMemory({
      storeId: 'store_1',
      customerEmail: 'buyer@example.com',
    })
    expect(result.priceBand).toEqual({ min: null, max: null })
    expect(result.averageAcceptedDiscountPercent).toBeNull()
  })

  it('identifies repeat purchase likelihood', async () => {
    const recent = new Date()
    recent.setDate(recent.getDate() - 5) // 5 days ago
    const older = new Date()
    older.setDate(older.getDate() - 30) // 30 days ago
    mockPurchases([
      { shopifyOrderId: 'order_1', shopifyProductId: 'prod_1', productTitle: 'Item A', price: 1000, purchasedAt: recent },
      { shopifyOrderId: 'order_2', shopifyProductId: 'prod_2', productTitle: 'Item B', price: 1500, purchasedAt: older },
    ])
    const result = await resolveCustomerMemory({
      storeId: 'store_1',
      customerEmail: 'buyer@example.com',
    })
    expect(result.repeatPurchaseLikely).toBe(true)
  })

  it('extracts preferred categories from titles', async () => {
    mockPurchases([
      { shopifyOrderId: 'order_1', shopifyProductId: 'prod_1', productTitle: 'Vitamin C Serum', price: 800, purchasedAt: '2026-01-10T10:00:00Z' },
      { shopifyOrderId: 'order_2', shopifyProductId: 'prod_2', productTitle: 'Moisturizer Cream', price: 600, purchasedAt: '2026-01-12T10:00:00Z' },
    ])
    const result = await resolveCustomerMemory({
      storeId: 'store_1',
      customerEmail: 'buyer@example.com',
    })
    expect(result.preferredCategories).toContain('serum')
    expect(result.preferredCategories).toContain('moisturizer')
  })
})

describe('customerMemoryPromptBlock', () => {
  const memory: CustomerMemoryProfile = {
    recognized: true,
    identityMatchedBy: ['email'],
    purchaseCount: 3,
    firstPurchaseAt: baseDate,
    lastPurchaseAt: baseDate,
    purchaseFrequencyPerMonth: 1,
    purchasedProductIds: ['prod_1'],
    purchasedProductTitles: ['Black Satin Dress'],
    acceptedOfferCount: 2,
    rejectedOfferCount: 1,
    averageAcceptedDiscountPercent: 15,
    priceBand: { min: 800, max: 1500 },
    preferredCategories: ['serum', 'moisturizer'],
    frequentlyExploredProducts: [],
    lastBoughtTitle: 'Black Satin Dress',
    lastBoughtPrice: 1500,
    lastBoughtAt: baseDate,
    repeatPurchaseLikely: true,
  }

  it('returns null for unrecognized customer', () => {
    expect(customerMemoryPromptBlock({ ...memory, recognized: false }, '₹')).toBeNull()
  })

  it('includes recognized buyer context', () => {
    const block = customerMemoryPromptBlock(memory, '₹')
    expect(block).toContain('RETURNING BUYER')
    expect(block).toContain('Black Satin Dress')
    expect(block).toContain('₹1500.00')
    expect(block).toContain('3 purchase(s)')
    expect(block).toContain('accepted 2 bargain deal(s)')
    expect(block).toContain('rejected 1 bargain offer(s)')
    expect(block).toContain('serum, moisturizer')
    // Must NOT reveal floor or internal pricing
    expect(block).not.toContain('minimum')
    expect(block).not.toContain('margin')
    // Must warn against auto-discounting
    expect(block).toContain('Do NOT offer a better discount simply because they are a returning customer')
  })
})

describe('returningCustomerGreeting', () => {
  const memory: CustomerMemoryProfile = {
    recognized: true,
    identityMatchedBy: ['email'],
    purchaseCount: 1,
    firstPurchaseAt: baseDate,
    lastPurchaseAt: baseDate,
    purchaseFrequencyPerMonth: 1,
    purchasedProductIds: [],
    purchasedProductTitles: [],
    acceptedOfferCount: 0,
    rejectedOfferCount: 0,
    averageAcceptedDiscountPercent: null,
    priceBand: { min: null, max: null },
    preferredCategories: [],
    frequentlyExploredProducts: [],
    lastBoughtTitle: 'Premium Headphones',
    lastBoughtPrice: 3499,
    lastBoughtAt: baseDate,
    repeatPurchaseLikely: false,
  }

  it('returns null for unrecognized customer', () => {
    expect(returningCustomerGreeting({ ...memory, recognized: false }, '₹')).toBeNull()
  })

  it('returns null when no last bought title', () => {
    expect(returningCustomerGreeting({ ...memory, lastBoughtTitle: null }, '₹')).toBeNull()
  })

  it('returns a warm greeting with last purchase context', () => {
    const greeting = returningCustomerGreeting(memory, '₹')
    expect(greeting).not.toBeNull()
    expect(greeting).toContain('Premium Headphones')
    expect(greeting).toContain('₹3499.00')
    expect(greeting!.length).toBeGreaterThan(0)
  })

  it('returns a string (deterministic selection)', () => {
    const g1 = returningCustomerGreeting(memory, '₹')
    const g2 = returningCustomerGreeting(memory, '₹')
    expect(g1).toBe(g2) // deterministic
    expect(typeof g1).toBe('string')
  })
})

describe('purchasedProductIdSet', () => {
  it('creates a set from purchased product IDs', () => {
    const memory: CustomerMemoryProfile = {
      recognized: true,
      identityMatchedBy: [],
      purchaseCount: 0,
      firstPurchaseAt: null,
      lastPurchaseAt: null,
      purchaseFrequencyPerMonth: 0,
      purchasedProductIds: ['prod_1', 'prod_2'],
      purchasedProductTitles: [],
      acceptedOfferCount: 0,
      rejectedOfferCount: 0,
      averageAcceptedDiscountPercent: null,
      priceBand: { min: null, max: null },
      preferredCategories: [],
      frequentlyExploredProducts: [],
      lastBoughtTitle: null,
      lastBoughtPrice: null,
      lastBoughtAt: null,
      repeatPurchaseLikely: false,
    }
    const set = purchasedProductIdSet(memory)
    expect(set.has('prod_1')).toBe(true)
    expect(set.has('prod_2')).toBe(true)
    expect(set.has('prod_3')).toBe(false)
  })
})
