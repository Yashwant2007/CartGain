import prisma from '@/lib/db'
import { PAID_PLAN_IDS, resolvePlanId } from '@/lib/payment'
import { getActiveShopifySubscription, getShopifySubscriptionById } from './subscriptions'
import { normalizeCurrency, resolveBillingPrice, annualCommitmentEndFrom, type BillingCurrency, type BillingPeriod } from './plans'
import {
  appliedPlanChangeData,
  clearPendingChangeData,
  pendingChangeState,
} from './plan-change'
import type { ShopifyStoreRef } from './client'

export type ShopifyStore = ShopifyStoreRef & {
  userId: string
  currency: string
  platform: string
  isActive: boolean
}

export type ShopifyTokenState = 'ok' | 'refreshable' | 'expired' | 'missing'

const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000

export function shopifyTokenState(
  store: Pick<ShopifyStoreRef, 'apiKey' | 'shopifyRefreshToken' | 'shopifyTokenExpiresAt'>,
  now: Date = new Date(),
): ShopifyTokenState {
  if (!store.apiKey) return 'missing'
  // Legacy non-expiring offline token: no refresh token AND no expiry means
  // Shopify issued it before expiring=1 was required on the token exchange.
  // Shopify now rejects these with 403, so treat them as expired and force
  // reconnection instead of surfacing "ok" and failing on every API call.
  if (!store.shopifyRefreshToken && !store.shopifyTokenExpiresAt) return 'expired'
  // We have an access token. It may be a fresh expiring token or a legacy one
  // that somehow has an expiry but no refresh token; we can't tell without
  // calling the API, so mark it usable and let fetchShopifyWithAuth surface
  // any 401/403 through a clear ShopifyReconnectRequiredError.
  if (!store.shopifyTokenExpiresAt) return 'ok'
  if (store.shopifyTokenExpiresAt.getTime() > now.getTime() + TOKEN_REFRESH_MARGIN_MS) return 'ok'
  // Token is expired or near expiry: refreshable only when a refresh token
  // exists, otherwise the store must reconnect.
  return store.shopifyRefreshToken ? 'refreshable' : 'expired'
}

export async function resolveShopifyStoreForUser(userId: string, storeId?: string): Promise<ShopifyStore | null> {
  const stores = await prisma.store.findMany({
    where: {
      userId,
      platform: 'shopify',
      apiKey: { not: null },
      ...(storeId ? { id: storeId } : {}),
    },
    orderBy: { createdAt: 'asc' },
  })
  // An embedded session is shop-scoped. Never silently substitute another
  // active shop belonging to the same CartGain account.
  const store = storeId ? stores[0] : stores.find((candidate) => candidate.isActive) ?? stores[0]
  return (store as ShopifyStore) || null
}

/** Resolve the exact shop associated with a saved Shopify subscription. */
export async function resolveShopifyStoreForDomain(userId: string, domain: string): Promise<ShopifyStore | null> {
  const store = await prisma.store.findFirst({
    where: {
      userId,
      platform: 'shopify',
      apiKey: { not: null },
      domain: { equals: domain, mode: 'insensitive' },
    },
  })
  return (store as ShopifyStore) || null
}

export interface ShopifyBillingAvailability {
  available: boolean
  currency: BillingCurrency | null
  reason?:
    | 'no_shopify_store'
    | 'store_inactive'
    | 'reconnect_required'
    | 'unsupported_currency'
  tokenState: ShopifyTokenState | null
}

/** A webhook for an old subscription must never mutate a newer local row. */
export function subscriptionWebhookMatchesLocal(
  localSubscriptionId: string | null | undefined,
  webhookSubscriptionId: string,
): boolean {
  return !localSubscriptionId || localSubscriptionId === webhookSubscriptionId
}

/** Whether this merchant can be billed through Shopify Billing right now. */
export function shopifyBillingAvailability(store: ShopifyStore | null): ShopifyBillingAvailability {
  if (!store) {
    return { available: false, currency: null, reason: 'no_shopify_store', tokenState: null }
  }
  const tokenState = shopifyTokenState(store)
  if (!store.isActive) {
    return { available: false, currency: null, reason: 'store_inactive', tokenState }
  }
  if (tokenState === 'expired' || tokenState === 'missing') {
    return { available: false, currency: null, reason: 'reconnect_required', tokenState }
  }
  const currency = normalizeCurrency(store.currency)
  if (!currency) {
    return { available: false, currency: null, reason: 'unsupported_currency', tokenState }
  }
  return { available: true, currency, tokenState }
}

/**
 * Reset a local Subscription to the free tier. Mirrors the manual cancel flow in
 * the cancel route so a webhook-driven or reconcile-detected cancellation leaves
 * the row in the exact same state: plan=free, spend meters zeroed. All calls go
 * through here so the invariants (plan, status, period, meters) can never drift.
 */
export async function downgradeSubscriptionToFree(subscriptionId: string): Promise<void> {
  await prisma.subscription.update({
    where: { id: subscriptionId },
    data: {
      plan: 'free',
      status: 'active',
      subscriptionId: null,
      shopifySubscriptionId: null,
      shopifyLineItemId: null,
      overageEnabled: false,
      billingPeriod: null,
      billingAmount: null,
      billingCurrency: null,
      annualCommitmentEnd: null,
      shopifyNextChargeAt: null,
      ...clearPendingChangeData(),
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      smsCredits: 0,
      smsCreditsUsed: 0,
      cartsUsedInPeriod: 0,
      bargainSessionsUsed: 0,
      bargainDealsUsed: 0,
      bargainOverageDeals: 0,
      cartOverage: 0,
      overageMessages: 0,
    },
  })
}

/** A paid plan id that this merchant is currently entitled to. */
function isPaidPlanId(plan: string | null | undefined): boolean {
  return (PAID_PLAN_IDS as readonly string[]).includes(resolvePlanId(plan || 'free'))
}

/**
 * Pull the authoritative subscription state from Shopify and normalize it into
 * the local Subscription row. Safe to call repeatedly (idempotent). This is the
 * safety net for anything the app_subscriptions/update webhook may have missed
 * (e.g. a merchant cancelling from their Shopify admin while the app was down).
 *
 * Plan changes are handled as a two-step handshake:
 *   1. A new AppSubscription is created and the merchant approves it in Shopify.
 *      Until then the merchant keeps their CURRENT plan and every service that
 *      plan includes.
 *   2. When Shopify confirms the new subscription is ACTIVE, the pending plan
 *      is applied locally. If the merchant declines, only the pending change is
 *      discarded — their existing plan keeps running.
 */
export async function reconcileShopifySubscription(
  store: ShopifyStore,
): Promise<{ updated: boolean; status: string | null }> {
  let local = await prisma.subscription.findFirst({
    where: { userId: store.userId, provider: 'shopify', shopDomain: store.domain },
    orderBy: { createdAt: 'desc' },
  })
  if (!local) return { updated: false, status: null }

  // ── 1. Pending plan change ───────────────────────────────────────────────
  let pendingState: 'awaiting' | 'approved' | 'declined' | 'missing' | 'unknown' = 'missing'
  if (local.pendingShopifySubscriptionId) {
    const lookup = await getShopifySubscriptionById(store, local.pendingShopifySubscriptionId)
    if (lookup.subscription) {
      pendingState = pendingChangeState(lookup.subscription.rawStatus)
    } else {
      pendingState = lookup.missing ? 'missing' : 'unknown'
    }

    if (pendingState === 'approved' && lookup.subscription) {
      const pendingPlan = local.pendingPlan || 'free'
      const pendingPeriod: BillingPeriod = local.pendingBillingPeriod === 'yearly' ? 'yearly' : 'monthly'
      await prisma.subscription.update({
        where: { id: local.id },
        data: appliedPlanChangeData({
          plan: resolvePlanId(pendingPlan),
          billingPeriod: pendingPeriod,
          amount: local.pendingAmount ?? 0,
          currency: local.pendingCurrency || 'INR',
          // The committed term starts when the merchant approves the charge:
          // 12 Shopify 30-day intervals from that moment.
          annualCommitmentEnd: pendingPeriod === 'yearly' ? annualCommitmentEndFrom(new Date()) : null,
          shopifySubscriptionId: lookup.subscription.id,
          shopifyLineItemId: lookup.subscription.lineItemId,
        }),
      })
      return { updated: true, status: 'active' }
    }

    if (pendingState === 'declined' || pendingState === 'missing') {
      // The merchant declined the new charge (or the pending subscription is
      // gone). Their current plan and services are untouched — only the pending
      // change is discarded.
      await prisma.subscription.update({
        where: { id: local.id },
        data: clearPendingChangeData(),
      })
      local = { ...local, ...clearPendingChangeData() } as typeof local
    }
  }

  // ── 2. The live subscription ─────────────────────────────────────────────
  let active = await getActiveShopifySubscription(store)

  // Defensive: a charge that is still waiting for the merchant's approval is
  // NOT the live subscription. It must never overwrite the live Shopify
  // subscription id or the local status (that would point our entitlement and
  // revenue-share events at a charge the merchant has not paid for).
  if (active && String(active.rawStatus || '').toUpperCase() === 'PENDING') {
    active = null
  }

  // The pending replacement is already the live one at Shopify, but the
  // by-id lookup has not caught up yet (webhook ordering). Apply the pending
  // plan now so the merchant is never billed for a plan we have not applied.
  // Only a charge Shopify reports as ACTIVE counts as approved: a charge that
  // is still PENDING must never grant the new plan before the merchant
  // approves it.
  const pendingChargeIsApproved = String(active?.rawStatus || '').toUpperCase() === 'ACTIVE'
  if (
    active &&
    pendingChargeIsApproved &&
    local.pendingShopifySubscriptionId &&
    active.id === local.pendingShopifySubscriptionId
  ) {
    const pendingPlan = local.pendingPlan || 'free'
    const pendingPeriod: BillingPeriod = local.pendingBillingPeriod === 'yearly' ? 'yearly' : 'monthly'
    await prisma.subscription.update({
      where: { id: local.id },
      data: appliedPlanChangeData({
        plan: resolvePlanId(pendingPlan),
        billingPeriod: pendingPeriod,
        amount: local.pendingAmount ?? 0,
        currency: local.pendingCurrency || 'INR',
        annualCommitmentEnd: pendingPeriod === 'yearly' ? annualCommitmentEndFrom(new Date()) : null,
        shopifySubscriptionId: active.id,
        shopifyLineItemId: active.lineItemId,
      }),
    })
    return { updated: true, status: 'active' }
  }

  if (!active) {
    if (pendingState === 'awaiting' || pendingState === 'unknown') {
      // The merchant is approving a subscription right now. Keep the pending
      // change and do NOT wipe the row — the charge is not yet paid, but it is
      // not dead either.
      if (!isPaidPlanId(local.plan) && local.status !== 'pending') {
        await prisma.subscription.update({
          where: { id: local.id },
          data: { status: 'pending' },
        })
        return { updated: true, status: 'pending' }
      }
      return { updated: false, status: local.status }
    }

    // A complimentary plan (dev store, partner, support case) has no Shopify
    // charge behind it by design, so there is nothing to downgrade. It stays
    // paid until we remove the grant.
    if (local.manualGrant) {
      return { updated: false, status: local.status }
    }

    // Nothing active at Shopify (cancelled / expired / declined — or reverted
    // to a pre-subscription state). Downgrade to free so NO paid gate stays open
    // while the merchant is not being charged.
    if (isPaidPlanId(local.plan)) {
      await downgradeSubscriptionToFree(local.id)
      return { updated: true, status: 'cancelled' }
    }
    if (local.status === 'active' || local.status === 'pending') {
      await prisma.subscription.update({ where: { id: local.id }, data: { status: 'cancelled' } })
      return { updated: true, status: 'cancelled' }
    }
    return { updated: false, status: local.status }
  }

  const isPaid = isPaidPlanId(local.plan)

  const data: Record<string, unknown> = {
    provider: 'shopify',
    status: active.status,
    shopDomain: store.domain,
    shopifySubscriptionId: active.id,
    shopifyLineItemId: active.lineItemId ?? local.shopifyLineItemId,
    shopifyNextChargeAt: active.currentPeriodEnd ?? local.shopifyNextChargeAt,
  }

  // The local period window belongs to the metering sweep; only seed it once.
  if (!local.currentPeriodStart) data.currentPeriodStart = new Date()
  if (active.status === 'active' && isPaid) data.overageEnabled = true

  // The discounted annual term has run out — the merchant is now charged the
  // standard monthly price, so the committed period falls back to monthly.
  if (local.annualCommitmentEnd && local.annualCommitmentEnd.getTime() <= Date.now()) {
    const monthly = resolveBillingPrice(local.plan, 'monthly', store.currency)
    data.billingPeriod = 'monthly'
    data.annualCommitmentEnd = null
    data.billingAmount = monthly?.amount ?? null
    data.billingCurrency = monthly?.currency ?? null
  }

  await prisma.subscription.update({
    where: { id: local.id },
    data,
  })

  return { updated: true, status: active.status }
}

/** Convenience wrapper used by the webhook + status routes. */
export async function reconcileShopifySubscriptionForUser(userId: string): Promise<void> {
  const local = await prisma.subscription.findFirst({
    where: { userId, provider: 'shopify' },
    orderBy: { createdAt: 'desc' },
  })
  const store = local?.shopDomain
    ? await resolveShopifyStoreForDomain(userId, local.shopDomain)
    : await resolveShopifyStoreForUser(userId)
  if (!store) return
  try {
    await reconcileShopifySubscription(store)
  } catch (err) {
    console.error('Shopify subscription reconcile failed:', err)
  }
}
