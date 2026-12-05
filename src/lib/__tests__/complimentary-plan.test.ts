import { collectSubscriptionReminders } from '@/lib/jobs/processSubscriptionReminders'
import { processRevenueShareBilling } from '@/lib/jobs/processRevenueShareBilling'
import { recordBargainDealOps, type BargainGate } from '@/lib/bargain/gate'
import { PLANS } from '@/lib/plan-constants'
import prisma from '@/lib/db'

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    subscription: {
      findMany: jest.fn(),
      update: jest.fn(),
    },
    razorpaySubscription: { findMany: jest.fn(), update: jest.fn() },
    user: { findMany: jest.fn() },
    subscriptionReminder: { create: jest.fn() },
    invoice: { findFirst: jest.fn(), create: jest.fn() },
    revenueShareEvent: { findMany: jest.fn() },
    bargainRevenueShareEvent: { findMany: jest.fn(), create: jest.fn() },
  },
}))

jest.mock('@/lib/services/email', () => ({ sendEmail: jest.fn() }))
jest.mock('@/lib/shopify-billing/service', () => ({
  resolveShopifyStoreForUser: jest.fn(),
  reconcileShopifySubscription: jest.fn(),
}))
jest.mock('@/lib/shopify-billing/subscriptions', () => ({ recordShopifyUsage: jest.fn() }))

const prismaMock = prisma as any
const DAY_MS = 24 * 60 * 60 * 1000

function manualGrantRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sub-manual',
    userId: 'user-1',
    provider: 'shopify',
    plan: 'pro',
    status: 'active',
    manualGrant: true,
    billingPeriod: 'monthly',
    billingAmount: 3999,
    billingCurrency: 'INR',
    currentPeriodStart: new Date(),
    currentPeriodEnd: new Date(Date.now() + 3 * DAY_MS),
    shopifyNextChargeAt: null,
    annualCommitmentEnd: null,
    pendingShopifySubscriptionId: null,
    pendingPlan: null,
    pendingBillingPeriod: null,
    pendingAmount: null,
    pendingCurrency: null,
    pendingStartedAt: null,
    user: { id: 'user-1', email: 'merchant@example.com', name: 'Merchant' },
    ...overrides,
  }
}

describe('complimentary plans', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    prismaMock.razorpaySubscription.findMany.mockResolvedValue([])
    prismaMock.user.findMany.mockResolvedValue([])
  })

  it('never sends a renewal or expiry email for a complimentary plan', async () => {
    prismaMock.subscription.findMany.mockResolvedValue([manualGrantRow()])

    const reminders = await collectSubscriptionReminders(new Date())

    expect(reminders).toEqual([])
  })

  it('still reminds a real paid plan about its renewal', async () => {
    prismaMock.subscription.findMany.mockResolvedValue([
      manualGrantRow({ id: 'sub-paid', manualGrant: false }),
    ])

    const reminders = await collectSubscriptionReminders(new Date())

    expect(reminders.length).toBeGreaterThan(0)
    expect(reminders[0].kind).toBe('renewal_due')
  })

  it('never invoices a complimentary plan, because nothing can settle it', async () => {
    prismaMock.subscription.findMany.mockResolvedValue([
      manualGrantRow({ currentPeriodEnd: new Date(Date.now() - DAY_MS) }),
    ])

    const result = await processRevenueShareBilling()

    expect(result.processed).toBe(0)
    expect(result.skipped).toBe(1)
    expect(prismaMock.invoice.create).not.toHaveBeenCalled()
  })

  it('rolls the usage window of a complimentary plan so its limits stay fresh', async () => {
    const ended = new Date(Date.now() - DAY_MS)
    prismaMock.subscription.findMany.mockResolvedValue([
      manualGrantRow({ currentPeriodStart: new Date(ended.getTime() - 30 * DAY_MS), currentPeriodEnd: ended }),
    ])

    await processRevenueShareBilling()

    const updates = prismaMock.subscription.update.mock.calls.map((call: any[]) => call[0].data)
    const roll = updates.find((data: any) => data.currentPeriodStart instanceof Date)
    expect(roll).toBeTruthy()
    expect(roll.currentPeriodStart.getTime()).toBeGreaterThanOrEqual(Date.now() - 1000)
    expect(roll.currentPeriodEnd.getTime()).toBeGreaterThan(roll.currentPeriodStart.getTime())
    expect(roll.bargainSessionsUsed).toBe(0)
    expect(roll.bargainDealsUsed).toBe(0)
  })

  it('accrues no revenue share for a complimentary plan', () => {
    const gate: BargainGate = {
      storeId: 'store-1',
      userId: 'user-1',
      subscriptionId: 'sub-manual',
      billingKind: 'shopify',
      planId: PLANS.PRO.id,
      plan: PLANS.PRO,
      isPaid: true,
      overageEnabled: true,
      sessionsUsed: 0,
      sessionsLimit: PLANS.PRO.bargainSessions,
      sessionsRemaining: PLANS.PRO.bargainSessions,
      dealsUsed: 0,
      dealsLimit: PLANS.PRO.bargainDeals,
      dealsRemaining: PLANS.PRO.bargainDeals,
      sessionsExhausted: false,
      dealsExhausted: false,
      manualGrant: true,
    }

    recordBargainDealOps(gate, 'session-1', 2000, 1500, 'included')

    expect(prismaMock.bargainRevenueShareEvent.create).not.toHaveBeenCalled()
    const updates = prismaMock.subscription.update.mock.calls.map((call: any[]) => call[0].data)
    const accrual = updates.find((data: any) => data.bargainAccrued !== undefined)
    expect(accrual?.bargainAccrued).toEqual({ increment: 0 })
    // The recovered value is a real metric and still accrues.
    expect(accrual?.bargainAccruedValue).toEqual({ increment: 1500 })
  })
})
