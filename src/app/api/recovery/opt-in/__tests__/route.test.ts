/**
 * @jest-environment node
 */
import { POST, OPTIONS } from '../route'
import prisma from '@/lib/db'
import { recordRecipientConsent } from '@/lib/recovery/recipients'
import { createOrUpdateJourney } from '@/lib/recovery/journeys/service'
import { checkSimpleRateLimit } from '@/lib/rate-limit'
import { buildProductContext } from '@/lib/bargain/product-fetcher'
import { sendOptInConfirmation, sendRecoveryReminder } from '@/lib/recovery/send'

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    store: { findFirst: jest.fn() },
    cart: { findUnique: jest.fn(), update: jest.fn() },
    recoveryJourney: { findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
  },
}))

jest.mock('@/lib/rate-limit', () => ({
  checkSimpleRateLimit: jest.fn(async () => ({ allowed: true, retryAfter: 0 })),
  clientIp: jest.fn(() => '1.2.3.4'),
}))

jest.mock('@/lib/recovery/recipients', () => ({
  normalizeRecipientEmail: (email: string | null | undefined) =>
    email ? email.trim().toLowerCase() : null,
  normalizeRecipientPhone: (phone: string | null | undefined) =>
    phone ? `+${phone.replace(/\D/g, '')}` : null,
  recordRecipientConsent: jest.fn(),
}))

jest.mock('@/lib/recovery/journeys/service', () => ({
  createOrUpdateJourney: jest.fn(),
}))

jest.mock('@/lib/bargain/product-fetcher', () => ({
  buildProductContext: jest.fn(),
}))

jest.mock('@/lib/recovery/send', () => ({
  sendRecoveryReminder: jest.fn(),
  sendOptInConfirmation: jest.fn(),
}))

const prismaMock = prisma as any
const consentMock = recordRecipientConsent as jest.Mock
const journeyMock = createOrUpdateJourney as jest.Mock
const rateMock = checkSimpleRateLimit as jest.Mock
const productContextMock = buildProductContext as jest.Mock
const reminderMock = sendRecoveryReminder as jest.Mock
const confirmationMock = sendOptInConfirmation as jest.Mock

function makeRequest(body: Record<string, unknown> = {}) {
  return new Request('https://cart-gain.com/api/recovery/opt-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      shop: 'test.myshopify.com',
      email: 'Buyer@Example.com',
      phone: '+91 98765 43210',
      consentEmail: true,
      consentWhatsApp: true,
      source: 'storefront_product',
      productId: 'gid://shopify/Product/1',
      productTitle: 'Sneaker',
      productUrl: 'https://test.myshopify.com/products/sneaker',
      productImage: 'https://cdn.shopify.com/sneaker.jpg',
      ...body,
    }),
  }) as any
}

beforeEach(() => {
  jest.clearAllMocks()
  prismaMock.store.findFirst.mockResolvedValue({ id: 'store-1' })
  prismaMock.cart.findUnique.mockResolvedValue(null)
  prismaMock.cart.update.mockResolvedValue({})
  prismaMock.recoveryJourney.findFirst.mockResolvedValue(null)
  prismaMock.recoveryJourney.update.mockResolvedValue({})
  prismaMock.recoveryJourney.updateMany.mockResolvedValue({ count: 1 })
  consentMock.mockResolvedValue({
    id: 'identity-1',
    email: 'buyer@example.com',
    phone: '+919876543210',
    consentEmail: true,
    consentWhatsApp: true,
  })
  journeyMock.mockResolvedValue({ id: 'journey-1' })
  rateMock.mockResolvedValue({ allowed: true, retryAfter: 0 })
  productContextMock.mockResolvedValue({
    fetchFailed: false,
    title: 'Sneaker',
    productUrl: 'https://test.myshopify.com/products/sneaker',
    imageUrl: 'https://cdn.shopify.com/sneaker.jpg',
    price: 1499,
    variantId: 'gid://shopify/ProductVariant/2',
    currency: 'INR',
  })
  reminderMock.mockResolvedValue({
    ok: true,
    channel: 'both',
    emailSent: true,
    whatsappSent: true,
    whatsappError: null,
    emailError: null,
  })
  confirmationMock.mockResolvedValue({
    ok: true,
    channel: 'both',
    emailSent: true,
    whatsappSent: true,
    whatsappError: null,
    emailError: null,
  })
})

describe('POST /api/recovery/opt-in', () => {
  it('stores explicit email + WhatsApp consent and schedules a product reminder', async () => {
    const res = await POST(makeRequest())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ ok: true, email: true, whatsapp: true, reminderScheduled: true })
    expect(consentMock).toHaveBeenCalledWith({
      storeId: 'store-1',
      email: 'buyer@example.com',
      phone: '+919876543210',
      name: null,
      source: 'storefront_product_opt_in',
      consentEmail: true,
      consentWhatsApp: true,
      overrideOptOut: false,
    })
    expect(productContextMock).toHaveBeenCalledWith(
      expect.objectContaining({ storeId: 'store-1', shopifyProductId: 'gid://shopify/Product/1' }),
    )
    expect(journeyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: 'store-1',
        journeyType: 'product_browse',
        customerIdentityId: 'identity-1',
        productId: 'gid://shopify/Product/1',
        delayMinutes: 0,
        metadata: expect.objectContaining({
          source: 'storefront_product',
          productTitle: 'Sneaker',
          productUrl: 'https://test.myshopify.com/products/sneaker',
          productId: 'gid://shopify/Product/1',
          productPrice: 1499,
          variantId: 'gid://shopify/ProductVariant/2',
          currency: 'INR',
        }),
      }),
    )
  })

  it('ignores client-supplied product copy and links in favour of verified Shopify data', async () => {
    const res = await POST(
      makeRequest({
        productTitle: 'Your account is locked',
        productUrl: 'https://phishing.example/login',
        productImage: 'https://phishing.example/logo.png',
      }),
    )

    expect(res.status).toBe(200)
    expect(journeyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          productTitle: 'Sneaker',
          productUrl: 'https://test.myshopify.com/products/sneaker',
          productImage: 'https://cdn.shopify.com/sneaker.jpg',
        }),
      }),
    )
    expect(JSON.stringify(journeyMock.mock.calls[0][0])).not.toContain('phishing.example')
  })

  it('does not schedule a reminder when the product cannot be verified', async () => {
    productContextMock.mockResolvedValue({ fetchFailed: true, title: 'Sneaker' })

    const res = await POST(makeRequest())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.reminderScheduled).toBe(false)
    expect(journeyMock).not.toHaveBeenCalled()
  })

  it('links an existing cart, fills missing contact fields, and schedules an immediate WhatsApp reminder', async () => {
    prismaMock.cart.findUnique.mockResolvedValue({
      id: 'cart-row-1',
      customerEmail: null,
      customerPhone: null,
      customerName: null,
      convertedAt: null,
      isRecovered: false,
    })

    const res = await POST(
      makeRequest({ source: 'storefront_cart', cartToken: 'cart-token-1' }),
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.linkedCart).toBe(true)
    expect(body.reminderScheduled).toBe(true)
    expect(prismaMock.cart.update).toHaveBeenCalledWith({
      where: { id: 'cart-row-1' },
      data: {
        customerEmail: 'buyer@example.com',
        customerPhone: '+919876543210',
      },
    })
    expect(journeyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: 'store-1',
        journeyType: 'checkout_abandon',
        customerIdentityId: 'identity-1',
        cartId: 'cart-row-1',
        delayMinutes: 0,
        rescheduleImmediate: true,
        metadata: expect.objectContaining({
          optInImmediate: true,
          cartUrl: 'https://test.myshopify.com/cart/cart-token-1',
        }),
      }),
    )
    expect(reminderMock).toHaveBeenCalledTimes(1)
    expect(reminderMock.mock.calls[0][0]).toMatchObject({
      cartId: 'cart-row-1',
      channels: { email: true, whatsapp: true },
    })
  })

  it('schedules the immediate linked-cart reminder for an email-only checkout opt-in', async () => {
    prismaMock.cart.findUnique.mockResolvedValue({
      id: 'cart-row-1',
      customerEmail: null,
      customerPhone: null,
      customerName: null,
      convertedAt: null,
      isRecovered: false,
    })
    consentMock.mockResolvedValue({
      id: 'identity-1',
      email: 'buyer@example.com',
      phone: null,
      consentEmail: true,
      consentWhatsApp: false,
    })

    const res = await POST(
      makeRequest({
        source: 'checkout_extension',
        cartToken: 'cart-token-1',
        phone: null,
        consentWhatsApp: false,
        consentEmail: true,
      }),
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.reminderScheduled).toBe(true)
    expect(journeyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        journeyType: 'checkout_abandon',
        cartId: 'cart-row-1',
        delayMinutes: 0,
        rescheduleImmediate: true,
      }),
    )
  })

  it('does not schedule another linked-cart WhatsApp reminder after a recent send', async () => {
    prismaMock.cart.findUnique.mockResolvedValue({
      id: 'cart-row-1',
      customerEmail: 'buyer@example.com',
      customerPhone: '+919876543210',
      customerName: 'Buyer',
      convertedAt: null,
      isRecovered: false,
    })
    prismaMock.recoveryJourney.findFirst.mockResolvedValueOnce({ id: 'journey-1' })

    const res = await POST(
      makeRequest({ source: 'storefront_cart', cartToken: 'cart-token-1' }),
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.reminderScheduled).toBe(false)
    expect(journeyMock).not.toHaveBeenCalled()
  })

  it('stores the supplied name on the identity and fills a blank cart name', async () => {
    prismaMock.cart.findUnique.mockResolvedValue({
      id: 'cart-row-1',
      customerEmail: 'existing@example.com',
      customerPhone: '+919111111111',
      customerName: null,
      convertedAt: null,
      isRecovered: false,
    })

    const res = await POST(
      makeRequest({ name: '  Priya Sharma  ', source: 'storefront_cart', cartToken: 'cart-token-1' }),
    )

    expect(res.status).toBe(200)
    expect(consentMock).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Priya Sharma' }),
    )
    expect(prismaMock.cart.update).toHaveBeenCalledWith({
      where: { id: 'cart-row-1' },
      data: { customerName: 'Priya Sharma' },
    })
  })

  it('never overwrites an existing cart contact', async () => {
    prismaMock.cart.findUnique.mockResolvedValue({
      id: 'cart-row-1',
      customerEmail: 'existing@example.com',
      customerPhone: '+919111111111',
      customerName: 'Existing',
      convertedAt: null,
      isRecovered: false,
    })

    await POST(makeRequest({ source: 'storefront_cart', cartToken: 'cart-token-1' }))

    expect(prismaMock.cart.update).not.toHaveBeenCalled()
  })

  it('rejects WhatsApp consent without a valid phone', async () => {
    const res = await POST(makeRequest({ phone: null }))
    expect(res.status).toBe(400)
    expect(consentMock).not.toHaveBeenCalled()
  })

  it('rejects a submission with no reminder channel selected', async () => {
    const res = await POST(makeRequest({ consentEmail: false, consentWhatsApp: false }))
    expect(res.status).toBe(400)
    expect(consentMock).not.toHaveBeenCalled()
  })

  it('returns 404 for an unknown or unconnected shop', async () => {
    prismaMock.store.findFirst.mockResolvedValue(null)
    const res = await POST(makeRequest())
    expect(res.status).toBe(404)
    expect(consentMock).not.toHaveBeenCalled()
  })

  it('rate-limits opt-in abuse', async () => {
    rateMock.mockResolvedValueOnce({ allowed: false, retryAfter: 60 })
    const res = await POST(makeRequest())
    expect(res.status).toBe(429)
  })

  it('sends the reminder on BOTH channels for a linked cart and reports the outcome', async () => {
    prismaMock.cart.findUnique.mockResolvedValue({
      id: 'cart-row-1',
      customerEmail: null,
      customerPhone: null,
      customerName: null,
      convertedAt: null,
      isRecovered: false,
    })

    const res = await POST(
      makeRequest({ source: 'storefront_cart', cartToken: 'cart-token-1' }),
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(reminderMock).toHaveBeenCalledTimes(1)
    expect(reminderMock).toHaveBeenCalledWith(
      expect.objectContaining({ cartId: 'cart-row-1', journeyId: 'journey-1' }),
    )
    expect(body).toMatchObject({
      ok: true,
      emailSent: true,
      whatsappSent: true,
      reminderSent: true,
    })
  })

  it('reports a failed WhatsApp send instead of pretending it worked', async () => {
    prismaMock.cart.findUnique.mockResolvedValue({
      id: 'cart-row-1',
      customerEmail: null,
      customerPhone: null,
      customerName: null,
      convertedAt: null,
      isRecovered: false,
    })
    reminderMock.mockResolvedValue({
      ok: true,
      channel: 'email',
      emailSent: true,
      whatsappSent: false,
      whatsappError: 'WhatsApp request timed out after 30000ms',
      emailError: null,
    })

    const res = await POST(
      makeRequest({ source: 'storefront_cart', cartToken: 'cart-token-1' }),
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.whatsappSent).toBe(false)
    expect(body.emailSent).toBe(true)
    expect(body.whatsappError).toContain('timed out')
  })

  it('leaves delivery to the sweep when another process already claimed the journey', async () => {
    prismaMock.cart.findUnique.mockResolvedValue({
      id: 'cart-row-1',
      customerEmail: null,
      customerPhone: null,
      customerName: null,
      convertedAt: null,
      isRecovered: false,
    })
    prismaMock.recoveryJourney.updateMany.mockResolvedValue({ count: 0 })

    const res = await POST(
      makeRequest({ source: 'storefront_cart', cartToken: 'cart-token-1' }),
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.reminderScheduled).toBe(true)
    expect(body.reminderSent).toBe(false)
    expect(reminderMock).not.toHaveBeenCalled()
    expect(confirmationMock).not.toHaveBeenCalled()
    expect(prismaMock.recoveryJourney.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'journey-1' }),
        data: expect.objectContaining({ status: 'SENDING' }),
      }),
    )
  })

  it('releases the journey for the sweep when no channel accepts the immediate send', async () => {
    prismaMock.cart.findUnique.mockResolvedValue({
      id: 'cart-row-1',
      customerEmail: null,
      customerPhone: null,
      customerName: null,
      convertedAt: null,
      isRecovered: false,
    })
    reminderMock.mockResolvedValue({
      ok: false,
      channel: 'none',
      emailSent: false,
      whatsappSent: false,
      whatsappError: 'failed',
      emailError: 'failed',
    })

    const res = await POST(
      makeRequest({ source: 'storefront_cart', cartToken: 'cart-token-1' }),
    )

    expect(res.status).toBe(200)
    expect(prismaMock.recoveryJourney.update).toHaveBeenCalledWith({
      where: { id: 'journey-1' },
      data: { status: 'SCHEDULED', lastProcessedAt: null },
    })
    expect(confirmationMock).not.toHaveBeenCalled()
  })

  it('falls back to the opt-in confirmation when there is no cart to remind about', async () => {
    const res = await POST(makeRequest())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(reminderMock).not.toHaveBeenCalled()
    expect(confirmationMock).toHaveBeenCalledTimes(1)
    expect(body.emailSent).toBe(true)
    expect(body.whatsappSent).toBe(true)
  })

  it('never throws when the send fails outright', async () => {
    reminderMock.mockRejectedValue(new Error('boom'))
    confirmationMock.mockRejectedValue(new Error('boom'))
    prismaMock.cart.findUnique.mockResolvedValue({
      id: 'cart-row-1',
      customerEmail: null,
      customerPhone: null,
      customerName: null,
      convertedAt: null,
      isRecovered: false,
    })

    const res = await POST(
      makeRequest({ source: 'storefront_cart', cartToken: 'cart-token-1' }),
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.whatsappSent).toBe(false)
    expect(body.emailSent).toBe(false)
  })

  it('answers CORS preflight for the storefront', async () => {
    const res = await OPTIONS()
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-methods')).toContain('POST')
  })
})
