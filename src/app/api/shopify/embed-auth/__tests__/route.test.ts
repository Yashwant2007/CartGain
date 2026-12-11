/**
 * @jest-environment node
 *
 * Regression tests for the embedded Shopify App Bridge session-token auth route.
 *
 * Verifies that a valid Shopify ID token mints a NextAuth session for the
 * connected store, that unknown shops get needsInstall: true, and that a
 * shop belonging to a different CartGain account gets mismatch: true.
 */
import { NextRequest } from 'next/server'
import { POST } from '@/app/api/shopify/embed-auth/route'
import prisma from '@/lib/db'
import { verifyShopifySessionToken } from '@/lib/shopify-session-token'

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    store: { findFirst: jest.fn() },
    user: { findUnique: jest.fn() },
  },
}))
jest.mock('next-auth', () => ({ getServerSession: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authOptions: {} }))
jest.mock('@/lib/rate-limit', () => ({ checkRateLimit: jest.fn(async () => ({ success: true })) }))
jest.mock('@/lib/observability/logger', () => ({ captureError: jest.fn(async () => {}) }))
jest.mock('@/lib/session-cookie', () => ({
  mintNextAuthSessionCookie: jest.fn(async () => {}),
}))
jest.mock('@/lib/shopify-session-token', () => ({
  verifyShopifySessionToken: jest.fn(),
}))

const prismaMock = prisma as unknown as {
  store: { findFirst: jest.Mock }
  user: { findUnique: jest.Mock }
}
const sessionMock = require('next-auth').getServerSession as jest.Mock
const mintMock = require('@/lib/session-cookie').mintNextAuthSessionCookie as jest.Mock
const verifyMock = verifyShopifySessionToken as jest.Mock

function embedAuthReq(token = 'any-token') {
  return new NextRequest('https://cart-gain.com/api/shopify/embed-auth', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token }),
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.SHOPIFY_API_SECRET = 'test-secret'
  process.env.SHOPIFY_API_KEY = 'test-key'
  sessionMock.mockResolvedValue(null)
  mintMock.mockResolvedValue(undefined)
  verifyMock.mockReturnValue(null)
})

describe('Shopify embed-auth route', () => {
  it('rejects requests without a token', async () => {
    const res = await POST(embedAuthReq(''))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.message).toBe('token is required')
  })

  it('rejects an invalid session token', async () => {
    verifyMock.mockReturnValue(null)
    const res = await POST(embedAuthReq('invalid.token.here'))
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.message).toBe('Invalid session token')
    expect(res.headers.get('X-Shopify-Retry-Invalid-Session-Request')).toBe('1')
  })

  it('returns needsInstall when the shop has no connected store', async () => {
    verifyMock.mockReturnValue({ shop: 'acme.myshopify.com' })
    prismaMock.store.findFirst.mockResolvedValue(null)

    const res = await POST(embedAuthReq())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.connected).toBe(false)
    expect(body.needsInstall).toBe(true)
    expect(mintMock).not.toHaveBeenCalled()
  })

  it('mints a NextAuth session when the shop is connected', async () => {
    verifyMock.mockReturnValue({ shop: 'acme.myshopify.com' })
    prismaMock.store.findFirst.mockResolvedValue({ id: 'store-1', userId: 'user-1' })
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'owner@shop.com',
      name: 'Owner',
      password: 'hashed',
      tokenVersion: 3,
    })

    const res = await POST(embedAuthReq())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.connected).toBe(true)
    expect(body.storeId).toBe('store-1')
    expect(body.userId).toBe('user-1')
    expect(mintMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        sub: 'user-1',
        email: 'owner@shop.com',
        name: 'Owner',
        storeId: 'store-1',
        requirePassword: false,
        tokenVersion: 3,
      }),
    )
  })

  it('returns mismatch when a different account is already signed in', async () => {
    verifyMock.mockReturnValue({ shop: 'acme.myshopify.com' })
    prismaMock.store.findFirst.mockResolvedValue({ id: 'store-1', userId: 'user-1' })
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'owner@shop.com',
      name: 'Owner',
      password: 'hashed',
      tokenVersion: 0,
    })
    sessionMock.mockResolvedValue({ user: { id: 'other-user' } })

    const res = await POST(embedAuthReq())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.connected).toBe(false)
    expect(body.mismatch).toBe(true)
    expect(mintMock).not.toHaveBeenCalled()
  })
})
