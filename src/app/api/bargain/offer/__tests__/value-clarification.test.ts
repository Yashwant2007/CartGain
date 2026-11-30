import { POST } from '@/app/api/bargain/offer/route'
import prisma from '@/lib/db'
import { signSessionToken } from '@/lib/bargain/session-bind'
import { track } from '@/lib/analytics/track'
import { recordLearningEvent } from '@/lib/bargain/learning/service'
import { negotiateStep } from '@/lib/services/bargain'

let mockProductContext: any
let mockNegotiateCalls = 0

jest.mock('@/lib/db', () => {
  const mock: any = {
    bargainSession: {
      findUnique: jest.fn(),
      findMany: jest.fn(async () => []),
      updateMany: jest.fn(),
      update: jest.fn(),
    },
    bargainConfig: { findUnique: jest.fn() },
    merchantConfig: { findUnique: jest.fn() },
    bargainProduct: { findUnique: jest.fn() },
    bargainMessage: { create: jest.fn() },
    bargainTurnClaim: { create: jest.fn(async () => ({})), delete: jest.fn(async () => ({})) },
    bargainQuote: { create: jest.fn(async ({ data }: any) => data) },
    bargainQuoteEvent: { create: jest.fn(async () => ({})) },
  }
  mock.$transaction = jest.fn(async (arg: any) => (typeof arg === 'function' ? arg(mock) : Promise.all(arg)))
  return { __esModule: true, default: mock }
})

jest.mock('@/lib/data-protection', () => ({ logDataAccess: jest.fn(async () => {}) }))
jest.mock('@/lib/analytics/track', () => ({ track: jest.fn(async () => {}) }))
jest.mock('@/lib/rate-limit', () => ({
  checkSimpleRateLimit: jest.fn(async () => ({ allowed: true, retryAfter: 0 })),
  clientIp: jest.fn(() => '1.2.3.4'),
}))
jest.mock('@/lib/bargain/product-fetcher', () => ({
  buildProductContext: jest.fn(async () => mockProductContext),
}))
jest.mock('@/lib/bargain/goals', () => ({
  buildGoalContextForNegotiation: jest.fn(async () => undefined),
  publicGoalView: jest.fn(() => undefined),
}))
jest.mock('@/lib/bargain/learning/service', () => ({
  resolveSessionLearning: jest.fn(async () => null),
  recordLearningEvent: jest.fn(async () => {}),
  loadLearningConfig: jest.fn(async () => null),
}))
jest.mock('@/lib/shopify', () => ({ fetchShopifyProducts: jest.fn(async () => []) }))
jest.mock('@/lib/bargain/cart-context-server', () => ({
  resolveVerifiedCartContext: jest.fn(async () => null),
}))

jest.mock('@/lib/services/bargain', () => {
  const actual = jest.requireActual('@/lib/services/bargain')
  return {
    ...actual,
    negotiateStep: jest.fn(async () => {
      mockNegotiateCalls += 1
      return {
        reply: 'model reply',
        decision: 'counter',
        counterOffer: 100,
        tactic: 'counter',
        sentiment: 'neutral',
        metadata: {},
      }
    }),
    computeMinPrice: jest.fn(async () => ({ minPrice: 50, source: 'test' })),
  }
})

const prismaMock = prisma as unknown as {
  bargainSession: { findUnique: jest.Mock; findMany: jest.Mock; updateMany: jest.Mock; update: jest.Mock }
  bargainConfig: { findUnique: jest.Mock }
  merchantConfig: { findUnique: jest.Mock }
  bargainProduct: { findUnique: jest.Mock }
  bargainMessage: { create: jest.Mock }
  bargainTurnClaim: { create: jest.Mock; delete: jest.Mock }
  bargainQuote: { create: jest.Mock }
  bargainQuoteEvent: { create: jest.Mock }
  $transaction: jest.Mock
}
const trackMock = track as jest.Mock
const negotiateMock = negotiateStep as jest.Mock
const learningMock = recordLearningEvent as jest.Mock

function request(message: string, turnId: string) {
  return new Request('https://cart-gain.com/api/bargain/offer', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: 'sess-value',
      sessionToken: signSessionToken('sess-value'),
      platform: 'shopify',
      message,
      turnId,
    }),
  }) as any
}

function session(messages: any[] = []) {
  return {
    id: 'sess-value',
    storeId: 'store-1',
    shopifyProductId: 'gid://shopify/Product/1',
    originalPrice: 3499,
    currentOffer: null,
    finalPrice: null,
    discountCode: null,
    purchaseUrl: null,
    claimToken: null,
    status: 'active',
    attemptsUsed: 1,
    expiredAt: new Date(Date.now() + 60_000),
    customerEmail: null,
    customerPhone: null,
    customerFingerprint: 'fingerprint',
    language: 'auto',
    cartToken: 'cart-token',
    store: { id: 'store-1', domain: 'test.myshopify.com', currency: 'INR', timezone: 'UTC', name: 'Test Store' },
    messages,
  }
}

function pendingMessages() {
  return [
    { role: 'customer', content: "I'm not sure if it's worth ₹700", offeredPrice: null, metadata: {} },
    {
      role: 'ai',
      content: 'Before we talk about the price, is your concern about value or budget?',
      offeredPrice: null,
      metadata: {
        tactic: 'value_budget_clarification',
        needsClarification: true,
        valueClarification: { needed: true, choice: 'unclear', resolved: false },
      },
    },
  ]
}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.LINK_SECRET = 'test-secret-at-least-16-chars-long'
  mockNegotiateCalls = 0
  mockProductContext = {
    productTitle: 'Vitamin C Brightening Serum',
    productId: 'gid://shopify/Product/1',
    merchantApprovedSellingPoints: ['lightweight daily vitamin C formula'],
    merchantFaq: [],
    description: 'A brightening serum.',
    price: 3499,
    compareAtPrice: null,
    currency: 'INR',
    fetchFailed: false,
  }
  prismaMock.bargainSession.findUnique.mockResolvedValue(session())
  prismaMock.bargainSession.updateMany.mockResolvedValue({ count: 1 })
  prismaMock.bargainSession.update.mockResolvedValue({})
  prismaMock.bargainMessage.create.mockResolvedValue({})
  prismaMock.bargainConfig.findUnique.mockResolvedValue({
    enabled: true,
    maxAttempts: 5,
    aiPersona: 'friendly_shopkeeper',
    language: 'auto',
    recommendationsEnabled: false,
    alternativeRecommendationsEnabled: false,
    bundleNegotiationEnabled: false,
  })
  prismaMock.merchantConfig.findUnique.mockResolvedValue(null)
  prismaMock.bargainProduct.findUnique.mockResolvedValue({
    minPrice: 50,
    isBargainable: true,
    productTitle: 'Vitamin C Brightening Serum',
  })
})

describe('offer route value clarification', () => {
  it('clarifies value versus budget before the model, discount, or attempt consumption', async () => {
    const res = await POST(request("I really like this serum, but I'm not sure if it's worth ₹700", 'turn-value-1'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({
      decision: 'chat',
      sessionStatus: 'active',
      needsClarification: true,
      valueClarification: { needed: true, choice: 'unclear', resolved: false },
      attemptsUsed: 1,
    })
    expect(body.reply).toMatch(/whether the serum delivers the results/i)
    expect(body.reply).toContain('₹3,499')
    expect(body.reply).toMatch(/budget/i)
    expect(body.negotiationIntelligence.customer.objection).toMatchObject({
      primary: 'value_vs_budget_ambiguity',
      valueVsBudgetChoice: 'unclear',
      needsValueVsBudgetClarification: true,
    })
    expect(mockNegotiateCalls).toBe(0)
    expect(negotiateMock).not.toHaveBeenCalled()
    expect(prismaMock.bargainSession.update).not.toHaveBeenCalled()
    expect(prismaMock.bargainMessage.create).toHaveBeenCalledTimes(2)
    expect(prismaMock.bargainMessage.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        role: 'ai',
        metadata: expect.objectContaining({
          tactic: 'value_budget_clarification',
          needsClarification: true,
          valueClarification: { needed: true, choice: 'unclear', resolved: false },
        }),
      }),
    }))
    expect(trackMock).toHaveBeenCalledWith(expect.objectContaining({
      name: 'cartgain_value_budget_clarification',
      properties: expect.objectContaining({ attemptsConsumed: false, choice: 'unclear' }),
    }))
    expect(learningMock).not.toHaveBeenCalled()
  })

  it('answers the value branch with only a verified product fact', async () => {
    prismaMock.bargainSession.findUnique.mockResolvedValue(session(pendingMessages()))

    const res = await POST(request('value', 'turn-value-2'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({
      decision: 'chat',
      needsClarification: false,
      valueClarification: { needed: false, choice: 'value', resolved: true },
    })
    expect(body.reply).toContain('lightweight daily vitamin C formula')
    expect(body.reply).not.toMatch(/\d/)
    expect(mockNegotiateCalls).toBe(0)
    expect(negotiateMock).not.toHaveBeenCalled()
    expect(prismaMock.bargainSession.update).not.toHaveBeenCalled()
    expect(trackMock).toHaveBeenCalledWith(expect.objectContaining({
      name: 'cartgain_value_budget_clarification',
      properties: expect.objectContaining({ attemptsConsumed: false, choice: 'value', resolved: true, pending: true }),
    }))
  })

  it('hands a budget answer to the normal authority-bounded negotiation path', async () => {
    prismaMock.bargainSession.findUnique.mockResolvedValue(session(pendingMessages()))

    const res = await POST(request("it's outside my budget", 'turn-value-3'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(mockNegotiateCalls).toBe(1)
    expect(negotiateMock).toHaveBeenCalledTimes(1)
    expect(body.reply).toBe('model reply')
    expect(trackMock).not.toHaveBeenCalledWith(expect.objectContaining({ name: 'cartgain_value_budget_clarification' }))
  })

  it('never bases the public shipping total on an offer the shopkeeper did not accept', async () => {
    prismaMock.bargainConfig.findUnique.mockResolvedValue({
      enabled: true,
      maxAttempts: 5,
      aiPersona: 'friendly_shopkeeper',
      language: 'auto',
      recommendationsEnabled: false,
      alternativeRecommendationsEnabled: false,
      bundleNegotiationEnabled: false,
      shippingAwareEnabled: true,
      shippingFlatCost: 49,
      freeShippingThreshold: null,
    })
    negotiateMock.mockResolvedValue({
      reply: 'Let me think about that.',
      decision: 'chat',
      counterOffer: null,
      tactic: 'chat',
      sentiment: 'neutral',
      metadata: {},
    })

    const res = await POST(request('can you do ₹700?', 'turn-shipping-basis-1'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.counterOffer).toBeNull()
    expect(body.shipping).toMatchObject({
      subtotal: 3499,
      shippingCost: 49,
      total: 3548,
    })
  })

  it('does not expose internal objection reasoning or pricing internals', async () => {
    const res = await POST(request('is it worth the price', 'turn-value-4'))
    const body = await res.json()
    const serialized = JSON.stringify(body)

    expect(res.status).toBe(200)
    for (const forbidden of [
      'recommendedAction',
      'confidence',
      'evidence',
      'clarify_value_or_budget',
      'floor',
      'minPrice',
      'basePrice',
      'margin',
    ]) {
      expect(serialized).not.toContain(forbidden)
    }
  })
})

afterAll(() => {
  delete process.env.LINK_SECRET
})
