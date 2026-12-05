/**
 * @jest-environment node
 */
import { POST, OPTIONS } from '../route'
import prisma from '@/lib/db'
import { getServerSession } from 'next-auth/next'
import { sendRecoveryReminder } from '@/lib/recovery/send'
import { createOrUpdateJourney, canSendToIdentity } from '@/lib/recovery/journeys/service'
import { checkSimpleRateLimit } from '@/lib/rate-limit'

jest.mock('next-auth/next', () => ({
  getServerSession: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authOptions: {},
}))

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    store: { findFirst: jest.fn() },
    cart: { findFirst: jest.fn() },
    customerIdentity: { findFirst: jest.fn(), findMany: jest.fn() },
    recoveryJourney: { findFirst: jest.fn() },
    campaign: { findFirst: jest.fn() },
  },
}))

jest.mock('@/lib/rate-limit', () => ({
  checkSimpleRateLimit: jest.fn(async () => ({ allowed: true, retryAfter: 0 })),
  clientIp: jest.fn(() => '1.2.3.4'),
}))

jest.mock('@/lib/recovery/send', () => ({
  sendRecoveryReminder: jest.fn(),
}))

jest.mock('@/lib/recovery/journeys/service', () => ({
  createOrUpdateJourney: jest.fn(),
  canSendToIdentity: jest.fn(),
}))

jest.mock('@/lib/recovery/recipients', () => ({
  normalizeRecipientEmail: (email: string | null | undefined) =>
    email ? email.trim().toLowerCase() : null,
  normalizeRecipientPhone: (phone: string | null | undefined) =>
    phone ? `+${phone.replace(/\D/g, '')}` : null,
}))

const prismaMock = prisma as any
const sessionMock = getServerSession as jest.Mock
const rateMock = checkSimpleRateLimit as jest.Mock
const reminderMock = sendRecoveryReminder as jest.Mock
const journeyMock = createOrUpdateJourney as jest.Mock
const gateMock = canSendToIdentity as jest.Mock

function makeRequest(body: Record<string, unknown> = {}) {
  return new Request('https://cart-gain.com/api/recovery/send-now', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cartId: 'cart-token-1', ...body }),
  }) as any
}

beforeEach(() => {
  jest.clearAllMocks()
  sessionMock.mockResolvedValue({ user: { id: 'user-1' } })
  rateMock.mockResolvedValue({ allowed: true, retryAfter: 0 })
  prismaMock.store.findFirst.mockResolvedValue({
    id: 'store-1',
    userId: 'user-1',
    name: 'Acme',
    domain: 'test.myshopify.com',
    currency: 'INR',
    platform: 'shopify',
    isActive: true,
  })
  prismaMock.cart.findFirst.mockResolvedValue({
    id: 'cart-row-1',
    storeId: 'store-1',
    cartId: 'cart-token-1',
    customerEmail: 'buyer@example.com',
    customerPhone: '+919876543210',
    customerName: 'Buyer',
    totalValue: 1499,
    currency: 'INR',
    items: [{ name: 'Sneaker', price: 1499, quantity: 1 }],
  })
  prismaMock.recoveryJourney.findFirst.mockResolvedValue({ customerIdentityId: 'identity-1' })
  prismaMock.customerIdentity.findFirst.mockResolvedValue({
    id: 'identity-1',
    storeId: 'store-1',
    email: 'buyer@example.com',
    phone: '+919876543210',
    consentEmail: true,
    consentWhatsApp: true,
  })
  prismaMock.customerIdentity.findMany.mockResolvedValue([])
  prismaMock.campaign.findFirst.mockResolvedValue(null)
  journeyMock.mockResolvedValue({ id: 'journey-1' })
  gateMock.mockResolvedValue({ ok: true })
  reminderMock.mockResolvedValue({ ok: true, channel: 'both', messageId: 'm-1' })
})

describe('POST /api/recovery/send-now', () => {
  it('sends the reminder to the store own consented shopper', async () => {
    const res = await POST(makeRequest())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toMatchObject({ ok: true, channel: 'both' })
    expect(reminderMock).toHaveBeenCalledTimes(1)
    expect(reminderMock.mock.calls[0][0]).toMatchObject({
      cartId: 'cart-row-1',
      identity: expect.objectContaining({ id: 'identity-1' }),
    })
  })

  it('requires a signed-in merchant', async () => {
    sessionMock.mockResolvedValue(null)
    const res = await POST(makeRequest())
    expect(res.status).toBe(401)
    expect(reminderMock).not.toHaveBeenCalled()
  })

  it('never messages a contact supplied by the caller', async () => {
    await POST(makeRequest({ identity: { email: 'attacker@example.com', phone: '+919999999999', consentWhatsApp: true } }))
    const call = reminderMock.mock.calls[0][0]
    expect(call.identity).toMatchObject({ id: 'identity-1' })
    expect(call.identity.email).not.toBe('attacker@example.com')
  })

  it('scopes the cart lookup to the merchant own store', async () => {
    await POST(makeRequest())
    expect(prismaMock.cart.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ storeId: 'store-1' }),
      }),
    )
  })

  it('returns 404 when the cart does not belong to the merchant', async () => {
    prismaMock.cart.findFirst.mockResolvedValue(null)
    const res = await POST(makeRequest())
    expect(res.status).toBe(404)
    expect(reminderMock).not.toHaveBeenCalled()
  })

  it('returns 409 when the shopper has not consented', async () => {
    prismaMock.customerIdentity.findFirst.mockResolvedValue(null)
    prismaMock.customerIdentity.findMany.mockResolvedValue([])
    const res = await POST(makeRequest())
    const body = await res.json()
    expect(res.status).toBe(409)
    expect(body.message).toMatch(/consent/i)
    expect(reminderMock).not.toHaveBeenCalled()
  })

  it('returns 409 when the resolved identity has no channel consent', async () => {
    gateMock.mockResolvedValue({ ok: false, reason: 'opted_out' })
    const res = await POST(makeRequest())
    expect(res.status).toBe(409)
    expect(reminderMock).not.toHaveBeenCalled()
  })

  it('only attaches a discount code that belongs to the merchant', async () => {
    prismaMock.campaign.findFirst.mockResolvedValue(null)
    await POST(makeRequest({ discountCode: 'SOMEBODY-ELSES-CODE' }))
    expect(prismaMock.campaign.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ storeId: 'store-1', discountCode: 'SOMEBODY-ELSES-CODE' }) }),
    )
    expect(reminderMock.mock.calls[0][0].meta.discountCode).toBeNull()
  })

  it('attaches the merchant own campaign discount code', async () => {
    prismaMock.campaign.findFirst.mockResolvedValue({ id: 'campaign-1' })
    await POST(makeRequest({ discountCode: 'SAVE10' }))
    expect(reminderMock.mock.calls[0][0].meta.discountCode).toBe('SAVE10')
  })

  it('rate-limits the manual send action', async () => {
    rateMock.mockResolvedValueOnce({ allowed: false, retryAfter: 60 })
    const res = await POST(makeRequest())
    expect(res.status).toBe(429)
    expect(reminderMock).not.toHaveBeenCalled()
  })

  it('answers CORS preflight', async () => {
    const res = await OPTIONS()
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-methods')).toContain('POST')
  })
})
