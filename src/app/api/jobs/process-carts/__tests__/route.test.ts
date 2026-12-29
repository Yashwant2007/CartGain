import { GET, POST } from '@/app/api/jobs/process-carts/route'
import prisma from '@/lib/db'
import { processBargainDealFollowups } from '@/lib/jobs/processBargainDealFollowups'
import { processRecoveryJourneys } from '@/lib/jobs/processRecoveryJourneys'
import { NextRequest } from 'next/server'

jest.mock('@/lib/job-auth', () => ({ requireJobAuth: jest.fn(async () => null) }))
jest.mock('@/lib/jobs/sweep-slot', () => ({ claimSweepSlot: jest.fn(async () => true) }))
jest.mock('@/lib/queue/init', () => ({ initializeQueues: jest.fn(async () => {}) }))
import { getRedis, redisGet, redisSet } from '@/lib/redis'
import { syncAbandonedCheckouts } from '@/lib/shopify'

jest.mock('@/lib/redis', () => ({
  getRedis: jest.fn(() => null),
  redisGet: jest.fn(),
  redisSet: jest.fn(),
}))
jest.mock('@/lib/shopify', () => ({ syncAbandonedCheckouts: jest.fn(async () => 0) }))
jest.mock('@/lib/jobs/processAbandonedCarts', () => ({
  processAbandonedCarts: jest.fn(async () => ({})),
}))
jest.mock('@/lib/jobs/processBargainDealFollowups', () => ({
  processBargainDealFollowups: jest.fn(async () => ({})),
}))
jest.mock('@/lib/jobs/processRecoveryJourneys', () => ({
  processRecoveryJourneys: jest.fn(async () => ({})),
}))
jest.mock('@/lib/alerter', () => ({ sendAlertOnError: jest.fn() }))

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    store: {
      findMany: jest.fn(),
    },
  },
}))

const findMany = prisma.store.findMany as jest.Mock

describe('process carts sweep store projection', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    findMany.mockResolvedValue([])
  })

  it('loads the persisted protected URL capability for checkout sync', async () => {
    const res = await GET(new NextRequest('https://cart-gain.com/api/jobs/process-carts'))

    expect(res.status).toBe(200)
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({
        abandonedCheckoutUrlAccess: true,
        abandonedCheckoutUrlCheckedAt: true,
      }),
    }))
  })
})

describe('checkout sync cursor rotation', () => {
  let storedSyncCursor: string | undefined
  const syncMock = syncAbandonedCheckouts as jest.Mock
  const redisGetMock = redisGet as jest.Mock
  const redisSetMock = redisSet as jest.Mock

  beforeEach(() => {
    jest.clearAllMocks()
    storedSyncCursor = undefined
    ;(getRedis as jest.Mock).mockReturnValue({})
    redisGetMock.mockImplementation(async (key: string) =>
      key === 'checkout_sync_cursor' ? storedSyncCursor ?? null : null,
    )
    redisSetMock.mockImplementation(async (key: string, value: string) => {
      if (key === 'checkout_sync_cursor') storedSyncCursor = value
    })
    syncMock.mockResolvedValue(0)
  })

  it('keeps syncing a single store on consecutive sweeps instead of stalling on the cursor', async () => {
    findMany.mockResolvedValue([{ id: 'store-1', domain: 'one.myshopify.com' }])

    await GET(new NextRequest('https://cart-gain.com/api/jobs/process-carts'))
    await GET(new NextRequest('https://cart-gain.com/api/jobs/process-carts'))
    await GET(new NextRequest('https://cart-gain.com/api/jobs/process-carts'))

    expect(syncMock).toHaveBeenCalledTimes(3)
    expect(syncMock.mock.calls.map((call) => call[0].id)).toEqual(['store-1', 'store-1', 'store-1'])
    expect(storedSyncCursor).toBe('store-1')
  })

  it('wraps around to the first store after reaching the last store and rotates every store', async () => {
    findMany.mockResolvedValue([
      { id: 'store-a', domain: 'a.myshopify.com' },
      { id: 'store-b', domain: 'b.myshopify.com' },
      { id: 'store-c', domain: 'c.myshopify.com' },
    ])

    for (let i = 0; i < 5; i++) {
      await GET(new NextRequest('https://cart-gain.com/api/jobs/process-carts'))
    }

    expect(syncMock.mock.calls.map((call) => call[0].id)).toEqual([
      'store-a',
      'store-b',
      'store-c',
      'store-a',
      'store-b',
    ])
  })

  it('logs a checkout sync failure instead of swallowing it silently', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    findMany.mockResolvedValue([{ id: 'store-1', domain: 'one.myshopify.com' }])
    syncMock.mockRejectedValueOnce(new Error('network blip'))

    const res = await GET(new NextRequest('https://cart-gain.com/api/jobs/process-carts'))

    expect(res.status).toBe(200)
    expect(errorSpy).toHaveBeenCalledWith(
      'Checkout sync failed for one.myshopify.com:',
      'network blip',
    )
    errorSpy.mockRestore()
  })
})
