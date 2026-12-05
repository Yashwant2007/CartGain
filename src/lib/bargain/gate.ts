import prisma from '@/lib/db'
import type { Prisma } from '@prisma/client'
import type { Plan } from '@/lib/payment'
import { PLANS, resolvePlanId, getPlan } from '@/lib/payment'
import { evaluateSubscriptionEntitlement } from '@/lib/subscription-entitlement'
import { meterUpdate, resolveOrCreateFreeStoreSubscription, type BillingKind } from '@/lib/billing/store-subscription'

// Usage window for the free allowance. Free/pending subscriptions are metered
// per CALENDAR MONTH so the "resets each month" promise the widget makes is
// actually true — the old design only cleared the counter inside the paid
// revenue-share sweep, which is skipped for every invoice under ₹100 (i.e.
// always, on Free), so a lifetime counter could show "used up" forever.
function startOfUtcMonth(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0))
}

export const BARGAIN_SESSIONS_EXHAUSTED = 'bargain_sessions_exhausted'
export const BARGAIN_DEALS_EXHAUSTED = 'bargain_deals_exhausted'

export type BargainDealMode = 'included' | 'overage'

export interface BargainGate {
  storeId: string
  userId: string
  subscriptionId: string
  billingKind: BillingKind
  planId: string
  plan: Plan
  isPaid: boolean
  overageEnabled: boolean
  sessionsUsed: number
  sessionsLimit: number
  sessionsRemaining: number
  dealsUsed: number
  dealsLimit: number
  dealsRemaining: number
  sessionsExhausted: boolean
  dealsExhausted: boolean
  /**
   * A complimentary plan (dev store, partner, support case): paid access with
   * no charge behind it, so no revenue share is ever due — nothing could be
   * settled at a gateway.
   */
  manualGrant: boolean
}

/**
 * Resolve the plan gate for a store's bargain usage. Free-path stores that have
 * no subscription row yet get a free subscription self-created so meters always
 * have a home.
 */
export async function getBargainGate(storeId: string): Promise<BargainGate> {
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: { userId: true, platform: true } })
  if (!store) {
    throw new Error('store_not_found')
  }

  const subscription = await resolveOrCreateFreeStoreSubscription(store.userId, storeId, store)

  const entitlement = evaluateSubscriptionEntitlement(subscription)
  const planId = resolvePlanId(entitlement.effectivePlanId)
  const plan = getPlan(entitlement.effectivePlanId) || PLANS.FREE
  const isPaid = entitlement.isPaid

  // Only an ACTIVE subscription earns paid-plan quotas and overage. A row that
  // is pending (not yet paid), cancelled (merchant ended it at the gateway or
  // in Shopify admin), frozen, or expired falls back to the free-plan limits —
  // so a cancelled merchant can never keep farming paid deal overage they won't
  // be billed for. The billing sweep only invoices active subscriptions, so this
  // closing of the gate is what prevents the leak.

  // Overage is the plan's default behaviour for paid tiers ("40 deals included,
  // then ₹25/deal"). It is automatic — no merchant opt-in toggle — so paid
  // merchants keep accepting deals beyond quota and are billed for each one.
  const overageEnabled = isPaid && plan.bargainOverageDealPrice > 0

  // Usage is measured PER STORE and counts real rows, not a mutable counter:
  //  • Per store — one store's activity can never exhaust another store's
  //    allowance (a shared workspace counter previously made a brand-new store
  //    read "used up" the moment a sibling store hit the limit).
  //  • Real rows — always self-consistent with what the dashboard/analytics
  //    show and independent of the billing sweep.
  //  • Window — paid plans meter within their billing period; free/pending
  //    plans meter the current calendar month, so the allowance resets monthly.
  const usageSince = isPaid ? subscription.currentPeriodStart : startOfUtcMonth(new Date())

  const [sessionsUsed, dealsUsed] = await Promise.all([
    prisma.bargainSession.count({ where: { storeId, startedAt: { gte: usageSince } } }),
    prisma.bargainSession.count({ where: { storeId, status: 'accepted', startedAt: { gte: usageSince } } }),
  ])

  const sessionsRemaining = Math.max(0, plan.bargainSessions - sessionsUsed)
  const dealsRemaining = Math.max(0, plan.bargainDeals - dealsUsed)

  return {
    storeId,
    userId: store.userId,
    subscriptionId: subscription.id,
    billingKind: subscription.kind,
    planId,
    plan,
    isPaid,
    overageEnabled,
    sessionsUsed,
    sessionsLimit: plan.bargainSessions,
    sessionsRemaining,
    dealsUsed,
    dealsLimit: plan.bargainDeals,
    dealsRemaining,
    sessionsExhausted: sessionsUsed >= plan.bargainSessions,
    dealsExhausted: dealsUsed >= plan.bargainDeals,
    manualGrant: subscription.manualGrant === true,
  }
}

/** How an accept should be recorded. Free plans hard-stop; paid plans fall back to overage when enabled. */
export function decideDealMode(gate: BargainGate): BargainDealMode | 'blocked_free' | 'blocked_no_overage' {
  if (!gate.dealsExhausted) return 'included'
  if (gate.isPaid && gate.overageEnabled) return 'overage'
  return gate.isPaid ? 'blocked_no_overage' : 'blocked_free'
}

/**
 * Prisma operations to record an accepted deal: bump the included/overage meter,
 * accrue recovered value + rev share, and create the (idempotent, session-scoped)
 * revenue share event. Pass these into the caller's $transaction so the deal and
 * its meter stay atomic.
 */
export function recordBargainDealOps(gate: BargainGate, sessionId: string, originalPrice: number, finalPrice: number, mode: BargainDealMode) {
  const isRazorpay = gate.billingKind === 'razorpay'
  const updateMeter = (data: Record<string, unknown>): Prisma.PrismaPromise<unknown> =>
    isRazorpay
      ? prisma.razorpaySubscription.update({ where: { id: gate.subscriptionId }, data: data as any })
      : prisma.subscription.update({ where: { id: gate.subscriptionId }, data: data as any })

  const ops: Prisma.PrismaPromise<unknown>[] = [updateMeter({ bargainDealsUsed: { increment: 1 } })]

  if (mode === 'overage') {
    ops.push(updateMeter({ bargainOverageDeals: { increment: 1 } }))
    if (isRazorpay && gate.plan.bargainOverageDealPrice > 0) {
      ops.push(prisma.razorpayUsageEvent.create({
        data: {
          userId: gate.userId,
          storeId: gate.storeId,
          subscriptionId: gate.subscriptionId,
          kind: 'bargain_deal',
          referenceId: sessionId,
          netAmount: Math.round(finalPrice * 100) / 100,
          chargeAmount: gate.plan.bargainOverageDealPrice,
        },
      }))
    }
  }

  // A complimentary plan has no charge behind it, so no revenue share is due:
  // nothing could ever be settled, and the dashboard must never show money
  // that is never collected. The recovered value still accrues — that is a real
  // metric of what the merchant recovered.
  const revSharePercent = gate.manualGrant ? 0 : gate.plan.revSharePercent
  const revShareAmount = Math.round((finalPrice * revSharePercent) / 100 * 100) / 100

  ops.push(updateMeter({
    bargainAccrued: { increment: revSharePercent > 0 ? revShareAmount : 0 },
    ...(isRazorpay ? {} : { bargainAccruedValue: { increment: finalPrice } }),
  }))

  if (revSharePercent > 0) {
    if (isRazorpay) {
      ops.push(prisma.razorpayUsageEvent.create({
        data: {
          userId: gate.userId,
          storeId: gate.storeId,
          subscriptionId: gate.subscriptionId,
          kind: 'revenue_share',
          referenceId: sessionId,
          netAmount: Math.round(finalPrice * 100) / 100,
          chargeAmount: revShareAmount,
          revSharePercent,
        },
      }))
    } else {
      ops.push(prisma.bargainRevenueShareEvent.create({
        data: {
          subscriptionId: gate.subscriptionId,
          sessionId,
          storeId: gate.storeId,
          shopifyProductId: null,
          grossAmount: originalPrice,
          discountAmount: Math.round((originalPrice - finalPrice) * 100) / 100,
          netAmount: Math.round(finalPrice * 100) / 100,
          revSharePercent,
          revShareAmount,
        },
      }))
    }
  }

  return ops
}

/** Prisma operation that bumps the session meter (called on session creation). */
export function recordBargainSessionOp(subscription: Pick<BargainGate, 'billingKind' | 'subscriptionId'>) {
  return subscription.billingKind === 'razorpay'
    ? prisma.razorpaySubscription.update({
        where: { id: subscription.subscriptionId },
        data: { bargainSessionsUsed: { increment: 1 } },
      })
    : prisma.subscription.update({
        where: { id: subscription.subscriptionId },
        data: { bargainSessionsUsed: { increment: 1 } },
      })
}