/**
 * @jest-environment node
 *
 * Regression tests for the dashboard-driven Shopify connect route.
 *
 * Validates that a signed-in merchant can only connect shops they own,
 * that cross-tenant shops are rejected with STORE_CONNECTED_ELSEWHERE,
 * and that the OAuth authorize URL is returned with a signed state.
 */
import { NextRequest } from 'next/server'
import { POST } from '@/app/api/shopify/connect/route'
import prisma from '@/lib/db'

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    store: { findUnique: jest.fn(), findFirst: jest.fn() },
  },
}))
jest.mock('next-auth', () => ({ getServerSession: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authOptions: {} }))
jest.mock('@/lib/app-base-url', () => ({ getAppBaseUrl: jest.fn(() => 'https://cart-gain.com') }))
jest.mock('@/lib/shopify-oauth', () => ({
  signOAuthState: jest.fn(() => 'signed-state'),
  buildShopifyOAuthUrl: jest.fn(({ shop, state, redirectUri }: { shop: string; state: string; redirectUri: string }) =>
    new URL(`${redirectUri}?shop=${shop}&state=${state}`),
  ),
  isValidShopDomain: (d: string | null | undefined): d is string => {
    if (!d) return false
    return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(d)
  },
}))
jest.mock('@/lib/rate-limit', () => ({ checkRateLimit: jest.fn(async () => ({ success: true })) }))
jest.mock('@/lib/analytics/track', () => ({ track: jest.fn(async () => {}) }))
jest.mock('@/lib/observability/logger', () => ({ captureError: jest.fn(async () => {}) }))

const prismaMock = prisma as unknown as {
  store: { findUnique: jest.Mock; findFirst: jest.Mock }
}
const sessionMock = require('next-auth').getServerSession as jest.Mock

function connectReq(body: Record<string, unknown>) {
  return new NextRequest('https://cart-gain.com/api/shopify/connect', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.SHOPIFY_API_KEY = 'key'
  sessionMock.mockResolvedValue({ user: { id: 'user-1' } })
  prismaMock.store.findUnique.mockResolvedValue({
    id: 'store-1',
    userId: 'user-1',
    domain: 'old-store.myshopify.com',
  })
  prismaMock.store.findFirst.mockResolvedValue(null)
})

describe('Shopify connect route', () => {
  it('rejects unauthenticated requests', async () => {
    sessionMock.mockResolvedValue(null)
    const res = await POST(connectReq({ shop: 'test.myshopify.com', storeId: 'store-1' }))
    expect(res.status).toBe(401)
  })

  it('rejects when the store does not belong to the signed-in user', async () => {
    prismaMock.store.findUnique.mockResolvedValue({ id: 'store-1', userId: 'other-user' })
    const res = await POST(connectReq({ shop: 'test.myshopify.com', storeId: 'store-1' }))
    expect(res.status).toBe(403)
  })

  it('rejects an invalid shop domain', async () => {
    const res = await POST(connectReq({ shop: 'not-a-domain', storeId: 'store-1' }))
    expect(res.status).toBe(400)
  })

  it('rejects a shop already connected to another account (STORE_CONNECTED_ELSEWHERE)', async () => {
    prismaMock.store.findFirst.mockResolvedValue({ id: 'other-store' })
    const res = await POST(connectReq({ shop: 'taken.myshopify.com', storeId: 'store-1' }))
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.code).toBe('STORE_CONNECTED_ELSEWHERE')
  })

  it('returns an OAuth authorize URL for a valid connect request', async () => {
    const res = await POST(connectReq({ shop: 'test.myshopify.com', storeId: 'store-1' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.authUrl).toContain('/api/shopify/callback')
    expect(body.authUrl).toContain(`shop=test.myshopify.com`)
    expect(body.state).toBe('signed-state')
  })
})
