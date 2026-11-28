/**
 * @jest-environment node
 */
import { GET } from '@/app/api/analytics/overview/route'
import { NextRequest } from 'next/server'

jest.mock('next-auth/next', () => ({ getServerSession: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authOptions: {} }))
jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    store: { findUnique: jest.fn() },
    cart: { count: jest.fn() },
    recoveredCart: { aggregate: jest.fn() },
    message: { count: jest.fn() },
    $transaction: jest.fn(),
    $queryRawUnsafe: jest.fn(),
  },
}))

import prisma from '@/lib/db'
import { getServerSession } from 'next-auth/next'

const prismaMock = prisma as unknown as {
  store: { findUnique: jest.Mock }
  cart: { count: jest.Mock }
  recoveredCart: { aggregate: jest.Mock }
  message: { count: jest.Mock }
  $transaction: jest.Mock
  $queryRawUnsafe: jest.Mock
}
const authMock = getServerSession as jest.Mock

function req() {
  return new NextRequest('https://cart-gain.com/api/analytics/overview?storeId=store-a&days=30')
}

beforeEach(() => {
  jest.clearAllMocks()
  authMock.mockResolvedValue({ user: { id: 'user-a' } })
  prismaMock.store.findUnique.mockResolvedValue({ id: 'store-a', userId: 'user-a' })
  prismaMock.cart.count.mockResolvedValue(0)
  prismaMock.recoveredCart.aggregate.mockResolvedValue({
    _sum: { recoveredValue: 999, netRevenue: 123.45 },
  })
  prismaMock.message.count.mockResolvedValue(0)
  prismaMock.$transaction.mockResolvedValue([0, 0])
  prismaMock.$queryRawUnsafe.mockImplementation((sql: string) => {
    const query = String(sql).toLowerCase()

    if (query.includes('avg(hours)')) return [{ hours: null }]
    if (query.includes('"reasoncode"')) return []
    if (query.includes('group by channel')) return []
    if (query.includes('count(*) filter (where status = \'delivered\')')) {
      return [{ delivered: BigInt(0), clicked: BigInt(0) }]
    }
    if (query.includes('from "recoveredcart" rc')) return []
    if (query.includes('from "recoveredcart"')) {
      return [{
        date: new Date('2026-11-20T00:00:00.000Z'),
        recovered: BigInt(1),
        revenue: 123.45,
      }]
    }
    return []
  })
})

describe('analytics overview revenue basis', () => {
  it('uses refund-netted revenue for the revenue recovered card and chart', async () => {
    const res = await GET(req())
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.current.overview.revenueRecovered).toBe(123.45)
    expect(body.current.overview.netRevenue).toBe(123.45)
    expect(body.current.overview.revenueRecovered).not.toBe(999)
    expect(body.current.chartData.reduce((sum: number, row: { revenue: number }) => sum + row.revenue, 0)).toBe(123.45)
  })
})
