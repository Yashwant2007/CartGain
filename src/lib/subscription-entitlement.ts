import { PAID_PLAN_IDS, resolvePlanId, getPlan } from '@/lib/payment'

export const RENEWAL_WARNING_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

export interface SubscriptionEntitlementInput {
  plan?: string | null
  status?: string | null
  currentPeriodEnd?: Date | string | null
  gracePeriodEnd?: Date | string | null
  /**
   * Which gateway owns the subscription. Shopify is the merchant of record and
   * auto-renews the charge until the merchant cancels, so a Shopify plan is
   * entitled while its status is active — the local period window is the
   * usage/limit metering window, not a subscription expiry date.
   */
  provider?: string | null
  /**
   * A complimentary plan granted by us (dev store, partner, support case).
   * There is no gateway charge to expire, so the local period window never
   * ends paid access.
   */
  manualGrant?: boolean | null
  /** The date the merchant is next charged (display + reminder only). */
  renewalAt?: Date | string | null
}

export interface SubscriptionEntitlement {
  rawPlanId: string
  effectivePlanId: string
  isPaidPlan: boolean
  isPaid: boolean
  isEntitled: boolean
  isExpired: boolean
  daysRemaining: number | null
  renewalDueSoon: boolean
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

export function evaluateSubscriptionEntitlement(
  subscription: SubscriptionEntitlementInput | null | undefined,
  now: Date = new Date(),
): SubscriptionEntitlement {
  const rawPlanId = resolvePlanId(subscription?.plan || 'free')
  const isPaidPlan = (PAID_PLAN_IDS as readonly string[]).includes(rawPlanId)
  const statusActive = subscription?.status === 'active'
  const gracePeriodEnd = toDate(subscription?.gracePeriodEnd)
  const graceActive =
    subscription?.status === 'past_due' &&
    gracePeriodEnd !== null &&
    gracePeriodEnd.getTime() > now.getTime()
  const periodEnd = toDate(subscription?.currentPeriodEnd)
  const renewalAt = toDate(subscription?.renewalAt)

  // Shopify auto-renews the merchant's charge, so a paid Shopify plan stays
  // entitled until Shopify reports the subscription inactive (cancelled,
  // declined, expired) or frozen (payment failed). Only gateway-billed plans
  // (Razorpay/Woo) expire when their committed period ends.
  const providerIsShopify = (subscription?.provider || '').toLowerCase() === 'shopify'
  // A complimentary plan has no charge behind it, so the local window is only a
  // metering window and never an expiry.
  const isManualGrant = subscription?.manualGrant === true

  const isExpired =
    isPaidPlan &&
    statusActive &&
    !providerIsShopify &&
    !isManualGrant &&
    periodEnd !== null &&
    periodEnd.getTime() <= now.getTime()

  const isPaid = isPaidPlan && (statusActive || graceActive) && !isExpired
  const isEntitled = isPaidPlan ? isPaid : true
  const daysRemaining = renewalAt
    ? Math.max(0, Math.ceil((renewalAt.getTime() - now.getTime()) / DAY_MS))
    : periodEnd
      ? Math.max(0, Math.ceil((periodEnd.getTime() - now.getTime()) / DAY_MS))
      : null

  return {
    rawPlanId,
    effectivePlanId: isPaid ? rawPlanId : 'free',
    isPaidPlan,
    isPaid,
    isEntitled,
    isExpired,
    daysRemaining,
    renewalDueSoon: isPaid && daysRemaining !== null && daysRemaining <= RENEWAL_WARNING_DAYS,
  }
}

export function effectivePlanConfig(subscription: SubscriptionEntitlementInput | null | undefined, now?: Date) {
  return getPlan(evaluateSubscriptionEntitlement(subscription, now).effectivePlanId)
}
