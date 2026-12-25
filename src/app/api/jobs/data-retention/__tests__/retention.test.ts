/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server'

const prismaMock = {
  $executeRawUnsafe: jest.fn(),
  cart: { updateMany: jest.fn() },
  message: { deleteMany: jest.fn() },
  bargainExperienceEvent: { deleteMany: jest.fn() },
  bargainSession: { deleteMany: jest.fn() },
  dataAccessLog: { deleteMany: jest.fn() },
  verificationToken: { deleteMany: jest.fn() },
  customerDataExport: { deleteMany: jest.fn() },
}

jest.mock('@/lib/db', () => ({ __esModule: true, default: prismaMock }))
jest.mock('@/lib/job-auth', () => ({ requireJobAuth: jest.fn(async () => null) }))

import { POST } from '@/app/api/jobs/data-retention/route'


beforeEach(() => {
  jest.clearAllMocks()
  prismaMock.$executeRawUnsafe.mockResolvedValue(3)
  prismaMock.cart.updateMany.mockResolvedValue({ count: 0 })
  prismaMock.message.deleteMany.mockResolvedValue({ count: 4 })
  prismaMock.bargainExperienceEvent.deleteMany.mockResolvedValue({ count: 0 })
  prismaMock.bargainSession.deleteMany.mockResolvedValue({ count: 0 })
  prismaMock.dataAccessLog.deleteMany.mockResolvedValue({ count: 0 })
  prismaMock.verificationToken.deleteMany.mockResolvedValue({ count: 0 })
  prismaMock.customerDataExport.deleteMany.mockResolvedValue({ count: 0 })
})

describe('data retention job', () => {
  it('anonymizes PII and checkout recovery URLs, then hard-deletes old messages and non-recovered carts', async () => {
    const res = await POST(new NextRequest('https://cart-gain.com/api/jobs/data-retention', { method: 'POST' }))
    expect(res.status).toBe(200)

    const anonymizeSql = prismaMock.$executeRawUnsafe.mock.calls[0][0] as string
    expect(anonymizeSql).toContain('"customerEmail" = NULL')
    expect(anonymizeSql).toContain('"customerPhone" = NULL')
    expect(anonymizeSql).toContain('"customerId" = NULL')
    expect(anonymizeSql).toContain('"cartId" = \'anon_\' || "id"')
    expect(anonymizeSql).toContain('"recoveryUrlEncrypted" = NULL')

    const deleteSql = prismaMock.$executeRawUnsafe.mock.calls[1][0] as string
    expect(deleteSql).toContain('DELETE FROM "Cart"')
    expect(deleteSql).toContain('NOT EXISTS')
    expect(deleteSql).toContain('"RecoveredCart"')
    expect(prismaMock.$executeRawUnsafe.mock.calls[1][1]).toBeInstanceOf(Date)

    expect(prismaMock.message.deleteMany).toHaveBeenCalledWith({
      where: { cart: { abandonedAt: { lt: expect.any(Date) } } },
    })

    const body = await res.json()
    expect(body.anonymizedCarts).toBe(3)
    expect(body.deletedCarts).toBe(3)
    expect(body.deletedMessages).toBe(4)
    expect(body.policy.cartsDeletedAfterDays).toBe(90)
    expect(body.policy.messagesDeletedAfterDays).toBe(90)
    expect(body.policy.messageContentRedactedAfterDays).toBeUndefined()
  })

  it('falls back to legacy PII fields when the new migration is not applied', async () => {
    prismaMock.$executeRawUnsafe
      .mockRejectedValueOnce(
        Object.assign(new Error('column "recoveryUrlEncrypted" does not exist'), {
          code: 'P2010',
        })
      )
      .mockResolvedValueOnce(0)
    prismaMock.cart.updateMany.mockResolvedValue({ count: 2 })

    const res = await POST(new NextRequest('https://cart-gain.com/api/jobs/data-retention', { method: 'POST' }))
    expect(res.status).toBe(200)
    expect(prismaMock.cart.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ customerEmail: null, customerPhone: null }),
      })
    )
    expect((await res.json()).anonymizedCarts).toBe(2)
  })
})
