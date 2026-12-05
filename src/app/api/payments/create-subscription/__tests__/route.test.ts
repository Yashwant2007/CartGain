import { NextRequest } from 'next/server'
import { POST } from '../route'
import { getAuthContext } from '@/lib/embedded-auth'
import { checkRateLimit } from '@/lib/rate-limit'
import { getPlan, resolvePlanId } from '@/lib/payment'
import { resolveShopifyStoreForUser, shopifyBillingAvailability } from '@/lib/shopify-billing/service'
import { createShopifySubscription, cancelShopifySubscription, getShopifySubscriptionById } from '@/lib/shopify-billing/subscriptions'
import { ShopifyReconnectRequiredError } from '@/lib/shopify-billing/client'
import { resolveShopifyPlanTerms } from '@/lib/shopify-billing/plans'
import prisma from '@/lib/db'
import { captureError } from '@/lib/observability/logger'

jest.mock('next-auth', () => ({ getServerSession: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authOptions: {} }))
jest.mock('@/lib/embedded-auth', () => ({
  getAuthContext: jest.fn(),
  unauthorizedResponse: () => new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
}))
jest.mock('@/lib/rate-limit', () => ({ checkRateLimit: jest.fn() }))
jest.mock('@/lib/payment', () => ({
  cancelRazorpaySubscription: jest.fn(),
  getPlan: jest.fn(),
  resolvePlanId: jest.fn(),
}))
jest.mock('@/lib/app-base-url', () => ({ getAppBaseUrl: () => 'https://cart-gain.com' }))
jest.mock('@/lib/shopify-billing/service', () => ({
  resolveShopifyStoreForUser: jest.fn(),
  shopifyBillingAvailability: jest.fn(),
}))
jest.mock('@/lib/shopify-billing/plans', () => ({
  resolveShopifyPlanTerms: jest.fn(),
  annualCommitmentEndFrom: jest.fn(() => new Date('2026-12-31T00:00:00.000Z')),
  SHOPIFY_ANNUAL_COMMITMENT_DAYS: 365,
}))
jest.mock('@/lib/shopify-billing/subscriptions', () => ({
  createShopifySubscription: jest.fn(),
  cancelShopifySubscription: jest.fn(),
  getShopifySubscriptionById: jest.fn(),
}))
jest.mock('@/lib/shopify-billing/client', () => {
  class MockShopifyReconnectRequiredError extends Error {}
  return {
    ShopifyReconnectRequiredError: MockShopifyReconnectRequiredError,
    isShopifyAuthFailure: jest.fn(),
  }
})
jest.mock('@/lib/analytics/track', () => ({ track: jest.fn() }))
jest.mock('@/lib/observability/logger', () => ({ captureError: jest.fn() }))
jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: { subscription: { findFirst: jest.fn(), upsert: jest.fn(), update: jest.fn() } },
}))

const authMock = getAuthContext as jest.Mock
const rateLimitMock = checkRateLimit as jest.Mock
const storeMock = resolveShopifyStoreForUser as jest.Mock
const availabilityMock = shopifyBillingAvailability as jest.Mock
const createShopifyMock = createShopifySubscription as jest.Mock
const cancelShopifyMock = cancelShopifySubscription as jest.Mock
const captureErrorMock = captureError as jest.Mock
const prismaMock = prisma as any

const STORE = {
  id: 'store-1',
  domain: 'test3cg.myshopify.com',
  currency: 'INR',
  platform: 'shopify',
  isActive: false,
}

function makeRequest(body: Record<string, unknown> = { plan: 'growth', period: 'monthly' }) {
  return new NextRequest('https://cart-gain.com/api/payments/create-subscription', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  authMock.mockResolvedValue({
    type: 'shopify_session',
    user: { id: 'user-1', email: 'merchant@example.com' },
    store: { id: 'store-1', domain: 'test3cg.myshopify.com' },
  })
  rateLimitMock.mockResolvedValue({ success: true })
  ;(resolvePlanId as jest.Mock).mockReturnValue('growth')
  ;(getPlan as jest.Mock).mockReturnValue({ name: 'Growth', price: 1499, revSharePercent: 3.5 })
  ;(resolveShopifyPlanTerms as jest.Mock).mockReturnValue({
    currency: 'INR',
    planId: 'growth',
    period: 'monthly',
    recurringAmount: 1499,
    discountAmount: 0,
    discountIntervals: 0,
    cycleAmount: 1499,
    committedTotal: 1499,
    monthlyEquivalent: 1499,
    usageCap: 5000,
  })
  prismaMock.subscription.findFirst.mockResolvedValue(null)
  prismaMock.subscription.upsert.mockResolvedValue({})
})

describe('POST /api/payments/create-subscription', () => {
  it('returns an actionable reconnect error instead of silently using Razorpay', async () => {
    storeMock.mockResolvedValue(STORE)
    availabilityMock.mockReturnValue({
      available: false,
      currency: null,
      reason: 'store_inactive',
      tokenState: 'expired',
    })

    const res = await POST(makeRequest())

    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toMatchObject({
      code: 'SHOPIFY_STORE_INACTIVE',
      error: expect.stringContaining('test3cg.myshopify.com'),
    })
  })

  it('asks for a reconnect when the Shopify token expired without a refresh token', async () => {
    storeMock.mockResolvedValue(STORE)
    availabilityMock.mockReturnValue({
      available: false,
      currency: null,
      reason: 'reconnect_required',
      tokenState: 'expired',
    })

    const res = await POST(makeRequest({ plan: 'growth', period: 'monthly', provider: 'shopify' }))

    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toMatchObject({ code: 'SHOPIFY_RECONNECT_REQUIRED' })
    expect(createShopifyMock).not.toHaveBeenCalled()
  })

  it('turns an auth failure during Shopify subscription creation into a reconnect response', async () => {
    storeMock.mockResolvedValue({ ...STORE, isActive: true })
    availabilityMock.mockReturnValue({
      available: true,
      currency: 'INR',
      tokenState: 'refreshable',
    })
    ;(resolveShopifyPlanTerms as jest.Mock).mockReturnValue({
      currency: 'INR',
      planId: 'growth',
      period: 'monthly',
      recurringAmount: 1499,
      discountAmount: 0,
      discountIntervals: 0,
      cycleAmount: 1499,
      committedTotal: 1499,
      monthlyEquivalent: 1499,
      usageCap: null,
    })
    createShopifyMock.mockRejectedValue(new ShopifyReconnectRequiredError())

    const res = await POST(makeRequest())

    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toMatchObject({ code: 'SHOPIFY_RECONNECT_REQUIRED' })
    expect(prismaMock.subscription.upsert).not.toHaveBeenCalled()
  })

  it('returns the real Shopify billing failure with a stable code for support', async () => {
    storeMock.mockResolvedValue({ ...STORE, isActive: true })
    availabilityMock.mockReturnValue({ available: true, currency: 'INR', tokenState: 'ok' })
    ;(resolveShopifyPlanTerms as jest.Mock).mockReturnValue({
      currency: 'INR',
      planId: 'growth',
      period: 'monthly',
      recurringAmount: 1499,
      discountAmount: 0,
      discountIntervals: 0,
      cycleAmount: 1499,
      committedTotal: 1499,
      monthlyEquivalent: 1499,
      usageCap: null,
    })
    createShopifyMock.mockRejectedValue(new Error('GraphQL userErrors: replacement not allowed'))

    const res = await POST(makeRequest())

    expect(res.status).toBe(500)
    await expect(res.json()).resolves.toMatchObject({
      code: 'SHOPIFY_BILLING_CREATE_FAILED',
      error: 'GraphQL userErrors: replacement not allowed',
    })
    expect(captureErrorMock).toHaveBeenCalledWith(expect.objectContaining({
      component: 'billing',
      operation: 'create_subscription',
      persist: true,
    }))
  })

  it('keeps the merchant on their current plan while a replacement charge awaits approval', async () => {
    storeMock.mockResolvedValue({ ...STORE, isActive: true })
    availabilityMock.mockReturnValue({ available: true, currency: 'INR', tokenState: 'ok' })
    prismaMock.subscription.findFirst.mockResolvedValue({
      provider: 'shopify',
      status: 'active',
      plan: 'growth',
      shopDomain: 'test3cg.myshopify.com',
      shopifySubscriptionId: 'gid://shopify/AppSubscription/old',
      pendingShopifySubscriptionId: null,
    })
    cancelShopifyMock.mockResolvedValue(true)
    createShopifyMock.mockResolvedValue({
      shopifySubscriptionId: 'gid://shopify/AppSubscription/new',
      confirmationUrl: 'https://test.myshopify.com/approve',
    })

    const res = await POST(makeRequest({ plan: 'pro', period: 'yearly' }))

    expect(res.status).toBe(200)
    // The current subscription is NOT cancelled — Shopify replaces it only
    // after the merchant approves the new charge, so no service interruption
    // and a clean application charge history.
    expect(cancelShopifyMock).not.toHaveBeenCalled()
    expect(createShopifyMock).toHaveBeenCalledWith(expect.objectContaining({
      store: expect.objectContaining({ id: 'store-1' }),
    }))
    expect(storeMock).toHaveBeenCalledWith('user-1', 'store-1')
    const upsertArg = prismaMock.subscription.upsert.mock.calls[0][0]
    // The live plan is untouched while the replacement is pending.
    expect(upsertArg.update.plan).toBeUndefined()
    expect(upsertArg.update.shopifySubscriptionId).toBeUndefined()
    expect(upsertArg.update.pendingShopifySubscriptionId).toBe('gid://shopify/AppSubscription/new')
    expect(upsertArg.update.pendingPlan).toBe('growth')
    expect(upsertArg.update.pendingBillingPeriod).toBe('yearly')
  })

  it('blocks a second plan change while one is already awaiting approval', async () => {
    storeMock.mockResolvedValue({ ...STORE, isActive: true })
    availabilityMock.mockReturnValue({ available: true, currency: 'INR', tokenState: 'ok' })
    prismaMock.subscription.findFirst.mockResolvedValue({
      provider: 'shopify',
      status: 'active',
      plan: 'growth',
      shopDomain: 'test3cg.myshopify.com',
      shopifySubscriptionId: 'gid://shopify/AppSubscription/old',
      pendingShopifySubscriptionId: 'gid://shopify/AppSubscription/pending',
    })
    ;(getShopifySubscriptionById as jest.Mock).mockResolvedValue({
      missing: false,
      subscription: {
        id: 'gid://shopify/AppSubscription/pending',
        name: 'CartGain Growth (yearly)',
        status: 'pending',
        rawStatus: 'PENDING',
        currentPeriodEnd: null,
        lineItemId: null,
      },
    })

    const res = await POST(makeRequest())

    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toMatchObject({ code: 'PLAN_CHANGE_PENDING' })
    expect(createShopifyMock).not.toHaveBeenCalled()
  })

  it('clears a stale pending change that Shopify says is gone, so a new one can start', async () => {
    storeMock.mockResolvedValue({ ...STORE, isActive: true })
    availabilityMock.mockReturnValue({ available: true, currency: 'INR', tokenState: 'ok' })
    prismaMock.subscription.findFirst.mockResolvedValue({
      id: 'sub-1',
      provider: 'shopify',
      status: 'active',
      plan: 'growth',
      shopDomain: 'test3cg.myshopify.com',
      shopifySubscriptionId: 'gid://shopify/AppSubscription/old',
      pendingShopifySubscriptionId: 'gid://shopify/AppSubscription/pending',
    })
    ;(getShopifySubscriptionById as jest.Mock).mockResolvedValue({ missing: true, subscription: null })

    const res = await POST(makeRequest())

    expect(res.status).toBe(200)
    expect(prismaMock.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'sub-1' },
        data: expect.objectContaining({ pendingShopifySubscriptionId: null, pendingPlan: null }),
      }),
    )
    expect(createShopifyMock).toHaveBeenCalled()
  })

  it('keeps the pending change when Shopify cannot answer, so no second charge is created', async () => {
    storeMock.mockResolvedValue({ ...STORE, isActive: true })
    availabilityMock.mockReturnValue({ available: true, currency: 'INR', tokenState: 'ok' })
    prismaMock.subscription.findFirst.mockResolvedValue({
      id: 'sub-1',
      provider: 'shopify',
      status: 'active',
      plan: 'growth',
      shopDomain: 'test3cg.myshopify.com',
      shopifySubscriptionId: 'gid://shopify/AppSubscription/old',
      pendingShopifySubscriptionId: 'gid://shopify/AppSubscription/pending',
      pendingConfirmationUrl: 'https://admin.shopify.com/charges/pending',
    })
    // Uncertain answer: Shopify did not confirm absence.
    ;(getShopifySubscriptionById as jest.Mock).mockResolvedValue({
      missing: false,
      subscription: null,
      error: 'Shopify GraphQL HTTP 500',
    })

    const res = await POST(makeRequest())

    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toMatchObject({
      code: 'PLAN_CHANGE_PENDING',
      // The merchant is never left without a way out: the approval page is
      // returned with the error so they can approve or cancel the change.
      pendingConfirmationUrl: 'https://admin.shopify.com/charges/pending',
      verificationFailed: true,
    })
    expect(prismaMock.subscription.update).not.toHaveBeenCalled()
    expect(createShopifyMock).not.toHaveBeenCalled()
  })

  it('persists the Shopify approval URL with the pending charge', async () => {
    storeMock.mockResolvedValue({ ...STORE, isActive: true })
    availabilityMock.mockReturnValue({ available: true, currency: 'INR', tokenState: 'ok' })
    prismaMock.subscription.findFirst.mockResolvedValue({
      id: 'sub-1',
      provider: 'shopify',
      status: 'active',
      plan: 'growth',
      shopDomain: 'test3cg.myshopify.com',
      shopifySubscriptionId: 'gid://shopify/AppSubscription/old',
      pendingShopifySubscriptionId: null,
    })
    createShopifyMock.mockResolvedValue({
      shopifySubscriptionId: 'gid://shopify/AppSubscription/new',
      confirmationUrl: 'https://admin.shopify.com/charges/new',
    })

    const res = await POST(makeRequest())

    expect(res.status).toBe(200)
    const upsertArg = prismaMock.subscription.upsert.mock.calls[0][0]
    expect(upsertArg.update.pendingConfirmationUrl).toBe('https://admin.shopify.com/charges/new')
  })

  it('never dead-ends a merchant whose approval page is missing: the charge can still be cancelled', async () => {
    storeMock.mockResolvedValue({ ...STORE, isActive: true })
    availabilityMock.mockReturnValue({ available: true, currency: 'INR', tokenState: 'ok' })
    prismaMock.subscription.findFirst.mockResolvedValue({
      id: 'sub-1',
      provider: 'shopify',
      status: 'active',
      plan: 'growth',
      shopDomain: 'test3cg.myshopify.com',
      shopifySubscriptionId: 'gid://shopify/AppSubscription/old',
      pendingShopifySubscriptionId: 'gid://shopify/AppSubscription/pending',
      pendingConfirmationUrl: null,
    })
    ;(getShopifySubscriptionById as jest.Mock).mockResolvedValue({
      missing: false,
      subscription: null,
      error: 'Shopify GraphQL HTTP 500',
    })

    const res = await POST(makeRequest())

    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.code).toBe('PLAN_CHANGE_PENDING')
    expect(body.pendingConfirmationUrl).toBeNull()
    expect(body.error).toMatch(/cancel/i)
  })

  it('sends the annual tier as a discounted 30-day subscription so usage charges stay allowed', async () => {
    storeMock.mockResolvedValue({ ...STORE, isActive: true })
    availabilityMock.mockReturnValue({ available: true, currency: 'INR', tokenState: 'ok' })
    ;(resolveShopifyPlanTerms as jest.Mock).mockReturnValue({
      currency: 'INR',
      planId: 'growth',
      period: 'yearly',
      recurringAmount: 1499,
      discountAmount: 249.83,
      discountIntervals: 12,
      cycleAmount: 1249.17,
      committedTotal: 14990,
      monthlyEquivalent: 1249.17,
      usageCap: 5000,
    })
    createShopifyMock.mockResolvedValue({
      shopifySubscriptionId: 'gid://shopify/AppSubscription/new',
      confirmationUrl: 'https://test.myshopify.com/approve',
    })

    const res = await POST(makeRequest({ plan: 'growth', period: 'yearly' }))

    expect(res.status).toBe(200)
    expect(createShopifyMock).toHaveBeenCalledWith(expect.objectContaining({
      amount: 1499,
      discountAmount: 249.83,
      discountIntervals: 12,
      usageCap: 5000,
    }))
  })

  it('rejects a verified embedded shop that conflicts with the account subscription shop', async () => {
    storeMock.mockResolvedValue({ ...STORE, isActive: true })
    availabilityMock.mockReturnValue({ available: true, currency: 'INR', tokenState: 'ok' })
    prismaMock.subscription.findFirst.mockResolvedValue({
      provider: 'shopify',
      status: 'active',
      shopDomain: 'another-store.myshopify.com',
      shopifySubscriptionId: 'gid://shopify/AppSubscription/existing',
    })

    const res = await POST(makeRequest())

    expect(res.status).toBe(409)
    expect(createShopifyMock).not.toHaveBeenCalled()
  })

  it('rejects invalid billing periods instead of defaulting to monthly', async () => {
    storeMock.mockResolvedValue({ ...STORE, isActive: true })
    availabilityMock.mockReturnValue({ available: true, currency: 'INR', tokenState: 'ok' })

    const res = await POST(makeRequest({ plan: 'growth', period: 'annual' }))

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ code: 'INVALID_PERIOD' })
    expect(createShopifyMock).not.toHaveBeenCalled()
  })

  it('rejects unauthenticated url-shop fallback for state-changing billing', async () => {
    authMock.mockResolvedValue({
      type: 'url-shop',
      user: { id: 'user-1', email: 'merchant@example.com' },
      store: { id: 'store-1', domain: 'test3cg.myshopify.com' },
    })

    const res = await POST(makeRequest())

    expect(res.status).toBe(401)
    expect(createShopifyMock).not.toHaveBeenCalled()
  })
})
