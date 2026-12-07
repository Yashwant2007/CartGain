import { checkReminderCooldown, recordReminderSent, resetReminderCooldown } from '../reminder-cooldown'
import prisma from '@/lib/db'

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    customerProductReminder: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
    },
  },
}))

const prismaMock = prisma as any

const storeId = 'store-1'
const identityId = 'identity-1'
const productId = 'product-1'

beforeEach(() => {
  jest.clearAllMocks()
  // Use fixed timestamps for deterministic tests
  jest.useFakeTimers().setSystemTime(new Date('2026-12-07T10:00:00Z'))
})

afterEach(() => {
  jest.useRealTimers()
})

describe('checkReminderCooldown', () => {
  it('allows when no prior record exists', async () => {
    prismaMock.customerProductReminder.findUnique.mockResolvedValue(null)

    const result = await checkReminderCooldown(storeId, identityId, productId)

    expect(result.allowed).toBe(true)
    expect(result.reminderCount).toBe(0)
    expect(result.suppressedUntil).toBeNull()
    expect(prismaMock.customerProductReminder.findUnique).toHaveBeenCalledWith({
      where: {
        storeId_customerIdentityId_productId: {
          storeId,
          customerIdentityId: identityId,
          productId,
        },
      },
    })
  })

  it('allows when cooldown window has expired', async () => {
    // Last reminder sent 25 hours ago (> 24h default cooldown)
    const lastSent = new Date('2026-12-06T09:00:00Z')
    prismaMock.customerProductReminder.findUnique.mockResolvedValue({
      id: 'cpr-1',
      storeId,
      customerIdentityId: identityId,
      productId,
      lastReminderSentAt: lastSent,
      reminderCount: 1,
      suppressedUntil: null,
    })

    const result = await checkReminderCooldown(storeId, identityId, productId)

    expect(result.allowed).toBe(true)
    expect(result.reminderCount).toBe(1)
  })

  it('blocks when within cooldown window', async () => {
    // Last reminder sent 2 hours ago (< 24h default cooldown)
    const lastSent = new Date('2026-12-07T08:00:00Z')
    prismaMock.customerProductReminder.findUnique.mockResolvedValue({
      id: 'cpr-1',
      storeId,
      customerIdentityId: identityId,
      productId,
      lastReminderSentAt: lastSent,
      reminderCount: 1,
      suppressedUntil: null,
    })

    const result = await checkReminderCooldown(storeId, identityId, productId)

    expect(result.allowed).toBe(false)
    expect(result.reason).toBe('cooldown_window')
    expect(result.suppressedUntil).toBeNull()
    expect(result.reminderCount).toBe(1)
  })

  it('blocks when in cooling-off suppression', async () => {
    const suppressedUntil = new Date('2026-12-14T10:00:00Z') // 7 days from now
    prismaMock.customerProductReminder.findUnique.mockResolvedValue({
      id: 'cpr-1',
      storeId,
      customerIdentityId: identityId,
      productId,
      lastReminderSentAt: new Date('2026-12-07T09:00:00Z'),
      reminderCount: 3,
      suppressedUntil,
    })

    const result = await checkReminderCooldown(storeId, identityId, productId)

    expect(result.allowed).toBe(false)
    expect(result.reason).toBe('suppressed_cooldown')
    expect(result.suppressedUntil).toEqual(suppressedUntil)
    expect(result.reminderCount).toBe(3)
  })

  it('treats different products as independent', async () => {
    // Reminder sent for product-A recently
    prismaMock.customerProductReminder.findUnique.mockResolvedValueOnce({
      id: 'cpr-1',
      storeId,
      customerIdentityId: identityId,
      productId: 'product-A',
      lastReminderSentAt: new Date('2026-12-07T09:00:00Z'),
      reminderCount: 1,
      suppressedUntil: null,
    })
    // No record for product-B
    prismaMock.customerProductReminder.findUnique.mockResolvedValueOnce(null)

    const resultA = await checkReminderCooldown(storeId, identityId, 'product-A')
    const resultB = await checkReminderCooldown(storeId, identityId, 'product-B')

    expect(resultA.allowed).toBe(false)
    expect(resultB.allowed).toBe(true)
  })

  it('treats different customers as independent', async () => {
    // Reminder sent for customer-1 recently
    prismaMock.customerProductReminder.findUnique.mockResolvedValueOnce({
      id: 'cpr-1',
      storeId,
      customerIdentityId: 'customer-1',
      productId,
      lastReminderSentAt: new Date('2026-12-07T09:00:00Z'),
      reminderCount: 1,
      suppressedUntil: null,
    })
    // No record for customer-2
    prismaMock.customerProductReminder.findUnique.mockResolvedValueOnce(null)

    const result1 = await checkReminderCooldown(storeId, 'customer-1', productId)
    const result2 = await checkReminderCooldown(storeId, 'customer-2', productId)

    expect(result1.allowed).toBe(false)
    expect(result2.allowed).toBe(true)
  })
})

describe('recordReminderSent', () => {
  it('creates a new record when none exists', async () => {
    prismaMock.customerProductReminder.upsert.mockResolvedValue({
      id: 'cpr-new',
      storeId,
      customerIdentityId: identityId,
      productId,
      lastReminderSentAt: new Date(),
      reminderCount: 1,
      suppressedUntil: null,
    })
    prismaMock.customerProductReminder.findUnique.mockResolvedValue({
      reminderCount: 1,
    })

    await recordReminderSent(storeId, identityId, productId)

    expect(prismaMock.customerProductReminder.upsert).toHaveBeenCalledWith({
      where: {
        storeId_customerIdentityId_productId: {
          storeId,
          customerIdentityId: identityId,
          productId,
        },
      },
      update: {
        lastReminderSentAt: expect.any(Date),
        reminderCount: { increment: 1 },
      },
      create: {
        storeId,
        customerIdentityId: identityId,
        productId,
        lastReminderSentAt: expect.any(Date),
        reminderCount: 1,
      },
    })
  })

  it('enters suppression when reminder count reaches max (3)', async () => {
    prismaMock.customerProductReminder.upsert.mockResolvedValue({
      id: 'cpr-1',
      storeId,
      customerIdentityId: identityId,
      productId,
      lastReminderSentAt: new Date(),
      reminderCount: 3,
      suppressedUntil: null,
    })
    prismaMock.customerProductReminder.findUnique.mockResolvedValue({
      reminderCount: 3,
    })
    prismaMock.customerProductReminder.update.mockResolvedValue({})

    await recordReminderSent(storeId, identityId, productId)

    expect(prismaMock.customerProductReminder.update).toHaveBeenCalledWith({
      where: {
        storeId_customerIdentityId_productId: {
          storeId,
          customerIdentityId: identityId,
          productId,
        },
      },
      data: {
        suppressedUntil: expect.any(Date),
      },
    })
  })

  it('does not enter suppression when below max reminders', async () => {
    prismaMock.customerProductReminder.upsert.mockResolvedValue({
      id: 'cpr-1',
      storeId,
      customerIdentityId: identityId,
      productId,
      lastReminderSentAt: new Date(),
      reminderCount: 2,
      suppressedUntil: null,
    })
    prismaMock.customerProductReminder.findUnique.mockResolvedValue({
      reminderCount: 2,
    })

    await recordReminderSent(storeId, identityId, productId)

    expect(prismaMock.customerProductReminder.update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ suppressedUntil: expect.any(Date) }),
      }),
    )
  })
})

describe('resetReminderCooldown', () => {
  it('resets all fields for an existing record', async () => {
    prismaMock.customerProductReminder.upsert.mockResolvedValue({
      id: 'cpr-1',
      storeId,
      customerIdentityId: identityId,
      productId,
      lastReminderSentAt: null,
      reminderCount: 0,
      suppressedUntil: null,
    })

    await resetReminderCooldown(storeId, identityId, productId)

    expect(prismaMock.customerProductReminder.upsert).toHaveBeenCalledWith({
      where: {
        storeId_customerIdentityId_productId: {
          storeId,
          customerIdentityId: identityId,
          productId,
        },
      },
      update: {
        lastReminderSentAt: null,
        reminderCount: 0,
        suppressedUntil: null,
      },
      create: {
        storeId,
        customerIdentityId: identityId,
        productId,
        lastReminderSentAt: null,
        reminderCount: 0,
        suppressedUntil: null,
      },
    })
  })

  it('creates a record with all nulls when none exists', async () => {
    prismaMock.customerProductReminder.upsert.mockResolvedValue({
      id: 'cpr-new',
      storeId,
      customerIdentityId: identityId,
      productId,
      lastReminderSentAt: null,
      reminderCount: 0,
      suppressedUntil: null,
    })

    await resetReminderCooldown(storeId, identityId, productId)

    expect(prismaMock.customerProductReminder.upsert).toHaveBeenCalledTimes(1)
  })
})
