export type PendingChangeState = 'awaiting' | 'approved' | 'declined'

/**
 * Map a raw Shopify AppSubscription status onto the state of a pending plan
 * change.
 *
 * - `approved`  — the merchant approved the replacement charge. The new plan
 *                 can be applied.
 * - `awaiting`  — the charge is still waiting for the merchant (or Shopify is
 *                 cancelling the old subscription). Keep everything as-is.
 * - `declined`  — the merchant declined, the charge expired, or it was
 *                 cancelled. The merchant keeps their CURRENT plan.
 *
 * Only the statuses Shopify documents as terminal are `declined`. Any other
 * status (including a status this app does not know yet) keeps the pending
 * state: discarding it on an unclear answer would let a second charge be
 * created while the first one may still be alive.
 */
export function pendingChangeState(rawStatus: string | null | undefined): PendingChangeState {
  const status = String(rawStatus || '').toUpperCase()
  if (!status) return 'awaiting'
  if (status === 'ACTIVE') return 'approved'
  if (status === 'CANCELLED' || status === 'DECLINED' || status === 'EXPIRED') return 'declined'
  // PENDING, CANCELLING, CANCEL_REQUESTED, FROZEN, ACCEPTED (deprecated) and
  // anything unknown: the charge is not provably gone.
  return 'awaiting'
}

/**
 * Fields that describe a plan change waiting for merchant approval.
 *
 * Every key here MUST be a column of the `Subscription` model — the values are
 * spread straight into `prisma.subscription.update()` / `upsert()`, where an
 * unknown key is a runtime Prisma validation error (TypeScript cannot see it
 * through a spread). `src/lib/shopify-billing/__tests__/plan-change.test.ts`
 * pins this against the real Prisma DMMF.
 */
export function pendingPlanChangeData(input: {
  shopifySubscriptionId: string
  plan: string
  billingPeriod: string
  amount: number
  currency: string
  annualCommitmentEnd: Date | null
  startedAt: Date
  /** Shopify's approval page for the pending charge (persisted on creation). */
  confirmationUrl?: string | null
}) {
  return {
    pendingShopifySubscriptionId: input.shopifySubscriptionId,
    pendingPlan: input.plan,
    pendingBillingPeriod: input.billingPeriod,
    pendingAmount: input.amount,
    pendingCurrency: input.currency,
    pendingAnnualCommitmentEnd: input.annualCommitmentEnd,
    pendingStartedAt: input.startedAt,
    pendingConfirmationUrl: input.confirmationUrl ?? null,
  }
}

/** Clear a pending plan change without touching the merchant's current plan. */
export function clearPendingChangeData() {
  return {
    pendingShopifySubscriptionId: null,
    pendingPlan: null,
    pendingBillingPeriod: null,
    pendingAmount: null,
    pendingCurrency: null,
    pendingAnnualCommitmentEnd: null,
    pendingStartedAt: null,
    pendingConfirmationUrl: null,
  }
}

/**
 * Apply an approved plan change to the local Subscription row.
 *
 * The metering window (currentPeriodStart / currentPeriodEnd) and the usage
 * meters are deliberately NOT reset: the pending overage and revenue share that
 * the merchant has already consumed must still be invoiced, and resetting the
 * window would hand out a free quota reset on every plan switch.
 */
export function appliedPlanChangeData(input: {
  plan: string
  billingPeriod: string
  amount: number
  currency: string
  annualCommitmentEnd: Date | null
  shopifySubscriptionId: string
  shopifyLineItemId: string | null
}) {
  return {
    plan: input.plan,
    billingPeriod: input.billingPeriod,
    billingAmount: input.amount,
    billingCurrency: input.currency,
    annualCommitmentEnd: input.annualCommitmentEnd,
    shopifySubscriptionId: input.shopifySubscriptionId,
    shopifyLineItemId: input.shopifyLineItemId,
    status: 'active',
    overageEnabled: true,
    // The merchant now has a real charge, so any complimentary grant ends.
    manualGrant: false,
    ...clearPendingChangeData(),
  }
}
