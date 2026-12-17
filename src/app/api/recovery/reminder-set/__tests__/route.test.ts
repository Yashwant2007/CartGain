/**
 * @jest-environment node
 */
import { POST, OPTIONS } from '../route'
import prisma from '@/lib/db'
import { recordRecipientConsent } from '@/lib/recovery/recipients'
import { createOrUpdateJourney } from '@/lib/recovery/journeys/service'
import { checkSimpleRateLimit } from '@/lib/rate-limit'
import { sendRecoveryReminder, sendOptInConfirmation } from '@/lib/recovery/send'

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    store: { findFirst: jest.fn(), findUnique: jest.fn() },
    cart: { findFirst: jest.fn(), update: jest.fn() },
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

jest.mock('@/lib/recovery/send', () => ({
  sendRecoveryReminder: jest.fn(),
  sendOptInConfirmation: jest.fn(),
}))

const prismaMock = prisma as any
const consentMock = recordRecipientConsent as jest.Mock
const journeyMock = createOrUpdateJourney as jest.Mock
const rateMock = checkSimpleRateLimit as jest.Mock
const reminderMock = sendRecoveryReminder as jest.Mock
const confirmationMock = sendOptInConfirmation as jest.Mock

function makeRequest(body: Record<string, unknown> = {}) {
  return new Request('https://cart-gain.com/api/recovery/reminder-set', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      shop: 'test.myshopify.com',
      email: 'Buyer@Example.com',
      phone: '+91 98765 43210',
      consentEmail: true,
      consentWhatsApp: true,
      ...body,
    }),
  }) as any
}

beforeEach(() => {
  jest.clearAllMocks()
  prismaMock.store.findFirst.mockResolvedValue({ id: 'store-1' })
  prismaMock.store.findUnique.mockResolvedValue({
    id: 'store-1',
    name: 'Acme',
    domain: 'test.myshopify.com',
    currency: 'INR',
    platform: 'shopify',
    isActive: true,
  })
  prismaMock.cart.findFirst.mockResolvedValue(null)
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
  reminderMock.mockResolvedValue({ ok: true, channel: 'both', messageId: 'm-1' })
  confirmationMock.mockResolvedValue({ ok: true, channel: 'email', messageId: 'm-2' })
})

describe('POST /api/recovery/reminder-set', () => {
  it('records consent, links the cart and sends the reminder immediately', async () => {
    prismaMock.cart.findFirst.mockResolvedValue({
      id: 'cart-row-1',
      storeId: 'store-1',
      cartId: 'cart-token-1',
      customerEmail: null,
      customerPhone: null,
      customerName: null,
      totalValue: 1499,
      currency: 'INR',
      items: [{ name: 'Sneaker', price: 1499, quantity: 1 }],
    })

    const res = await POST(makeRequest({ cartToken: 'cart-token-1', name: 'Priya' }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ ok: true, email: true, whatsapp: true, linkedCart: true, reminderSent: true })
    expect(consentMock).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: 'store-1',
        email: 'buyer@example.com',
        phone: '+919876543210',
        consentEmail: true,
        consentWhatsApp: true,
        overrideOptOut: false,
      }),
    )
    expect(journeyMock).toHaveBeenCalledWith(
      expect.objectContaining({ storeId: 'store-1', cartId: 'cart-row-1', journeyType: 'checkout_abandon' }),
    )
    expect(reminderMock).toHaveBeenCalledTimes(1)
    expect(reminderMock.mock.calls[0][0]).toMatchObject({
      cartId: 'cart-row-1',
      journeyId: 'journey-1',
      channels: { email: true, whatsapp: true },
      meta: { source: 'storefront_reminder_set' },
    })
    expect(prismaMock.recoveryJourney.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'journey-1',
        status: { in: ['OBSERVED', 'IDENTIFIED', 'ELIGIBILITY_CHECKED', 'SCHEDULED'] },
      },
      data: { status: 'SENDING', lastProcessedAt: expect.any(Date) },
    })
    expect(prismaMock.recoveryJourney.update).toHaveBeenCalledWith({
      where: { id: 'journey-1' },
      data: { status: 'SENT', reasonCode: null, lastProcessedAt: expect.any(Date) },
    })
  })

  it('does not send or create a second journey when a recent reminder exists', async () => {
    prismaMock.cart.findFirst.mockResolvedValue({
      id: 'cart-row-1',
      storeId: 'store-1',
      cartId: 'cart-token-1',
      customerEmail: null,
      customerPhone: null,
      customerName: null,
      totalValue: 1499,
      currency: 'INR',
      items: [{ name: 'Sneaker', price: 1499, quantity: 1 }],
    })
    prismaMock.recoveryJourney.findFirst.mockResolvedValue({ id: 'recent-journey' })

    const res = await POST(makeRequest({ cartToken: 'cart-token-1', name: 'Priya' }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ linkedCart: true, reminderSent: false, alreadyRemindedRecently: true })
    expect(journeyMock).not.toHaveBeenCalled()
    expect(reminderMock).not.toHaveBeenCalled()
    expect(prismaMock.recoveryJourney.updateMany).not.toHaveBeenCalled()
  })

  it('leaves delivery to the sweep when another process already claimed the journey', async () => {
    prismaMock.cart.findFirst.mockResolvedValue({
      id: 'cart-row-1',
      storeId: 'store-1',
      cartId: 'cart-token-1',
      customerEmail: null,
      customerPhone: null,
      customerName: null,
      totalValue: 1499,
      currency: 'INR',
      items: [{ name: 'Sneaker', price: 1499, quantity: 1 }],
    })
    prismaMock.recoveryJourney.updateMany.mockResolvedValue({ count: 0 })

    const res = await POST(makeRequest({ cartToken: 'cart-token-1', name: 'Priya' }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ linkedCart: true, reminderSent: false, journeyId: 'journey-1' })
    expect(reminderMock).not.toHaveBeenCalled()
    expect(prismaMock.recoveryJourney.update).not.toHaveBeenCalled()
  })

  it('scopes the cart lookup to the merchant store', async () => {
    await POST(makeRequest({ cartToken: 'cart-token-1' }))
    expect(prismaMock.cart.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ storeId: 'store-1', cartId: 'cart-token-1' }) }),
    )
  })

  it('never messages a contact whose consent did not apply', async () => {
    // The stored identity belongs to somebody else: the submitted email does not
    // match, so no consent was granted for this request.
    consentMock.mockResolvedValue({
      id: 'identity-other',
      email: 'someone-else@example.com',
      phone: '+919999999999',
      consentEmail: false,
      consentWhatsApp: false,
    })

    const res = await POST(makeRequest())
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.message).toMatch(/do not match/i)
    expect(reminderMock).not.toHaveBeenCalled()
    expect(confirmationMock).not.toHaveBeenCalled()
  })

  it('sends the opt-in confirmation when there is no cart to remind about', async () => {
    const res = await POST(makeRequest())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.linkedCart).toBe(false)
    expect(confirmationMock).toHaveBeenCalledTimes(1)
    expect(confirmationMock.mock.calls[0][0].store).toMatchObject({ id: 'store-1', name: 'Acme' })
    expect(reminderMock).not.toHaveBeenCalled()
  })

  it('rejects a request without a shop', async () => {
    const res = await POST(makeRequest({ shop: undefined }))
    expect(res.status).toBe(400)
    expect(consentMock).not.toHaveBeenCalled()
  })

  it('returns 404 for an unknown or unconnected shop', async () => {
    prismaMock.store.findFirst.mockResolvedValue(null)
    const res = await POST(makeRequest())
    expect(res.status).toBe(404)
    expect(consentMock).not.toHaveBeenCalled()
  })

  it('rejects a submission with no reminder channel selected', async () => {
    const res = await POST(makeRequest({ consentEmail: false, consentWhatsApp: false }))
    expect(res.status).toBe(400)
    expect(consentMock).not.toHaveBeenCalled()
  })

  it('rejects WhatsApp consent without a valid phone', async () => {
    const res = await POST(makeRequest({ phone: undefined }))
    expect(res.status).toBe(400)
    expect(consentMock).not.toHaveBeenCalled()
  })

  it('rate-limits per IP and per contact', async () => {
    rateMock.mockResolvedValueOnce({ allowed: false, retryAfter: 60 })
    const res = await POST(makeRequest())
    expect(res.status).toBe(429)

    rateMock.mockReset()
    rateMock.mockResolvedValueOnce({ allowed: true, retryAfter: 0 })
    rateMock.mockResolvedValueOnce({ allowed: false, retryAfter: 60 })
    const second = await POST(makeRequest())
    expect(second.status).toBe(429)
  })

  it('answers CORS preflight for the storefront', async () => {
    const res = await OPTIONS()
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-methods')).toContain('POST')
  })
})
