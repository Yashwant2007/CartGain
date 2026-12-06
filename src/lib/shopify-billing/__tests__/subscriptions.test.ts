import { mapShopifyStatus, shopifyBillingTestMode } from '../subscriptions'
import { createShopifySubscription, cancelShopifySubscription, getShopifySubscriptionById, getActiveShopifySubscription } from '../subscriptions'
import { shopifyGraphQL } from '../client'

jest.mock('../client', () => ({
  shopifyGraphQL: jest.fn(),
  assertNoUserErrors: jest.fn((errors: Array<{ message: string }> | undefined, context: string) => {
    if (errors?.length) throw new Error(`${context}: ${errors.map((error) => error.message).join('; ')}`)
  }),
  isShopifyAuthFailure: jest.fn(() => false),
  ShopifyReconnectRequiredError: class ShopifyReconnectRequiredError extends Error {},
}))

describe('mapShopifyStatus', () => {
  it('maps ACTIVE → active', () => {
    expect(mapShopifyStatus('ACTIVE')).toBe('active')
    expect(mapShopifyStatus('active')).toBe('active')
  })

  it('maps PENDING → pending', () => {
    expect(mapShopifyStatus('PENDING')).toBe('pending')
  })

  it('maps FROZEN → paused', () => {
    expect(mapShopifyStatus('FROZEN')).toBe('paused')
  })

  it('keeps CANCELLING active until Shopify confirms a terminal status', () => {
    expect(mapShopifyStatus('CANCELLING')).toBe('active')
    expect(mapShopifyStatus('CANCEL_REQUESTED')).toBe('active')
  })

  it('maps CANCELLED/DECLINED/EXPIRED → cancelled', () => {
    expect(mapShopifyStatus('CANCELLED')).toBe('cancelled')
    expect(mapShopifyStatus('DECLINED')).toBe('cancelled')
    expect(mapShopifyStatus('EXPIRED')).toBe('cancelled')
  })

  it('defaults unknown statuses to cancelled', () => {
    expect(mapShopifyStatus(null)).toBe('cancelled')
    expect(mapShopifyStatus(undefined)).toBe('cancelled')
    expect(mapShopifyStatus('UNKNOWN')).toBe('cancelled')
    expect(mapShopifyStatus('')).toBe('cancelled')
  })
})

describe('shopifyBillingTestMode', () => {
  const originalFlag = process.env.SHOPIFY_BILLING_TEST
  const originalVercelEnv = process.env.VERCEL_ENV

  afterEach(() => {
    if (originalFlag === undefined) delete process.env.SHOPIFY_BILLING_TEST
    else process.env.SHOPIFY_BILLING_TEST = originalFlag
    if (originalVercelEnv === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = originalVercelEnv
  })

  it('allows test charges off production when the flag is set', () => {
    process.env.SHOPIFY_BILLING_TEST = 'true'
    delete process.env.VERCEL_ENV
    expect(shopifyBillingTestMode()).toBe(true)
  })

  it('never enables test charges in production even if the flag leaks', () => {
    process.env.SHOPIFY_BILLING_TEST = 'true'
    process.env.VERCEL_ENV = 'production'
    expect(shopifyBillingTestMode()).toBe(false)
  })

  it('is off when the flag is absent', () => {
    delete process.env.SHOPIFY_BILLING_TEST
    delete process.env.VERCEL_ENV
    expect(shopifyBillingTestMode()).toBe(false)
  })
})

describe('createShopifySubscription', () => {
  beforeEach(() => jest.clearAllMocks())
  it('asks Shopify to apply its standard replacement rules in the creation mutation', async () => {
    ;(shopifyGraphQL as jest.Mock).mockResolvedValue({
      errors: [],
      data: {
        appSubscriptionCreate: {
          appSubscription: { id: 'gid://shopify/AppSubscription/new', status: 'PENDING' },
          confirmationUrl: 'https://example.myshopify.com/approve',
          userErrors: [],
        },
      },
    })

    const result = await createShopifySubscription({
      store: {
        id: 'store-1',
        domain: 'example.myshopify.com',
        apiKey: 'encrypted',
        shopifyRefreshToken: 'encrypted-refresh',
        shopifyTokenExpiresAt: new Date(Date.now() + 60_000),
      },
      planName: 'CartGain Growth (monthly)',
      amount: 1499,
      currency: 'INR',
      returnUrl: 'https://cart-gain.com/dashboard/subscription',
    })

    expect(result.confirmationUrl).toBe('https://example.myshopify.com/approve')
    expect(shopifyGraphQL).toHaveBeenCalledWith(
      expect.objectContaining({ domain: 'example.myshopify.com' }),
      expect.stringContaining('replacementBehavior: $replacementBehavior'),
      expect.objectContaining({ replacementBehavior: 'STANDARD' }),
    )
  })

  it('never asks Shopify for an ANNUAL interval — usage charges require a 30-day cycle', async () => {
    ;(shopifyGraphQL as jest.Mock).mockResolvedValue({
      errors: [],
      data: {
        appSubscriptionCreate: {
          appSubscription: { id: 'gid://shopify/AppSubscription/new', status: 'PENDING' },
          confirmationUrl: 'https://example.myshopify.com/approve',
          userErrors: [],
        },
      },
    })

    await createShopifySubscription({
      store: {
        id: 'store-1',
        domain: 'example.myshopify.com',
        apiKey: 'encrypted',
        shopifyRefreshToken: 'encrypted-refresh',
        shopifyTokenExpiresAt: new Date(Date.now() + 60_000),
      },
      planName: 'CartGain Growth (annual)',
      amount: 1499,
      discountAmount: 249.83,
      discountIntervals: 12,
      currency: 'INR',
      usageCap: 5000,
      returnUrl: 'https://cart-gain.com/dashboard/subscription',
    })

    const variables = (shopifyGraphQL as jest.Mock).mock.calls[0][2]
    const lineItems = variables.lineItems as any[]
    const recurring = lineItems[0].plan.appRecurringPricingDetails
    expect(recurring.interval).toBe('EVERY_30_DAYS')
    expect(recurring.discount).toEqual({
      value: { amount: '249.83' },
      durationLimitInIntervals: 12,
    })
    // The usage line item must stay present so revenue share keeps working.
    expect(lineItems).toHaveLength(2)
    expect(lineItems[1].plan.appUsagePricingDetails.cappedAmount).toEqual({
      amount: '5000.00',
      currencyCode: 'INR',
    })
  })
})

describe('getShopifySubscriptionById', () => {
  beforeEach(() => jest.clearAllMocks())

  const store = {
    id: 'store-1',
    domain: 'example.myshopify.com',
    apiKey: 'encrypted',
    shopifyRefreshToken: 'encrypted-refresh',
    shopifyTokenExpiresAt: new Date(Date.now() + 60_000),
  }

  it('never asks for a confirmationUrl on the AppSubscription node (removed in 2026-04)', async () => {
    ;(shopifyGraphQL as jest.Mock).mockResolvedValue({
      errors: [],
      data: {
        node: {
          id: 'gid://shopify/AppSubscription/1',
          name: 'CartGain Pro (monthly)',
          status: 'PENDING',
          currentPeriodEnd: null,
          lineItems: [
            {
              id: 'line-1',
              plan: { pricingDetails: { __typename: 'AppUsagePricing', terms: 'Revenue share' } },
            },
          ],
        },
      },
    })

    const result = await getShopifySubscriptionById(store, 'gid://shopify/AppSubscription/1')

    const query = (shopifyGraphQL as jest.Mock).mock.calls[0][1] as string
    expect(query).not.toContain('confirmationUrl')
    expect(result.missing).toBe(false)
    expect(result.error).toBeNull()
    expect(result.subscription?.rawStatus).toBe('PENDING')
    expect(result.subscription?.lineItemId).toBe('line-1')
  })

  it('reports the Shopify error instead of pretending the charge is gone', async () => {
    ;(shopifyGraphQL as jest.Mock).mockResolvedValue({
      errors: ["Field 'confirmationUrl' doesn't exist on type 'AppSubscription'"],
      data: null,
    })

    const result = await getShopifySubscriptionById(store, 'gid://shopify/AppSubscription/1')

    expect(result.missing).toBe(false)
    expect(result.subscription).toBeNull()
    expect(result.error).toContain("Field 'confirmationUrl'")
  })

  it('reports a missing charge only when Shopify confirms it does not exist', async () => {
    ;(shopifyGraphQL as jest.Mock).mockResolvedValue({ errors: [], data: { node: null } })

    const result = await getShopifySubscriptionById(store, 'gid://shopify/AppSubscription/1')

    expect(result.missing).toBe(true)
    expect(result.error).toBeNull()
  })
})

describe('getActiveShopifySubscription', () => {
  beforeEach(() => jest.clearAllMocks())

  const store = {
    id: 'store-1',
    domain: 'example.myshopify.com',
    apiKey: 'encrypted',
    shopifyRefreshToken: 'encrypted-refresh',
    shopifyTokenExpiresAt: new Date(Date.now() + 60_000),
  }

  it('never treats a charge that is still awaiting approval as the live subscription', async () => {
    ;(shopifyGraphQL as jest.Mock).mockResolvedValue({
      errors: [],
      data: {
        currentAppInstallation: {
          id: 'install-1',
          activeSubscriptions: [
            {
              id: 'gid://shopify/AppSubscription/pending',
              name: 'CartGain Pro (monthly)',
              status: 'PENDING',
              currentPeriodEnd: null,
              lineItems: [],
            },
          ],
        },
      },
    })

    const result = await getActiveShopifySubscription(store)

    expect(result).toBeNull()
  })

  it('still returns a subscription that is only being cancelled', async () => {
    ;(shopifyGraphQL as jest.Mock).mockResolvedValue({
      errors: [],
      data: {
        currentAppInstallation: {
          id: 'install-1',
          activeSubscriptions: [
            {
              id: 'gid://shopify/AppSubscription/cancelling',
              name: 'CartGain Pro (monthly)',
              status: 'CANCELLING',
              currentPeriodEnd: '2026-12-31T00:00:00Z',
              lineItems: [],
            },
          ],
        },
      },
    })

    const result = await getActiveShopifySubscription(store)

    expect(result?.id).toBe('gid://shopify/AppSubscription/cancelling')
    expect(result?.status).toBe('active')
  })
})

describe('cancelShopifySubscription', () => {
  const store = {
    id: 'store-1',
    domain: 'example.myshopify.com',
    apiKey: 'encrypted',
    shopifyRefreshToken: 'encrypted-refresh',
    shopifyTokenExpiresAt: new Date(Date.now() + 60_000),
  }

  beforeEach(() => jest.clearAllMocks())

  it('treats CANCELLING as a successful cancellation (Shopify accepted the request)', async () => {
    ;(shopifyGraphQL as jest.Mock).mockResolvedValue({
      errors: [],
      data: {
        appSubscriptionCancel: {
          appSubscription: { id: 'gid://shopify/AppSubscription/1', status: 'CANCELLING' },
          userErrors: [],
        },
      },
    })

    const result = await cancelShopifySubscription(store, 'gid://shopify/AppSubscription/1')
    expect(result).toBe(true)
  })

  it('treats CANCEL_REQUESTED as a successful cancellation', async () => {
    ;(shopifyGraphQL as jest.Mock).mockResolvedValue({
      errors: [],
      data: {
        appSubscriptionCancel: {
          appSubscription: { id: 'gid://shopify/AppSubscription/1', status: 'CANCEL_REQUESTED' },
          userErrors: [],
        },
      },
    })

    const result = await cancelShopifySubscription(store, 'gid://shopify/AppSubscription/1')
    expect(result).toBe(true)
  })

  it('treats CANCELLED as a successful cancellation', async () => {
    ;(shopifyGraphQL as jest.Mock).mockResolvedValue({
      errors: [],
      data: {
        appSubscriptionCancel: {
          appSubscription: { id: 'gid://shopify/AppSubscription/1', status: 'CANCELLED' },
          userErrors: [],
        },
      },
    })

    const result = await cancelShopifySubscription(store, 'gid://shopify/AppSubscription/1')
    expect(result).toBe(true)
  })

  it('returns false when Shopify does not confirm cancellation (still ACTIVE)', async () => {
    ;(shopifyGraphQL as jest.Mock).mockResolvedValue({
      errors: [],
      data: {
        appSubscriptionCancel: {
          appSubscription: { id: 'gid://shopify/AppSubscription/1', status: 'ACTIVE' },
          userErrors: [],
        },
      },
    })

    const result = await cancelShopifySubscription(store, 'gid://shopify/AppSubscription/1')
    expect(result).toBe(false)
  })

  it('returns true when Shopify reports the charge is already gone (userErrors)', async () => {
    ;(shopifyGraphQL as jest.Mock).mockResolvedValue({
      errors: [],
      data: {
        appSubscriptionCancel: {
          appSubscription: null,
          userErrors: [{ field: 'id', message: 'Subscription does not exist or is already cancelled' }],
        },
      },
    })

    const result = await cancelShopifySubscription(store, 'gid://shopify/AppSubscription/1')
    expect(result).toBe(true)
  })

  it('returns false on GraphQL errors', async () => {
    ;(shopifyGraphQL as jest.Mock).mockResolvedValue({
      errors: [{ message: 'Internal Server Error' }],
      data: null,
    })

    const result = await cancelShopifySubscription(store, 'gid://shopify/AppSubscription/1')
    expect(result).toBe(false)
  })
})
