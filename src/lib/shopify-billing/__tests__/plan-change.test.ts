import { Prisma } from '@prisma/client'
import {
  pendingChangeState,
  pendingPlanChangeData,
  clearPendingChangeData,
  appliedPlanChangeData,
} from '../plan-change'

const SUBSCRIPTION_COLUMNS = new Set(
  Prisma.dmmf.datamodel.models
    .find((model) => model.name === 'Subscription')
    ?.fields.map((field) => field.name) || [],
)

describe('plan-change writes stay inside the Subscription model', () => {
  it('knows the Subscription columns', () => {
    expect(SUBSCRIPTION_COLUMNS.size).toBeGreaterThan(10)
    expect(SUBSCRIPTION_COLUMNS.has('pendingShopifySubscriptionId')).toBe(true)
  })

  it('never writes a column that does not exist on Subscription', () => {
    const helpers = [
      clearPendingChangeData(),
      pendingPlanChangeData({
        shopifySubscriptionId: 'gid://shopify/AppSubscription/1',
        plan: 'pro',
        billingPeriod: 'yearly',
        amount: 1249.17,
        currency: 'INR',
        annualCommitmentEnd: new Date('2027-12-04T00:00:00.000Z'),
        startedAt: new Date('2026-12-04T00:00:00.000Z'),
      }),
      appliedPlanChangeData({
        plan: 'pro',
        billingPeriod: 'yearly',
        amount: 1249.17,
        currency: 'INR',
        annualCommitmentEnd: new Date('2027-12-04T00:00:00.000Z'),
        shopifySubscriptionId: 'gid://shopify/AppSubscription/2',
        shopifyLineItemId: null,
      }),
    ]

    for (const helper of helpers) {
      for (const key of Object.keys(helper)) {
        expect({ key, exists: SUBSCRIPTION_COLUMNS.has(key) }).toEqual({ key, exists: true })
      }
    }
  })
})

describe('pendingChangeState', () => {
  it('treats an active Shopify subscription as approved', () => {
    expect(pendingChangeState('ACTIVE')).toBe('approved')
    expect(pendingChangeState('active')).toBe('approved')
  })

  it('keeps waiting while the charge is pending or being replaced', () => {
    expect(pendingChangeState('PENDING')).toBe('awaiting')
    expect(pendingChangeState('CANCELLING')).toBe('awaiting')
    expect(pendingChangeState('CANCEL_REQUESTED')).toBe('awaiting')
    // FROZEN (on hold) and the deprecated ACCEPTED are not terminal: the
    // charge may still be alive, so the pending state must be kept.
    expect(pendingChangeState('FROZEN')).toBe('awaiting')
    expect(pendingChangeState('ACCEPTED')).toBe('awaiting')
  })

  it('treats a declined or expired charge as declined', () => {
    expect(pendingChangeState('DECLINED')).toBe('declined')
    expect(pendingChangeState('EXPIRED')).toBe('declined')
    expect(pendingChangeState('CANCELLED')).toBe('declined')
  })

  it('never assumes a state for an unknown status', () => {
    expect(pendingChangeState(null)).toBe('awaiting')
    expect(pendingChangeState(undefined)).toBe('awaiting')
    expect(pendingChangeState('')).toBe('awaiting')
    // A status this app does not know yet must never discard the pending
    // state: that would let a second charge be created.
    expect(pendingChangeState('SOMETHING_NEW')).toBe('awaiting')
  })
})

describe('pendingPlanChangeData', () => {
  const startedAt = new Date('2026-12-04T00:00:00.000Z')
  const commitmentEnd = new Date('2027-12-04T00:00:00.000Z')

  it('records the pending Shopify subscription and its terms', () => {
    const data = pendingPlanChangeData({
      shopifySubscriptionId: 'gid://shopify/AppSubscription/1',
      plan: 'pro',
      billingPeriod: 'yearly',
      amount: 1249.17,
      currency: 'INR',
      annualCommitmentEnd: commitmentEnd,
      startedAt,
    })
    expect(data.pendingShopifySubscriptionId).toBe('gid://shopify/AppSubscription/1')
    expect(data.pendingPlan).toBe('pro')
    expect(data.pendingBillingPeriod).toBe('yearly')
    expect(data.pendingAmount).toBe(1249.17)
    expect(data.pendingCurrency).toBe('INR')
    expect(data.pendingAnnualCommitmentEnd).toBe(commitmentEnd)
    expect(data.pendingStartedAt).toBe(startedAt)
  })

  it('only touches columns that exist on the Subscription model', () => {
    const data = pendingPlanChangeData({
      shopifySubscriptionId: 'gid://shopify/AppSubscription/1',
      plan: 'pro',
      billingPeriod: 'monthly',
      amount: 2499,
      currency: 'INR',
      annualCommitmentEnd: null,
      startedAt,
    })
    // `pendingPlanId` / `pendingStartAt` / `pendingAuthorizedAt` belong to the
    // RazorpaySubscription model — writing them to prisma.subscription is a
    // runtime validation error.
    expect(Object.keys(data).sort()).toEqual([
      'pendingAmount',
      'pendingAnnualCommitmentEnd',
      'pendingBillingPeriod',
      'pendingConfirmationUrl',
      'pendingCurrency',
      'pendingPlan',
      'pendingShopifySubscriptionId',
      'pendingStartedAt',
    ])
  })

  it('stores the Shopify approval URL so the merchant can approve the pending charge', () => {
    const data = pendingPlanChangeData({
      shopifySubscriptionId: 'gid://shopify/AppSubscription/1',
      plan: 'pro',
      billingPeriod: 'monthly',
      amount: 2499,
      currency: 'INR',
      annualCommitmentEnd: null,
      startedAt,
      confirmationUrl: 'https://admin.shopify.com/charges/1',
    })
    expect(data.pendingConfirmationUrl).toBe('https://admin.shopify.com/charges/1')
  })
})

describe('clearPendingChangeData', () => {
  it('clears every pending field', () => {
    const data = clearPendingChangeData()
    expect(data.pendingShopifySubscriptionId).toBeNull()
    expect(data.pendingPlan).toBeNull()
    expect(data.pendingBillingPeriod).toBeNull()
    expect(data.pendingAmount).toBeNull()
    expect(data.pendingCurrency).toBeNull()
    expect(data.pendingAnnualCommitmentEnd).toBeNull()
    expect(data.pendingStartedAt).toBeNull()
    expect(data.pendingConfirmationUrl).toBeNull()
  })
})

describe('appliedPlanChangeData', () => {
  it('applies the new plan and clears the pending state', () => {
    const commitmentEnd = new Date('2027-12-04T00:00:00.000Z')
    const data = appliedPlanChangeData({
      plan: 'pro',
      billingPeriod: 'yearly',
      amount: 1249.17,
      currency: 'INR',
      annualCommitmentEnd: commitmentEnd,
      shopifySubscriptionId: 'gid://shopify/AppSubscription/2',
      shopifyLineItemId: 'gid://shopify/AppSubscriptionLineItem/2',
    })
    expect(data.plan).toBe('pro')
    expect(data.billingPeriod).toBe('yearly')
    expect(data.billingAmount).toBe(1249.17)
    expect(data.billingCurrency).toBe('INR')
    expect(data.annualCommitmentEnd).toBe(commitmentEnd)
    expect(data.shopifySubscriptionId).toBe('gid://shopify/AppSubscription/2')
    expect(data.shopifyLineItemId).toBe('gid://shopify/AppSubscriptionLineItem/2')
    expect(data.status).toBe('active')
    expect(data.overageEnabled).toBe(true)
    expect(data.pendingShopifySubscriptionId).toBeNull()
    expect(data.pendingPlan).toBeNull()
  })

  it('never touches the usage meters or the metering window', () => {
    const data = appliedPlanChangeData({
      plan: 'growth',
      billingPeriod: 'monthly',
      amount: 1499,
      currency: 'INR',
      annualCommitmentEnd: null,
      shopifySubscriptionId: 'gid://shopify/AppSubscription/3',
      shopifyLineItemId: null,
    }) as Record<string, unknown>
    expect(data.currentPeriodStart).toBeUndefined()
    expect(data.currentPeriodEnd).toBeUndefined()
    expect(data.cartsUsedInPeriod).toBeUndefined()
    expect(data.revenueShareAccrued).toBeUndefined()
    expect(data.overageMessages).toBeUndefined()
  })
})
