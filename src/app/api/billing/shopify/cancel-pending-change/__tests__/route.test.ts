import { NextRequest } from 'next/server'
import { POST } from '../route'
import { getAuthContext } from '@/lib/embedded-auth'
import { checkRateLimit } from '@/lib/rate-limit'
import prisma from '@/lib/db'
import {
  resolveShopifyStoreForUser,
  resolveShopifyStoreForDomain,
} from '@/lib/shopify-billing/service'
import {
  cancelShopifySubscription,
  getShopifySubscriptionById,
} from '@/lib/shopify-billing/subscriptions'

jest.mock('next-auth', () => ({ getServerSession: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authOptions: {} }))
jest.mock('@/lib/embedded-auth', () => ({
  getAuthContext: jest.fn(),
  unauthorizedResponse: () => new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
}))
jest.mock('@/lib/rate-limit', () => ({ checkRateLimit: jest.fn() }))
jest.mock('@/lib/shopify-billing/service', () => ({
  resolveShopifyStoreForUser: jest.fn(),
  resolveShopifyStoreForDomain: jest.fn(),
}))
jest.mock('@/lib/shopify-billing/subscriptions', () => ({
  cancelShopifySubscription: jest.fn(),
  getShopifySubscriptionById: jest.fn(),
}))
jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: { subscription: { findFirst: jest.fn(), update: jest.fn() } },
}))

const authMock = getAuthContext as jest.Mock
const rateLimitMock = checkRateLimit as jest.Mock
const storeMock = resolveShopifyStoreForUser as jest.Mock
const domainStoreMock = resolveShopifyStoreForDomain as jest.Mock
const cancelMock = cancelShopifySubscription as jest.Mock
const lookupMock = getShopifySubscriptionById as jest.Mock
const subFindFirst = (prisma.subscription.findFirst as jest.Mock)
const subUpdate = (prisma.subscription.update as jest.Mock)

const store = { id: 'store-1', domain: 'test6cg.myshopify.com', currency: 'INR' }

function request(body: Record<string, unknown> = {}) {
  return new NextRequest('https://cart-gain.com/api/billing/shopify/cancel-pending-change', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

describe('POST /api/billing/shopify/cancel-pending-change', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    authMock.mockResolvedValue({ type: 'nextauth', user: { id: 'user-1' }, store: { id: 'store-1' } })
    rateLimitMock.mockResolvedValue({ success: true })
    storeMock.mockResolvedValue(store)
    domainStoreMock.mockResolvedValue(store)
    subFindFirst.mockResolvedValue({
      id: 'sub-1',
      pendingShopifySubscriptionId: 'gid://shopify/AppSubscription/pending',
      plan: 'growth',
      status: 'active',
    })
    subUpdate.mockResolvedValue({})
    lookupMock.mockResolvedValue({
      missing: false,
      subscription: { rawStatus: 'PENDING', confirmationUrl: 'https://admin.shopify.com/charges/1' },
    })
    cancelMock.mockResolvedValue(true)
  })

  it('rejects an unauthenticated caller', async () => {
    authMock.mockResolvedValue(null)
    const res = await POST(request())
    expect(res.status).toBe(401)
    expect(cancelMock).not.toHaveBeenCalled()
  })

  it('rejects a url-shop caller', async () => {
    authMock.mockResolvedValue({ type: 'url-shop', user: { id: 'user-1' } })
    const res = await POST(request())
    expect(res.status).toBe(401)
  })

  it('cancels the pending charge at Shopify and clears only the pending state', async () => {
    const res = await POST(request({ shopDomain: 'test6cg.myshopify.com' }))
    expect(res.status).toBe(200)
    expect(cancelMock).toHaveBeenCalledWith(store, 'gid://shopify/AppSubscription/pending')
    expect(subUpdate).toHaveBeenCalledTimes(1)
    const data = subUpdate.mock.calls[0][0].data
    expect(data.pendingShopifySubscriptionId).toBeNull()
    expect(data.pendingPlan).toBeNull()
    // The applied plan and the current charge are never touched.
    expect(data.plan).toBeUndefined()
    expect(data.shopifySubscriptionId).toBeUndefined()
    expect(data.status).toBeUndefined()
  })

  it('keeps the pending state when Shopify refuses to cancel the charge', async () => {
    cancelMock.mockResolvedValue(false)
    const res = await POST(request())
    expect(res.status).toBe(409)
    expect(subUpdate).not.toHaveBeenCalled()
  })

  it('still asks Shopify to cancel the charge when the status lookup is uncertain', async () => {
    lookupMock.mockRejectedValue(new Error('shopify timeout'))
    const res = await POST(request())
    expect(res.status).toBe(200)
    expect(cancelMock).toHaveBeenCalledWith(store, 'gid://shopify/AppSubscription/pending')
    expect(subUpdate).toHaveBeenCalledTimes(1)
  })

  it('keeps the pending state when the status lookup failed and Shopify cannot cancel', async () => {
    lookupMock.mockRejectedValue(new Error('shopify timeout'))
    cancelMock.mockResolvedValue(false)
    const res = await POST(request())
    expect(res.status).toBe(409)
    expect(subUpdate).not.toHaveBeenCalled()
  })

  it('clears the local state without a gateway call when Shopify already killed the charge', async () => {
    lookupMock.mockResolvedValue({
      missing: false,
      subscription: { rawStatus: 'DECLINED', confirmationUrl: null },
    })
    const res = await POST(request())
    expect(res.status).toBe(200)
    expect(cancelMock).not.toHaveBeenCalled()
    expect(subUpdate).toHaveBeenCalledTimes(1)
  })

  it('clears the local state when Shopify says the charge does not exist', async () => {
    lookupMock.mockResolvedValue({ missing: true, subscription: null })
    const res = await POST(request())
    expect(res.status).toBe(200)
    expect(cancelMock).not.toHaveBeenCalled()
    expect(subUpdate).toHaveBeenCalledTimes(1)
  })

  it('refuses when there is no pending plan change', async () => {
    subFindFirst.mockResolvedValue({
      id: 'sub-1',
      pendingShopifySubscriptionId: null,
      plan: 'growth',
      status: 'active',
    })
    const res = await POST(request())
    expect(res.status).toBe(400)
    expect(cancelMock).not.toHaveBeenCalled()
    expect(subUpdate).not.toHaveBeenCalled()
  })

  it('does not cancel a charge that belongs to another shop', async () => {
    domainStoreMock.mockResolvedValue(null)
    const res = await POST(request({ shopDomain: 'other-shop.myshopify.com' }))
    expect(res.status).toBe(404)
    expect(cancelMock).not.toHaveBeenCalled()
    expect(subUpdate).not.toHaveBeenCalled()
  })
})
