/**
 * @jest-environment node
 *
 * Regression test: a Shopify shop that is already CONNECTED to another
 * CartGain account must not dead-end the merchant.
 *
 * Fault: the install-origin OAuth callback redirected to a bare
 * `?shopify_error=Store+already+linked+to+another+account` — the merchant had
 * no way forward at all (no sign-in hint, no shop context). It also created a
 * stray CartGain account for the shop owner BEFORE discovering the conflict.
 *
 * The fix resolves the connected store first and, when it belongs to a
 * different account, sends the merchant to sign in with that account (keeping
 * the shop/host context) instead of connecting the shop twice or handing this
 * person the other account's dashboard.
 */
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/shopify/callback/route'
import prisma from '@/lib/db'

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(), create: jest.fn() },
    store: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    campaign: { count: jest.fn(), create: jest.fn() },
    aiSuggestion: { create: jest.fn() },
    bargainConfig: { upsert: jest.fn() },
    bargainLearningConfig: { findUnique: jest.fn(), create: jest.fn() },
  },
}))

jest.mock('next-auth/jwt', () => ({ encode: jest.fn(async () => 'SIGNED_SESSION') }))
jest.mock('@/lib/app-base-url', () => ({ getAppBaseUrl: jest.fn(() => 'https://cart-gain.com') }))
jest.mock('@/lib/encryption', () => ({ encrypt: jest.fn(() => 'enc') }))
jest.mock('@/lib/shopify', () => ({ assertAllowedShopifyHost: jest.fn(), SHOPIFY_API_VERSION: '2026-04' }))
jest.mock('@/lib/services/ai', () => ({ generateCampaignSetup: jest.fn(async () => null) }))
jest.mock('@/lib/subscription', () => ({ createFreeSubscription: jest.fn(async () => {}) }))
jest.mock('@/lib/shopify-oauth', () => ({
  verifyOAuthState: jest.fn(() => ({ shop: 'test.myshopify.com', host: 'embed-host' })),
  verifyShopifyCallbackHmac: jest.fn(() => true),
  isValidShopDomain: jest.fn(() => true),
  migrateNonExpiringOfflineToken: jest.fn(async () => null),
}))
jest.mock('@/lib/analytics/track', () => ({ track: jest.fn(async () => {}) }))
jest.mock('@/lib/observability/logger', () => ({ captureError: jest.fn(async () => {}) }))

const prismaMock = prisma as any

beforeEach(() => {
  jest.clearAllMocks()
  process.env.SHOPIFY_API_KEY = 'key'
  process.env.SHOPIFY_API_SECRET = 'secret'
  process.env.NEXTAUTH_SECRET = 'nextauth-secret'

  ;(global as any).fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({
      access_token: 'tok',
      associated_user: { email: 'owner@shop.com', first_name: 'Owner' },
    }),
  }))
})

function makeRequest() {
  return new NextRequest(
    'https://cart-gain.com/api/shopify/callback?shop=test.myshopify.com&code=abc&state=st&host=embed-host',
  )
}

describe('Shopify install callback — shop already connected to another account', () => {
  beforeEach(() => {
    // The shop is connected to another CartGain account.
    prismaMock.store.findFirst.mockImplementation(async ({ where }: any) => {
      if (where?.domain) {
        return {
          id: 'store-other',
          userId: 'user-other',
          name: 'Other Account Store',
          domain: 'test.myshopify.com',
          platform: 'shopify',
          isActive: true,
        }
      }
      return null
    })
    prismaMock.user.findUnique.mockImplementation(async ({ where }: any) => {
      if (where?.email === 'owner@shop.com') {
        return { id: 'user-1', email: 'owner@shop.com', name: 'Owner', password: null, tokenVersion: 0 }
      }
      if (where?.id === 'user-other') {
        return { id: 'user-other', email: 'other@shop.com', name: 'Other', password: null, tokenVersion: 0 }
      }
      if (where?.id === 'user-1') {
        return { id: 'user-1', email: 'owner@shop.com', name: 'Owner', password: null, tokenVersion: 0 }
      }
      return null
    })
  })

  it('sends the merchant to sign in with the owning account instead of dead-ending', async () => {
    const res = await GET(makeRequest())

    const location = res.headers.get('location') || ''
    expect(res.status).toBe(307)
    expect(location).toContain('/login')
    expect(location).toContain('error=StoreConnectedElsewhere')
    // The shop context is preserved so the merchant lands back in the app.
    expect(location).toContain('shop=test.myshopify.com')
    expect(location).toContain('host=embed-host')
  })

  it('never connects the same shop to a second account', async () => {
    await GET(makeRequest())

    expect(prismaMock.store.create).not.toHaveBeenCalled()
    expect(prismaMock.store.update).not.toHaveBeenCalled()
  })

  it('does not create a stray account for the shop owner', async () => {
    await GET(makeRequest())

    expect(prismaMock.user.create).not.toHaveBeenCalled()
  })

  it('keeps working when the same account owns the connected store', async () => {
    prismaMock.store.findFirst.mockImplementation(async ({ where }: any) => {
      if (where?.domain) {
        return {
          id: 'store-mine',
          userId: 'user-1',
          name: 'My Store',
          domain: 'test.myshopify.com',
          platform: 'shopify',
          isActive: true,
        }
      }
      return null
    })
    prismaMock.store.findUnique.mockResolvedValue({
      id: 'store-mine',
      userId: 'user-1',
      name: 'My Store',
      domain: 'test.myshopify.com',
      currency: 'USD',
    })
    prismaMock.store.update.mockResolvedValue({ id: 'store-mine', userId: 'user-1' })
    prismaMock.campaign.count.mockResolvedValue(1)
    prismaMock.bargainConfig.upsert.mockResolvedValue({})

    const res = await GET(makeRequest())

    const location = res.headers.get('location') || ''
    expect(location).not.toContain('StoreConnectedElsewhere')
    expect(prismaMock.store.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'store-mine' },
        data: expect.objectContaining({ domain: 'test.myshopify.com' }),
      }),
    )
  })
})
