/**
 * @jest-environment node
 */
import { POST } from '../route'
import { NextRequest } from 'next/server'
import prisma from '@/lib/db'
import { requireJobAuth } from '@/lib/job-auth'
import { redisSetNXOrNull } from '@/lib/redis'
import { resolveCustomerIdentity, createOrUpdateJourney } from '@/lib/recovery/journeys/service'

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    behavioralEvent: { findMany: jest.fn() },
  },
}))

jest.mock('@/lib/job-auth', () => ({ requireJobAuth: jest.fn() }))
jest.mock('@/lib/redis', () => ({ redisSetNXOrNull: jest.fn() }))
jest.mock('@/lib/recovery/journeys/service', () => ({
  resolveCustomerIdentity: jest.fn(),
  createOrUpdateJourney: jest.fn(),
}))

const prismaMock = prisma as any
const authMock = requireJobAuth as jest.Mock
const redisSetNXMock = redisSetNXOrNull as jest.Mock
const resolveIdentityMock = resolveCustomerIdentity as jest.Mock
const createJourneyMock = createOrUpdateJourney as jest.Mock

function request(body: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  return new NextRequest('https://cart-gain.com/api/events/behavioral/process', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  authMock.mockReturnValue(null)
  redisSetNXMock.mockResolvedValue(true)
  resolveIdentityMock.mockResolvedValue({ id: 'identity-1' })
  createJourneyMock.mockResolvedValue({ id: 'journey-1' })
  prismaMock.behavioralEvent.findMany.mockResolvedValue([
    {
      id: 'evt-1',
      storeId: 'store-1',
      customerId: 'cust-1',
      email: 'buyer@example.com',
      phone: null,
      sessionId: 'session-1',
      eventType: 'cart_item_added',
      productId: 'prod-1',
      cartId: 'cart-1',
      checkoutId: null,
    },
  ])
})

describe('POST /api/events/behavioral/process', () => {
  it('rejects unauthenticated requests', async () => {
    authMock.mockReturnValue(
      new Response(JSON.stringify({ message: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    const res = await POST(request())

    expect(res.status).toBe(401)
    expect(prismaMock.behavioralEvent.findMany).not.toHaveBeenCalled()
    expect(createJourneyMock).not.toHaveBeenCalled()
  })

  it('processes duplicate events only once', async () => {
    redisSetNXMock.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    prismaMock.behavioralEvent.findMany.mockResolvedValue([
      {
        id: 'evt-1',
        storeId: 'store-1',
        customerId: 'cust-1',
        email: 'buyer@example.com',
        phone: null,
        sessionId: 'session-1',
        eventType: 'cart_item_added',
        productId: 'prod-1',
        cartId: 'cart-1',
        checkoutId: null,
      },
      {
        id: 'evt-1',
        storeId: 'store-1',
        customerId: 'cust-1',
        email: 'buyer@example.com',
        phone: null,
        sessionId: 'session-1',
        eventType: 'cart_item_added',
        productId: 'prod-1',
        cartId: 'cart-1',
        checkoutId: null,
      },
    ])

    const res = await POST(request({ storeId: 'store-1' }))
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json).toEqual({ ok: true, processed: 2, created: 1, deduped: 1 })
    expect(createJourneyMock).toHaveBeenCalledTimes(1)
  })
})
