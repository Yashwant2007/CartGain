/**
 * @jest-environment node
 */
import { GET } from '@/app/api/analytics/conversion-intelligence/route'
import prisma from '@/lib/db'
import { getServerSession } from 'next-auth/next'
import { NextRequest } from 'next/server'

jest.mock('next-auth/next', () => ({ getServerSession: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authOptions: {} }))
jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    store: { findFirst: jest.fn() },
    bargainSession: { findMany: jest.fn() },
    bargainMessage: { findMany: jest.fn() },
    productEvent: { findMany: jest.fn() },
    recoveryJourney: { findMany: jest.fn() },
    recoveryReminder: { findMany: jest.fn() },
    customerIdentity: { findMany: jest.fn() },
    recoveredCart: { findMany: jest.fn() },
  },
}))

const prismaMock = prisma as unknown as {
  store: { findFirst: jest.Mock }
  bargainSession: { findMany: jest.Mock }
  bargainMessage: { findMany: jest.Mock }
  productEvent: { findMany: jest.Mock }
  recoveryJourney: { findMany: jest.Mock }
  recoveryReminder: { findMany: jest.Mock }
  customerIdentity: { findMany: jest.Mock }
  recoveredCart: { findMany: jest.Mock }
}
const authMock = getServerSession as jest.Mock

function request(query = 'storeId=store-1&days=30') {
  return new NextRequest(`https://cart-gain.com/api/analytics/conversion-intelligence?${query}`)
}

beforeEach(() => {
  jest.clearAllMocks()
  authMock.mockResolvedValue({ user: { id: 'user-1' } })
  prismaMock.store.findFirst.mockResolvedValue({ id: 'store-1' })
  prismaMock.bargainSession.findMany.mockImplementation(async (args: any) => {
    if (args?.select?.shopifyProductId) return [{ shopifyProductId: 'p1' }]
    return [
      {
        id: 's1', status: 'accepted', originalPrice: 100, finalPrice: 90, discountCode: 'C1',
        purchasedAt: new Date('2026-11-20T00:00:00Z'), purchaseValue: 90, purchaseRefundStatus: 'none',
        _count: { messages: 3 },
      },
      {
        id: 's2', status: 'active', originalPrice: 100, finalPrice: null, discountCode: null,
        purchasedAt: null, purchaseValue: null, purchaseRefundStatus: 'none',
        _count: { messages: 1 },
      },
    ]
  })
  prismaMock.bargainMessage.findMany.mockResolvedValue([{ sessionId: 's1' }])
  prismaMock.productEvent.findMany.mockResolvedValue([
    { properties: { sessionId: 's1', objectionCategory: 'PRICE_OBJECTION', recommendation: 'suggest_now', validationReason: 'OFFER_ACCEPTED', offerClarificationNeeded: false }, createdAt: new Date() },
  ])
  prismaMock.recoveryJourney.findMany.mockResolvedValue([])
  prismaMock.recoveryReminder.findMany.mockResolvedValue([
    { channel: 'email', status: 'sent', sentAt: new Date(), deliveredAt: null, failedAt: null, scheduledFor: new Date() },
  ])
  prismaMock.customerIdentity.findMany.mockResolvedValue([
    { consentEmail: true, consentWhatsApp: false, emailConsentAt: new Date(), whatsappConsentAt: null, consentAt: new Date(), createdAt: new Date() },
  ])
  prismaMock.recoveredCart.findMany.mockResolvedValue([
    { channel: 'email', recoveredValue: 90, netRevenue: 90, recoveredAt: new Date() },
  ])
})

describe('GET /api/analytics/conversion-intelligence', () => {
  it('rejects unauthenticated requests', async () => {
    authMock.mockResolvedValue(null)
    const res = await GET(request())
    expect(res.status).toBe(401)
  })

  it('enforces store scope', async () => {
    prismaMock.store.findFirst.mockResolvedValue(null)
    const res = await GET(request('storeId=other&days=30'))
    expect(res.status).toBe(404)
    expect(prismaMock.bargainSession.findMany).not.toHaveBeenCalled()
  })

  it('validates filters', async () => {
    const badDays = await GET(request('storeId=store-1&days=0'))
    expect(badDays.status).toBe(400)
    const badChannel = await GET(request('storeId=store-1&days=30&channel=sms'))
    expect(badChannel.status).toBe(400)
  })

  it('returns real computed metrics with observed/attributed labels and no fabricated payload fields', async () => {
    const res = await GET(request('storeId=store-1&days=30&channel=email&productId=p1'))
    expect(res.status).toBe(200)
    const body = await res.json()

    expect(body.filters).toEqual({ storeId: 'store-1', days: 30, productId: 'p1', channel: 'email' })
    expect(body.bargainFunnel.stages.find((s: any) => s.key === 'started')).toMatchObject({ count: 2, evidence: 'observed' })
    expect(body.bargainFunnel.stages.find((s: any) => s.key === 'purchased')).toMatchObject({ count: 1, evidence: 'observed' })
    expect(body.objectionsAndInterventions.available).toBe(true)
    expect(body.objectionsAndInterventions.objections[0]).toMatchObject({ key: 'PRICE_OBJECTION', count: 1 })
    expect(body.recoveryFunnel.stages.find((s: any) => s.key === 'recovered')).toMatchObject({ count: 1, evidence: 'attributed' })

    const serialized = JSON.stringify(body).toLowerCase()
    expect(serialized).not.toContain('minprice')
    expect(serialized).not.toContain('marginpercent')
    expect(serialized).not.toContain('internalprompt')
    expect(serialized).not.toContain('systemprompt')

    expect(prismaMock.store.findFirst).toHaveBeenCalledWith({ where: { id: 'store-1', userId: 'user-1' }, select: { id: true } })
    expect(prismaMock.recoveryReminder.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ storeId: 'store-1', channel: 'email' }),
    }))
  })

  it('reports insufficient evidence when signals are unavailable', async () => {
    prismaMock.productEvent.findMany.mockResolvedValue([])
    prismaMock.recoveryReminder.findMany.mockResolvedValue([])
    prismaMock.customerIdentity.findMany.mockResolvedValue([])
    prismaMock.recoveredCart.findMany.mockResolvedValue([])
    prismaMock.bargainSession.findMany.mockImplementation(async (args: any) => {
      if (args?.select?.shopifyProductId) return []
      return []
    })
    prismaMock.bargainMessage.findMany.mockResolvedValue([])

    const res = await GET(request())
    const body = await res.json()
    expect(body.objectionsAndInterventions.available).toBe(false)
    expect(body.objectionsAndInterventions.evidence).toBe('insufficient')
    expect(body.recoveryFunnel.stages.find((s: any) => s.key === 'delivered')).toMatchObject({ evidence: 'insufficient', count: null })
  })
})

