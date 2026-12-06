/**
 * @jest-environment node
 *
 * Regression tests for the public /api/bargain/start hardening.
 *
 * Confirmed faults (audit):
 *  - F1a: the route auto-created the BargainConfig with `update: { enabled: true }`,
 *    so any anonymous visitor could re-enable bargaining on a store whose merchant
 *    had deliberately turned it OFF (the disabled flag never reached the gate).
 *  - F1b: the client-supplied `currency` was written straight onto Store.currency,
 *    letting an attacker rewrite the shop currency with an arbitrary string (or on
 *    a store already confirmed to a real non-default currency).
 *
 * Fix: never override an existing config, and only accept a currency that is a
 * real supported currency while the store is still on the schema default (USD).
 */
import { POST } from '@/app/api/bargain/start/route'
import { signSessionToken, verifySessionToken } from '@/lib/bargain/session-bind'
import prisma from '@/lib/db'

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    store: { findUnique: jest.fn(), update: jest.fn() },
    bargainConfig: { upsert: jest.fn(), findUnique: jest.fn() },
    bargainProduct: { findUnique: jest.fn() },
    bargainSession: { findFirst: jest.fn(), create: jest.fn() },
    bargainPurchaseMemory: { findMany: jest.fn() },
    cart: { findUnique: jest.fn(), update: jest.fn() },
    $transaction: jest.fn(async (ops: any[]) => Promise.all(ops)),
  },
}))

jest.mock('@/lib/rate-limit', () => ({
  checkSimpleRateLimit: jest.fn(async () => ({ allowed: true, retryAfter: 0 })),
  clientIp: jest.fn(() => '1.2.3.4'),
}))

jest.mock('@/lib/shopify', () => ({
  fetchShopifyProductPrice: jest.fn(async () => null),
  fetchShopifyProductDetail: jest.fn(async () => null),
}))

jest.mock('@/lib/services/bargain', () => {
  const actual = jest.requireActual('@/lib/services/bargain')
  return {
    ...actual,
    negotiateStep: jest.fn(async () => ({ reply: 'hi', tactic: 'chat', sentiment: 'neutral' })),
    buildCustomerContext: jest.fn(async () => null),
    computeMinPrice: jest.fn(async () => ({ minPrice: 500, isBargainable: true, reason: null })),
  }
})

jest.mock('@/lib/bargain/goals', () => ({
  buildGoalContextForNegotiation: jest.fn(async () => null),
  publicGoalView: jest.fn(() => undefined),
}))

jest.mock('@/lib/bargain/gate', () => ({
  getBargainGate: jest.fn(async () => ({ sessionsExhausted: false, subscriptionId: null, planId: 'free' })),
  recordBargainSessionOp: jest.fn(() => ({})),
  BARGAIN_SESSIONS_EXHAUSTED: 'BARGAIN_SESSIONS_EXHAUSTED',
}))

jest.mock('@/lib/bargain/purchase', () => ({
  generateClaimToken: jest.fn(() => 'tok'),
}))

jest.mock('@/lib/data-protection', () => ({
  logDataAccess: jest.fn(async () => {}),
}))

jest.mock('@/lib/analytics/track', () => ({
  track: jest.fn(async () => {}),
}))

const prismaMock = prisma as unknown as {
  store: { findUnique: jest.Mock; update: jest.Mock }
  bargainConfig: { upsert: jest.Mock; findUnique: jest.Mock }
  bargainProduct: { findUnique: jest.Mock }
  bargainSession: { findFirst: jest.Mock; create: jest.Mock }
  bargainPurchaseMemory: { findMany: jest.Mock }
  cart: { findUnique: jest.Mock; update: jest.Mock }
  $transaction: jest.Mock
}

function makeRequest(body: Record<string, unknown>) {
  return new Request('https://cart-gain.com/api/bargain/start', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
    body: JSON.stringify({
      storeId: 'store-1',
      shopifyProductId: 'gid://shopify/Product/1',
      originalPrice: 1000,
      ...body,
    }),
  }) as any
}

const baseStore = {
  id: 'store-1',
  isActive: true,
  name: 'Test Store',
  domain: 'test.myshopify.com',
  currency: 'USD',
  timezone: 'UTC',
  apiKey: 'shpat_x',
}

const originalLinkSecret = process.env.LINK_SECRET

function enableBargaining() {
  prismaMock.bargainConfig.upsert.mockResolvedValue({
    enabled: true,
    sessionTimeout: 600,
    maxAttempts: 3,
    aiPersona: 'friendly_shopkeeper',
    language: 'auto',
    minProfitPercent: 20,
  })
  prismaMock.bargainConfig.findUnique.mockResolvedValue({ enabled: true, minProfitPercent: 20 })
}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.LINK_SECRET = 'test-link-secret-long-enough'
  prismaMock.store.findUnique.mockResolvedValue({ ...baseStore })
  prismaMock.store.update.mockResolvedValue({ ...baseStore })
  // Merchant has bargaining DISABLED → the gate must refuse.
  prismaMock.bargainConfig.upsert.mockResolvedValue({
    enabled: false,
    sessionTimeout: 600,
    maxAttempts: 3,
    aiPersona: 'friendly_shopkeeper',
    language: 'auto',
    minProfitPercent: 20,
  })
  prismaMock.bargainConfig.findUnique.mockResolvedValue({ enabled: false, minProfitPercent: 20 })
  prismaMock.bargainProduct.findUnique.mockResolvedValue(null)
  prismaMock.bargainSession.findFirst.mockResolvedValue(null)
  prismaMock.bargainSession.create.mockResolvedValue({ id: 'session-1', messages: [] })
  prismaMock.bargainPurchaseMemory.findMany.mockResolvedValue([])
  prismaMock.cart.findUnique.mockResolvedValue(null)
  prismaMock.cart.update.mockResolvedValue({})
})

afterAll(() => {
  if (originalLinkSecret == null) delete process.env.LINK_SECRET
  else process.env.LINK_SECRET = originalLinkSecret
})

describe('POST /api/bargain/start — hardening', () => {
  it('refuses (403) a merchant-disabled store instead of force-enabling it', async () => {
    const res = await POST(makeRequest({}))
    expect(res.status).toBe(403)

    const upsertArg = prismaMock.bargainConfig.upsert.mock.calls[0][0]
    // The update branch must be a no-op — never force `enabled: true`.
    expect(upsertArg.update).toEqual({})
    expect(upsertArg.update.enabled).toBeUndefined()
  })

  it('refuses (503) immediately when the merchant emergency pause is on', async () => {
    prismaMock.bargainConfig.upsert.mockResolvedValue({
      enabled: true,
      emergencyPaused: true,
      sessionTimeout: 600,
      maxAttempts: 3,
      aiPersona: 'friendly_shopkeeper',
      language: 'auto',
      minProfitPercent: 20,
    })
    const res = await POST(makeRequest({}))
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body).toMatchObject({ paused: true })
  })

  it('syncs the shop currency only when the store is still on the default', async () => {
    await POST(makeRequest({ currency: 'INR' }))
    expect(prismaMock.store.update).toHaveBeenCalledWith({
      where: { id: 'store-1' },
      data: { currency: 'INR' },
    })
  })

  it('never rewrites a store already confirmed to a non-default currency', async () => {
    prismaMock.store.findUnique.mockResolvedValue({ ...baseStore, currency: 'EUR' })
    await POST(makeRequest({ currency: 'USD' }))
    expect(prismaMock.store.update).not.toHaveBeenCalled()
  })

  it('rejects unsupported currency values (no store write)', async () => {
    await POST(makeRequest({ currency: 'ZZZ' }))
    expect(prismaMock.store.update).not.toHaveBeenCalled()
  })

  it('locks bargaining after checkout until a newer verified purchase arrives', async () => {
    enableBargaining()
    prismaMock.bargainSession.findFirst.mockResolvedValueOnce({
      id: 'sess-1',
      customerFingerprint: null,
      cartToken: 'cart-1',
      checkoutOpenedAt: new Date('2026-11-18T10:00:00Z'),
      checkoutPurchaseAt: null,
    })
    prismaMock.bargainPurchaseMemory.findMany.mockResolvedValue([{
      shopifyOrderId: 'order-77',
      shopifyProductId: 'gid://shopify/Product/55',
      variantId: null,
      productTitle: 'Trail Runner',
      price: 79,
      currency: 'USD',
      purchasedAt: new Date('2026-11-10T10:00:00Z'),
    }])

    const res = await POST(makeRequest({ cartToken: 'cart-1' }))
    const body = await res.json()

    expect(res.status).toBe(409)
    expect(body.locked).toBe(true)
    expect(body.lastBought).toMatchObject({
      productTitle: 'Trail Runner',
      priceLabel: '$79.00',
      orderId: 'order-77',
    })
    expect(prismaMock.bargainSession.create).not.toHaveBeenCalled()
  })

  it('never shows store-wide purchase history to a shopper with no identity', async () => {
    enableBargaining()

    const res = await POST(makeRequest({}))
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(prismaMock.bargainPurchaseMemory.findMany).not.toHaveBeenCalled()
    expect(body.lastBought).toBeNull()
  })

  it('restores the full negotiating transcript and authoritative state on rejoin', async () => {
    enableBargaining()
    prismaMock.bargainSession.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'sess-1',
        shopifyProductId: 'gid://shopify/Product/1',
        originalPrice: 1000,
        currentOffer: 750,
        finalPrice: 700,
        status: 'active',
        attemptsUsed: 2,
        discountCode: null,
        purchaseUrl: null,
        language: 'en',
        startedAt: new Date('2026-11-23T10:00:00Z'),
        expiredAt: new Date(Date.now() + 600_000),
        messages: [
          { id: 'm1', role: 'ai', content: 'Welcome', offeredPrice: null, createdAt: new Date('2026-11-23T10:00:01Z') },
          { id: 'm2', role: 'customer', content: '700 please', offeredPrice: 700, createdAt: new Date('2026-11-23T10:00:05Z') },
          { id: 'm3', role: 'ai', content: 'I can do 750', offeredPrice: 750, createdAt: new Date('2026-11-23T10:00:07Z') },
        ],
      })

    const res = await POST(makeRequest({ customerFingerprint: 'fp-12345678' }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.existingSession).toBe(true)
    expect(body.session.messages).toHaveLength(3)
    expect(body.session.messages.map((message: any) => message.role)).toEqual(['ai', 'customer', 'ai'])
    expect(body.session).toMatchObject({ attemptsUsed: 2, currentOffer: 750, finalPrice: 700, status: 'active' })
    const include = prismaMock.bargainSession.findFirst.mock.calls[1][0].include
    expect(include.messages.take).toBe(200)
  })

  it('never hands a proofless duplicate caller another browser session', async () => {
    enableBargaining()
    prismaMock.bargainSession.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'sess-anon' })

    const res = await POST(makeRequest({}))
    const body = await res.json()

    expect(res.status).toBe(409)
    expect(body).not.toHaveProperty('sessionId')
    expect(body).not.toHaveProperty('sessionToken')
    expect(body).not.toHaveProperty('session')
    expect(body).not.toHaveProperty('lastBought')
    expect(body).not.toHaveProperty('finalCode')
    expect(prismaMock.bargainSession.create).not.toHaveBeenCalled()

    const anonWhere = prismaMock.bargainSession.findFirst.mock.calls[1][0].where
    expect(anonWhere).toMatchObject({ cartToken: null, customerPhone: null })
  })

  it('does not treat an email address as rejoin proof', async () => {
    enableBargaining()
    prismaMock.bargainSession.findFirst.mockResolvedValueOnce(null)

    const res = await POST(makeRequest({ customerEmail: 'buyer@example.com' }))
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(prismaMock.bargainSession.findFirst).toHaveBeenCalledTimes(1)
    expect(prismaMock.bargainSession.create).toHaveBeenCalledTimes(1)
  })

  it('still rejoins with a signed session token', async () => {
    enableBargaining()
    const token = signSessionToken('sess-1')!
    prismaMock.bargainSession.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'sess-1',
        shopifyProductId: 'gid://shopify/Product/1',
        originalPrice: 1000,
        currentOffer: 750,
        finalPrice: 700,
        status: 'active',
        attemptsUsed: 1,
        discountCode: 'BARGAIN_ABC',
        purchaseUrl: null,
        language: 'en',
        startedAt: new Date('2026-11-23T10:00:00Z'),
        expiredAt: new Date(Date.now() + 600_000),
        messages: [],
      })

    const res = await POST(makeRequest({ sessionToken: token }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(verifySessionToken('sess-1', body.sessionToken)).toBe(true)
    expect(prismaMock.bargainSession.findFirst.mock.calls[1][0].where).toMatchObject({ OR: [{ id: 'sess-1' }] })
  })
})
