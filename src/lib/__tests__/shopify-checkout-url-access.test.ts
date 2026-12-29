import prisma from '@/lib/db'
import {
  fetchAbandonedCheckouts,
  fetchAbandonedCheckoutsDetailed,
  ShopifyGraphQLError,
  syncAbandonedCheckouts,
} from '@/lib/shopify'

jest.mock('@/lib/encryption', () => ({
  decrypt: (value: string) => value,
  encrypt: (value: string) => value,
}))

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    store: {
      update: jest.fn(),
    },
    cart: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
    },
  },
}))

jest.mock('@/lib/analytics/track', () => ({ track: jest.fn() }))
jest.mock('@/lib/data-protection', () => ({ logDataAccess: jest.fn() }))
jest.mock('@/lib/alerter', () => ({ sendAlert: jest.fn() }))
jest.mock('@/lib/recovery/recipients', () => ({
  ensureRecipientForCart: jest.fn(async () => ({ name: null, phone: null })),
}))

const storeUpdate = prisma.store.update as jest.Mock
const cartFindUnique = prisma.cart.findUnique as jest.Mock
const cartUpsert = prisma.cart.upsert as jest.Mock

const store = {
  id: 's1',
  domain: 'shop.myshopify.com',
  apiKey: 'token',
  shopifyRefreshToken: 'refresh',
  shopifyTokenExpiresAt: new Date(Date.now() + 1_000_000),
  userId: 'u1',
  abandonedCheckoutUrlAccess: 'ACCESS_DENIED',
  abandonedCheckoutUrlCheckedAt: new Date('2026-12-29T00:15:00.619Z'),
}

type GraphQLErrorInput = { message: string; extensions?: Record<string, unknown> }

function graphqlResponse(data: unknown, errors?: GraphQLErrorInput[]) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => ({ data, errors }),
  }
}

function coreData() {
  return {
    abandonedCheckouts: {
      nodes: [
        {
          id: 'gid://shopify/AbandonedCheckout/1',
          completedAt: null,
          createdAt: new Date().toISOString(),
          totalPriceSet: { shopMoney: { amount: '10.00', currencyCode: 'USD' } },
          customer: null,
          billingAddress: null,
          shippingAddress: null,
          lineItems: { nodes: [] },
        },
      ],
    },
  }
}

function urlData(url = 'https://shop.myshopify.com/checkouts/cart-token-abc/recover?key=abc123') {
  return {
    abandonedCheckouts: {
      nodes: [{ id: 'gid://shopify/AbandonedCheckout/1', abandonedCheckoutUrl: url }],
    },
  }
}

function mockQueryRoutes(routes: {
  core?: unknown
  urls?: { data?: unknown; errors?: GraphQLErrorInput[] } | null
}) {
  const fetchMock = jest.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}')) as { query?: string }
    const query = body.query || ''
    if (query.includes('abandonedCheckoutUrl')) {
      if (!routes.urls) throw new Error('Unexpected abandonedCheckoutUrl query')
      return graphqlResponse(routes.urls.data ?? null, routes.urls.errors)
    }
    if (query.includes('abandonedCheckouts')) {
      return graphqlResponse(routes.core ?? coreData())
    }
    return graphqlResponse({ customers: { nodes: [] } })
  })
  global.fetch = fetchMock as any
  return fetchMock
}

function urlQueryCalls(fetchMock: jest.Mock) {
  return fetchMock.mock.calls.filter((call) => {
    const body = JSON.parse(String((call[1] as RequestInit)?.body || '{}')) as { query?: string }
    return String(body.query || '').includes('abandonedCheckoutUrl')
  })
}

describe('abandoned checkout URL capability cache', () => {
  const originalFetch = global.fetch
  const originalEnvFlag = process.env.SHOPIFY_CHECKOUT_URL_QUERY_ENABLED

  beforeEach(() => {
    jest.clearAllMocks()
    delete process.env.SHOPIFY_CHECKOUT_URL_QUERY_ENABLED
    storeUpdate.mockResolvedValue({})
    cartFindUnique.mockResolvedValue(null)
    cartUpsert.mockResolvedValue({})
    ;(prisma.cart.update as jest.Mock).mockResolvedValue({})
  })

  afterEach(() => {
    global.fetch = originalFetch
    if (originalEnvFlag === undefined) delete process.env.SHOPIFY_CHECKOUT_URL_QUERY_ENABLED
    else process.env.SHOPIFY_CHECKOUT_URL_QUERY_ENABLED = originalEnvFlag
  })

  it('never probes ACCESS_DENIED on sweeps even after 7 hours and still returns core checkouts', async () => {
    const checkedAt = new Date(Date.now() - 7 * 60 * 60 * 1000)
    const fetchMock = mockQueryRoutes({})

    const result = await fetchAbandonedCheckoutsDetailed({
      ...store,
      abandonedCheckoutUrlCheckedAt: checkedAt,
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(urlQueryCalls(fetchMock)).toHaveLength(0)
    expect(result.urlAccess).toBe('ACCESS_DENIED')
    expect(result.urlCheckedAt).toBeNull()
    expect(result.urlStatusCounts).toEqual({ ACCESS_DENIED: 1 })
    expect(result.deniedReason).toBeUndefined()
    expect(result.checkouts).toHaveLength(1)
    expect(result.checkouts[0]).toEqual(
      expect.objectContaining({
        id: '1',
        token: null,
        cart_token: null,
        recovery_url_status: 'ACCESS_DENIED',
      }),
    )
  })

  it('never probes ACCESS_DENIED when SHOPIFY_CHECKOUT_URL_QUERY_ENABLED=true (requires explicit option)', async () => {
    process.env.SHOPIFY_CHECKOUT_URL_QUERY_ENABLED = 'true'
    const fetchMock = mockQueryRoutes({})

    const result = await fetchAbandonedCheckoutsDetailed({
      ...store,
      abandonedCheckoutUrlCheckedAt: null,
    })

    expect(urlQueryCalls(fetchMock)).toHaveLength(0)
    expect(result.urlCheckedAt).toBeNull()
    expect(result.urlAccess).toBe('ACCESS_DENIED')
  })

  it('never probes UNKNOWN on default sweeps, returns tokenless core checkouts, and does no DB writes', async () => {
    const fetchMock = mockQueryRoutes({})

    const synced = await syncAbandonedCheckouts({
      ...store,
      abandonedCheckoutUrlAccess: 'UNKNOWN',
      abandonedCheckoutUrlCheckedAt: null,
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(urlQueryCalls(fetchMock)).toHaveLength(0)
    expect(synced).toBe(0)
    expect(storeUpdate).not.toHaveBeenCalled()
    expect(cartFindUnique).not.toHaveBeenCalled()
    expect(cartUpsert).not.toHaveBeenCalled()

    const detailed = await fetchAbandonedCheckoutsDetailed({
      ...store,
      abandonedCheckoutUrlAccess: 'UNKNOWN',
      abandonedCheckoutUrlCheckedAt: null,
    })
    expect(detailed.checkouts).toHaveLength(1)
    expect(detailed.checkouts[0].token).toBeNull()
    expect(detailed.checkouts[0].recovery_url_status).toBe('MISSING')
    expect(detailed.urlStatusCounts).toEqual({ MISSING: 1 })
  })

  it('leaves a persisted ACCESS_DENIED store timestamp and state untouched during syncAbandonedCheckouts', async () => {
    const checkedAt = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const fetchMock = mockQueryRoutes({})

    const synced = await syncAbandonedCheckouts({
      ...store,
      abandonedCheckoutUrlCheckedAt: checkedAt,
    })

    expect(urlQueryCalls(fetchMock)).toHaveLength(0)
    expect(synced).toBe(0)
    expect(storeUpdate).not.toHaveBeenCalled()
    expect(cartUpsert).not.toHaveBeenCalled()
  })

  it('keeps tokenless core checkouts out of fetchAbandonedCheckouts (token-only compatibility helper)', async () => {
    mockQueryRoutes({})
    const result = await fetchAbandonedCheckouts(store)
    expect(result).toEqual([])
  })

  it('probes UNKNOWN when explicitly opted in and maps extensions.code ACCESS_DENIED with non-matching message', async () => {
    const fetchMock = mockQueryRoutes({
      urls: {
        data: null,
        errors: [
          {
            message: "Field 'abandonedCheckoutUrl' is not accessible for this app",
            extensions: { code: 'ACCESS_DENIED' },
          },
        ],
      },
    })

    const result = await fetchAbandonedCheckoutsDetailed(
      { ...store, abandonedCheckoutUrlAccess: 'UNKNOWN', abandonedCheckoutUrlCheckedAt: null },
      50,
      { probeRecoveryUrls: true },
    )

    expect(urlQueryCalls(fetchMock)).toHaveLength(1)
    expect(result.urlAccess).toBe('ACCESS_DENIED')
    expect(result.deniedReason).toBe('ACCESS_DENIED')
    expect(result.urlCheckedAt).toBeInstanceOf(Date)
    expect(result.checkouts).toHaveLength(1)
    expect(result.checkouts[0].token).toBeNull()
    expect(result.checkouts[0].recovery_url_status).toBe('ACCESS_DENIED')
  })

  it('persists a new ACCESS_DENIED denial once and never touches store/cart rows on subsequent sweeps', async () => {
    mockQueryRoutes({
      urls: {
        data: null,
        errors: [
          {
            message: "Field 'abandonedCheckoutUrl' is not accessible",
            extensions: { code: 'ACCESS_DENIED' },
          },
        ],
      },
    })

    const synced = await syncAbandonedCheckouts(
      { ...store, abandonedCheckoutUrlAccess: 'UNKNOWN', abandonedCheckoutUrlCheckedAt: null },
      { probeRecoveryUrls: true },
    )
    expect(synced).toBe(0)
    expect(storeUpdate).toHaveBeenCalledTimes(1)
    expect(storeUpdate).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: {
        abandonedCheckoutUrlAccess: 'ACCESS_DENIED',
        abandonedCheckoutUrlCheckedAt: expect.any(Date),
      },
    })
    expect(cartUpsert).not.toHaveBeenCalled()

    storeUpdate.mockClear()
    const secondFetch = mockQueryRoutes({})
    await syncAbandonedCheckouts({
      ...store,
      abandonedCheckoutUrlAccess: 'ACCESS_DENIED',
      abandonedCheckoutUrlCheckedAt: new Date(Date.now() - 7 * 60 * 60 * 1000),
    })
    expect(urlQueryCalls(secondFetch)).toHaveLength(0)
    expect(storeUpdate).not.toHaveBeenCalled()
  })

  it('maps transient Query B failures to RETRIEVAL_FAILED without touching core checkouts', async () => {
    mockQueryRoutes({
      urls: { data: null, errors: [{ message: 'Internal server error', extensions: { code: 'INTERNAL_SERVER_ERROR' } }] },
    })

    const result = await fetchAbandonedCheckoutsDetailed(
      { ...store, abandonedCheckoutUrlAccess: 'UNKNOWN', abandonedCheckoutUrlCheckedAt: null },
      50,
      { probeRecoveryUrls: true },
    )

    expect(result.urlAccess).toBe('RETRIEVAL_FAILED')
    expect(result.deniedReason).toBe('RETRIEVAL_FAILED')
    expect(result.checkouts).toHaveLength(1)
    expect(result.checkouts[0].token).toBeNull()
    expect(result.checkouts[0].recovery_url_status).toBe('RETRIEVAL_FAILED')
  })

  it('fetches URLs for AVAILABLE stores on every sweep and syncs carts with tokens', async () => {
    const fetchMock = mockQueryRoutes({ urls: { data: urlData() } })

    const synced = await syncAbandonedCheckouts({
      ...store,
      abandonedCheckoutUrlAccess: 'AVAILABLE',
      abandonedCheckoutUrlCheckedAt: new Date(),
    })

    expect(urlQueryCalls(fetchMock)).toHaveLength(1)
    expect(cartUpsert).toHaveBeenCalledTimes(1)
    expect(cartUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { storeId_cartId: { storeId: 's1', cartId: 'cart-token-abc' } },
        update: expect.objectContaining({ platform: 'shopify', platformCartId: 'cart-token-abc', recoveryUrlStatus: 'AVAILABLE' }),
        create: expect.objectContaining({ platform: 'shopify', platformCartId: 'cart-token-abc' }),
      }),
    )
    expect(synced).toBe(1)
  })

  it('probes UNKNOWN when SHOPIFY_CHECKOUT_URL_QUERY_ENABLED=true and syncs token carts', async () => {
    process.env.SHOPIFY_CHECKOUT_URL_QUERY_ENABLED = 'true'
    mockQueryRoutes({ urls: { data: urlData() } })

    const synced = await syncAbandonedCheckouts({
      ...store,
      abandonedCheckoutUrlAccess: 'UNKNOWN',
      abandonedCheckoutUrlCheckedAt: null,
    })

    expect(cartUpsert).toHaveBeenCalledTimes(1)
    expect(synced).toBe(1)
  })

  it('does not overwrite a cart that was captured from another platform', async () => {
    cartFindUnique.mockResolvedValueOnce({ platform: 'woocommerce' })
    mockQueryRoutes({ urls: { data: urlData() } })

    await syncAbandonedCheckouts({
      ...store,
      abandonedCheckoutUrlAccess: 'AVAILABLE',
      abandonedCheckoutUrlCheckedAt: new Date(),
    })

    expect(cartFindUnique).toHaveBeenCalledWith({
      where: { storeId_cartId: { storeId: 's1', cartId: 'cart-token-abc' } },
      select: { platform: true },
    })
    expect(cartUpsert).not.toHaveBeenCalled()
  })

  it('ShopifyGraphQLError preserves extensions.code and graphql errors', () => {
    const err = new ShopifyGraphQLError("Field 'abandonedCheckoutUrl' is not accessible", {
      code: 'ACCESS_DENIED',
      extensions: { code: 'ACCESS_DENIED' },
      graphQLErrors: [{ message: "Field 'abandonedCheckoutUrl' is not accessible", extensions: { code: 'ACCESS_DENIED' } }],
    })
    expect(err).toBeInstanceOf(Error)
    expect(err.code).toBe('ACCESS_DENIED')
    expect(err.graphQLErrors).toHaveLength(1)
  })
})
