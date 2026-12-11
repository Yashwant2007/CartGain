/**
 * @jest-environment node
 */
jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    store: { findFirst: jest.fn() },
    platformConnection: { findUnique: jest.fn() },
  },
}))

jest.mock('@/lib/embedded-auth', () => ({
  getAuthContext: jest.fn(async () => ({ user: { id: 'user-1' } })),
  unauthorizedResponse: jest.fn(
    () => new (require('next/server').NextResponse)({ error: 'Unauthorized' }, { status: 401 }),
  ),
}))

import { NextRequest } from 'next/server'
import prisma from '@/lib/db'
import { getAuthContext } from '@/lib/embedded-auth'
import { GET } from '@/app/api/integrations/status/route'

const mockPrisma = prisma as any
const mockAuth = getAuthContext as jest.Mock

function baseStore(overrides: Record<string, unknown> = {}) {
  return {
    id: 'store-1',
    userId: 'user-1',
    name: 'Test Store',
    domain: 'test6cg.myshopify.com',
    platform: 'shopify',
    apiKey: null,
    apiSecret: null,
    webhookUrl: null,
    isActive: true,
    updatedAt: new Date('2026-12-11T00:00:00Z'),
    ...overrides,
  }
}

function get() {
  return GET(new NextRequest('https://cart-gain.com/api/integrations/status'))
}

beforeEach(() => {
  jest.clearAllMocks()
  mockAuth.mockResolvedValue({ user: { id: 'user-1' } })
  mockPrisma.platformConnection.findUnique.mockResolvedValue(null)
})

describe('GET /api/integrations/status', () => {
  it('does NOT report Shopify connected when the store only has platform=shopify but no OAuth token', async () => {
    mockPrisma.store.findFirst.mockResolvedValue(baseStore({ apiKey: null, apiSecret: null }))

    const res = await get()
    expect(res.status).toBe(200)
    const json = await res.json()

    const shopify = json.integrations.find((i: any) => i.id === 'shopify')
    expect(shopify.connected).toBe(false)
    expect(shopify.status).toBe('disconnected')
    expect(json.store.connected).toBe(false)
  })

  it('reports Shopify connected when an OAuth access token is present', async () => {
    mockPrisma.store.findFirst.mockResolvedValue(
      baseStore({ apiKey: 'encrypted-token', apiSecret: 'encrypted-shop' }),
    )

    const res = await get()
    const json = await res.json()

    const shopify = json.integrations.find((i: any) => i.id === 'shopify')
    expect(shopify.connected).toBe(true)
    expect(shopify.status).toBe('active')
    expect(json.store.connected).toBe(true)
  })

  it('does not treat a signup placeholder magento store as connected', async () => {
    mockPrisma.store.findFirst.mockResolvedValue(
      baseStore({ platform: 'magento', domain: 'shop.example.com' }),
    )

    const res = await get()
    const json = await res.json()

    expect(json.integrations.find((i: any) => i.id === 'magento').connected).toBe(false)
    expect(json.integrations.find((i: any) => i.id === 'shopify').connected).toBe(false)
  })

  it('reports a custom store connected when credentials exist', async () => {
    mockPrisma.store.findFirst.mockResolvedValue(
      baseStore({ platform: 'custom', domain: 'shop.example.com', webhookUrl: 'https://example.com/hook' }),
    )

    const res = await get()
    const json = await res.json()

    expect(json.store.connected).toBe(true)
    expect(json.integrations.find((i: any) => i.id === 'custom').connected).toBe(true)
  })

  it('still reports a fully connected WooCommerce connection', async () => {
    mockPrisma.store.findFirst.mockResolvedValue(
      baseStore({ platform: 'woocommerce', domain: 'https://shop.example.com' }),
    )
    mockPrisma.platformConnection.findUnique.mockResolvedValue({
      status: 'active',
      webhookUrl: 'https://cart-gain.com/api/webhooks/woocommerce',
      webhookSecret: 'enc',
      lastHealthStatus: 'ok',
      lastHealthCheckAt: new Date('2026-12-11T00:00:00Z'),
      lastHealthDetail: null,
      updatedAt: new Date('2026-12-11T00:00:00Z'),
      credentials: [{ keyFingerprint: 'abc', status: 'active' }],
      _count: { products: 1, orders: 2 },
    })

    const res = await get()
    const json = await res.json()

    expect(json.integrations.find((i: any) => i.id === 'woocommerce').connected).toBe(true)
  })
})
