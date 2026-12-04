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
 */
export function pendingChangeState(rawStatus: string | null | undefined): PendingChangeState {
  const status = String(rawStatus || '').toUpperCase()
  if (!status) return 'awaiting'
  if (status === 'ACTIVE') return 'approved'
  if (status === 'PENDING' || status === 'CANCELLING' || status === 'CANCEL_REQUESTED') return 'awaiting'
  return 'declined'
}

/** Fields that describe a plan change waiting for merchant approval. */
export function pendingPlanChangeData(input: {
  shopifySubscriptionId: string
  plan: string
  billingPeriod: string
  amount: number
  currency: string
  annualCommitmentEnd: Date | null
  startedAt: Date
}) {
  return {
    pendingShopifySubscriptionId: input.shopifySubscriptionId,
    pendingPlan: input.plan,
    pendingBillingPeriod: input.billingPeriod,
    pendingAmount: input.amount,
    pendingCurrency: input.currency,
    pendingAnnualCommitmentEnd: input.annualCommitmentEnd,
    pendingStartedAt: input.startedAt,
    // Only one pending change may exist at a time — an off-platform (Woo)
    // change in flight is superseded by the Shopify one.
    pendingPlanId: null,
    pendingStartAt: null,
    pendingAuthorizedAt: null,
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
    // A merchant is only ever allowed one pending change at a time. The
    // off-platform (Razorpay/Woo) fields are cleared too so a half-finished
    // Woo change can never surface next to a Shopify change.
    pendingPlanId: null,
    pendingStartAt: null,
    pendingAuthorizedAt: null,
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
    ...clearPendingChangeData(),
  }
}
