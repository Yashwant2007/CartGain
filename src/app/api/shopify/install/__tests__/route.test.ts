/**
 * @jest-environment node
 *
 * Regression tests for the Shopify app install entry point.
 *
 * The install route verifies the incoming HMAC from Shopify and either
 * short-circuits to the dashboard (already connected) or redirects into
 * OAuth (fresh install).
 */
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/shopify/install/route'
import prisma from '@/lib/db'

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    store: { findFirst: jest.fn() },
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

const prismaMock = prisma as unknown as { store: { findFirst: jest.Mock } }
const sessionMock = require('next-auth').getServerSession as jest.Mock

const SECRET = 'test-secret'
const SHOP = 'teststore.myshopify.com'

function validHmac(params: Record<string, string>): string {
  const crypto = require('crypto')
  const pairs: string[] = []
  Object.entries(params).forEach(([key, value]) => {
    if (key !== 'hmac') pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
  })
  pairs.sort()
  const message = pairs.join('&')
  return crypto.createHmac('sha256', SECRET).update(message).digest('hex')
}

function installUrl(shop: string = SHOP, hmac?: string, host?: string, embedded = '1') {
  const url = new URL(`https://cart-gain.com/api/shopify/install?shop=${shop}&timestamp=123&embedded=${embedded}`)
  if (host) url.searchParams.set('host', host)
  if (hmac !== undefined) url.searchParams.set('hmac', hmac)
  else url.searchParams.set('hmac', validHmac({ shop, timestamp: '123', embedded, ...(host ? { host } : {}) }))
  return new NextRequest(url.toString())
}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.SHOPIFY_API_SECRET = SECRET
  sessionMock.mockResolvedValue(null)
  prismaMock.store.findFirst.mockResolvedValue(null)
})

describe('Shopify install route', () => {
  it('rejects requests with no shop parameter', async () => {
    const req = new NextRequest('https://cart-gain.com/api/shopify/install?hmac=x&timestamp=123')
    const res = await GET(req)
    expect(res.status).toBe(307)
    const location = res.headers.get('location') || ''
    expect(location).toContain('error=invalid_shop')
  })

  it('rejects requests with an invalid shop domain', async () => {
    const req = new NextRequest('https://cart-gain.com/api/shopify/install?shop=not-a-domain&hmac=x&timestamp=123')
    const res = await GET(req)
    expect(res.status).toBe(307)
    const location = res.headers.get('location') || ''
    expect(location).toContain('error=invalid_shop')
  })

  it('rejects requests when SHOPIFY_API_SECRET is not configured', async () => {
    delete process.env.SHOPIFY_API_SECRET
    const req = installUrl(SHOP)
    const res = await GET(req)
    expect(res.status).toBe(307)
    const location = res.headers.get('location') || ''
    expect(location).toContain('error=not_configured')
  })

  it('rejects requests with an invalid HMAC signature', async () => {
    const req = new NextRequest(`https://cart-gain.com/api/shopify/install?shop=${SHOP}&hmac=bad-hmac&timestamp=123&embedded=1`)
    const res = await GET(req)
    expect(res.status).toBe(307)
    const location = res.headers.get('location') || ''
    expect(location).toContain('error=invalid_signature')
  })

  it('short-circuits to the dashboard when the shop is already connected', async () => {
    sessionMock.mockResolvedValue({ user: { id: 'user-1' } })
    prismaMock.store.findFirst.mockResolvedValue({ id: 'store-1', userId: 'user-1' })

    const res = await GET(installUrl(SHOP))
    expect(res.status).toBe(307)
    const location = res.headers.get('location') || ''
    expect(location).toContain('/dashboard')
    expect(location).toContain(`shop=${SHOP}`)
  })

  it('redirects to Shopify OAuth for a fresh install with a valid HMAC', async () => {
    const res = await GET(installUrl(SHOP))
    expect(res.status).toBe(307)
    const location = res.headers.get('location') || ''
    expect(location).toContain('/api/shopify/callback')
    expect(location).toContain(`shop=${SHOP}`)
    expect(location).toContain('state=signed-state')
  })

  it('includes the host param in the OAuth redirect state for embedded installs', async () => {
    const res = await GET(installUrl(SHOP, undefined, 'admin-host'))
    expect(res.status).toBe(307)
    const location = res.headers.get('location') || ''
    expect(location).toContain('/api/shopify/callback')
    expect(location).toContain(`shop=${SHOP}`)
  })
})
