import { NextResponse } from 'next/server'

// The health route reads its config through module-scope helpers that touch
// prisma, redis and the AI client. None of them matter here: this file only
// asserts env reporting, so every dependency is mocked out and the route is
// imported with those mocks in place.
jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: { $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]) },
}))
jest.mock('@/lib/queue', () => ({
  getQueue: jest.fn().mockResolvedValue({ redis: { ping: jest.fn().mockResolvedValue('PONG') } }),
}))
jest.mock('@/lib/ai-client', () => ({
  getAiHealth: jest.fn().mockReturnValue({
    status: 'ok',
    activeTier: 'primary',
    primary: { configured: true, tripped: false },
    fallback: { configured: true, tripped: false, model: '', baseUrl: '' },
    forceFallback: false,
  }),
}))

const ALL_REQUIRED = [
  'DATABASE_URL',
  'NEXTAUTH_URL',
  'NEXTAUTH_SECRET',
  'RESEND_API_KEY',
  'OPENAI_API_KEY',
  'ENCRYPTION_KEY',
  'SHOPIFY_API_KEY',
  'SHOPIFY_API_SECRET',
]

const snapshot = () => ({ ...process.env })

describe('GET /api/health — env reporting', () => {
  let warnSpy: jest.SpyInstance

  beforeEach(() => {
    jest.resetModules()
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
    process.env = { ...snapshot() }
    for (const key of ALL_REQUIRED) process.env[key] = `value-${key}`
    // A complete USD price set is the healthy baseline; the test that cares
    // about an incomplete one deletes it explicitly.
    process.env.SHOPIFY_BILLING_USD_GROWTH_MONTHLY = '14.99'
    process.env.SHOPIFY_BILLING_USD_GROWTH_YEARLY = '149.90'
    process.env.SHOPIFY_BILLING_USD_PRO_MONTHLY = '39.99'
    process.env.SHOPIFY_BILLING_USD_PRO_YEARLY = '399.90'
    process.env.SHOPIFY_BILLING_USD_GROWTH_USAGE_CAP = '60'
    process.env.SHOPIFY_BILLING_USD_PRO_USAGE_CAP = '120'
    process.env.SHOPIFY_BILLING_USD_GROWTH_OVERAGE_MESSAGE = '0.02'
    process.env.SHOPIFY_BILLING_USD_GROWTH_OVERAGE_DEAL = '0.3'
    process.env.SHOPIFY_BILLING_USD_GROWTH_OVERAGE_CART = '0.04'
    process.env.SHOPIFY_BILLING_USD_PRO_OVERAGE_MESSAGE = '0.02'
    process.env.SHOPIFY_BILLING_USD_PRO_OVERAGE_DEAL = '0.18'
    process.env.SHOPIFY_BILLING_USD_PRO_OVERAGE_CART = '0.04'
  })

  afterEach(() => {
    process.env = snapshot()
    warnSpy.mockRestore()
  })

  const load = async () => {
    const { GET } = await import('@/app/api/health/route')
    const res = await GET()
    const json = await (res as NextResponse).json()

    return json
  }

  it('treats the Shopify credentials as required', async () => {
    delete process.env.SHOPIFY_API_SECRET
    delete process.env.SHOPIFY_API_KEY

    const body = await load()
    expect(body.checks.env.status).toBe('degraded')
    expect(body.checks.env.missing).toHaveLength(1)
  })

  it('reports a missing Shopify secret even when the Shopify key is present', async () => {
    delete process.env.SHOPIFY_API_SECRET

    const body = await load()
    expect(body.checks.env.status).toBe('degraded')
    expect(body.checks.env.missing).toHaveLength(1)
  })

  it('does not degrade when a padded Shopify secret is the only difference', async () => {
    process.env.SHOPIFY_API_SECRET = 'padded-secret\n'

    const body = await load()
    expect(body.checks.env.status).toBe('ok')
    expect(body.checks.env.missing).toHaveLength(0)
    expect(body.checks.env.unpadded).toBe(true)
  })

  it('flags padding on any required var, not only the Shopify ones', async () => {
    process.env.OPENAI_API_KEY = '  padded  '

    const body = await load()
    expect(body.checks.env.unpadded).toBe(true)
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('OPENAI_API_KEY'))
  })

  it('reports no padding when every value is clean', async () => {
    const body = await load()
    expect(body.checks.env.unpadded).toBe(false)
    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('never leaks variable names or the padding list in the public response', async () => {
    delete process.env.ENCRYPTION_KEY
    process.env.SHOPIFY_API_SECRET = 'padded\n'

    const body = await load()
    const serialized = JSON.stringify(body)
    for (const key of ALL_REQUIRED) {
      expect(serialized).not.toContain(key)
    }
    expect(body.checks.env.missing).toEqual(['N'])
    expect(body.checks.env.unpadded).toBe(true)
  })

  it('reports feature flags without exposing merchant payment credentials', async () => {
    process.env.CUSTOMER_RAZORPAY_PAYMENT_LINK = 'true'
    process.env.BARGAIN_QUOTE = 'true'
    process.env.RAZORPAY_CUSTOMER_KEY_SECRET = 'super-secret'

    const body = await load()
    expect(body.featureFlags.CUSTOMER_RAZORPAY_PAYMENT_LINK).toBe(true)
    expect(body.featureFlags.BARGAIN_QUOTE).toBe(true)
    expect(JSON.stringify(body)).not.toContain('RAZORPAY_CUSTOMER_KEY_SECRET')
    expect(JSON.stringify(body)).not.toContain('super-secret')
  })

  it('reports an incomplete USD price set without ever degrading the app', async () => {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('SHOPIFY_BILLING_USD_')) delete process.env[key]
    }

    const body = await load()
    expect(body.checks.billing.usdConfigured).toBe(false)
    expect(body.checks.billing.status).toBe('degraded')
    // INR merchants are unaffected, so the app must not go down over it.
    expect(body.status).not.toBe('error')
  })

  it('reports a complete USD price set as ready', async () => {
    process.env.SHOPIFY_BILLING_USD_GROWTH_MONTHLY = '14.99'
    process.env.SHOPIFY_BILLING_USD_GROWTH_YEARLY = '149.90'
    process.env.SHOPIFY_BILLING_USD_PRO_MONTHLY = '39.99'
    process.env.SHOPIFY_BILLING_USD_PRO_YEARLY = '399.90'
    process.env.SHOPIFY_BILLING_USD_GROWTH_USAGE_CAP = '60'
    process.env.SHOPIFY_BILLING_USD_PRO_USAGE_CAP = '120'
    process.env.SHOPIFY_BILLING_USD_GROWTH_OVERAGE_MESSAGE = '0.02'
    process.env.SHOPIFY_BILLING_USD_GROWTH_OVERAGE_DEAL = '0.3'
    process.env.SHOPIFY_BILLING_USD_GROWTH_OVERAGE_CART = '0.04'
    process.env.SHOPIFY_BILLING_USD_PRO_OVERAGE_MESSAGE = '0.02'
    process.env.SHOPIFY_BILLING_USD_PRO_OVERAGE_DEAL = '0.18'
    process.env.SHOPIFY_BILLING_USD_PRO_OVERAGE_CART = '0.04'

    const body = await load()
    expect(body.checks.billing.usdConfigured).toBe(true)
    expect(body.checks.billing.status).toBe('ok')
    // The prices themselves must never be exposed by a public endpoint.
    expect(JSON.stringify(body)).not.toContain('14.99')
    expect(JSON.stringify(body)).not.toContain('SHOPIFY_BILLING')
  })
})