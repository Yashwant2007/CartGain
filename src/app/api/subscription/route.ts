import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { PLANS, resolvePlanId } from '@/lib/payment'
import {
  resolveShopifyStoreForUser,
  resolveShopifyStoreForDomain,
  shopifyBillingAvailability,
  reconcileShopifySubscriptionForUser,
} from '@/lib/shopify-billing/service'
import {
  resolveBillingPrice,
  resolveShopifyPlanTerms,
  resolveUsageCap,
  resolveOveragePrices,
  type BillingCurrency,
} from '@/lib/shopify-billing/plans'
import { getAuthContext, unauthorizedResponse } from '@/lib/embedded-auth'
import { getShopifySubscriptionById } from '@/lib/shopify-billing/subscriptions'
import { evaluateSubscriptionEntitlement } from '@/lib/subscription-entitlement'
import { isWooCommercePlatform, resolveBillingStore, resolveStoreSubscription } from '@/lib/billing/store-subscription'
import {
  isRazorpayConfigured,
  missingRazorpayBaseEnv,
  missingRazorpayPlanEnv,
  RAZORPAY_CURRENCY,
} from '@/lib/billing/razorpay/config'
import { resolveRazorpayOveragePrices } from '@/lib/billing/razorpay/plans'
import { reconcileRazorpaySubscriptionForStore } from '@/lib/billing/razorpay/service'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthContext(request)
    if (!auth?.user?.id || auth.type === 'url-shop') {
      return unauthorizedResponse()
    }
    const userId = auth.user.id
    const store = await resolveBillingStore(userId, request.nextUrl.searchParams.get('storeId') || auth.store?.id)
    const isWooStore = !!store && isWooCommercePlatform(store.platform)
    let resolved = await resolveStoreSubscription(userId, store?.id, store)
    const isRazorpay = isWooStore || resolved?.kind === 'razorpay'

    if (isRazorpay && store) {
      if (request.nextUrl.searchParams.get('billing') === 'success') {
        await reconcileRazorpaySubscriptionForStore(userId, store.id).catch(() => null)
      }
      resolved = await resolveStoreSubscription(userId, store.id, store)
    } else {
      // Always reconcile the Shopify subscription. Shopify is the merchant of
      // record: the only trustworthy source for "is this merchant paying, and
      // when is the next charge" is Shopify itself. Reconciling on every read
      // keeps the renewal reminder, the next-charge amount and the plan state
      // accurate even when the app_subscriptions webhook was missed.
      await reconcileShopifySubscriptionForUser(userId)
      resolved = await resolveStoreSubscription(userId, store?.id, store)
    }

    const shopifyStore = !isRazorpay && resolved?.shopDomain
      ? await resolveShopifyStoreForDomain(userId, resolved.shopDomain)
      : !isRazorpay
        ? await resolveShopifyStoreForUser(userId)
        : null
    const availability = shopifyBillingAvailability(shopifyStore)

    let cartsProcessed = 0
    let cartsRecovered = 0
    let activeCampaigns = 0
    if (store) {
      const processed = await prisma.message.groupBy({
        by: ['cartId'],
        where: {
          campaign: { userId },
          cart: { storeId: store.id },
          status: 'sent',
        },
      })
      cartsProcessed = processed.length
      cartsRecovered = await prisma.recoveredCart.count({ where: { storeId: store.id } })
      activeCampaigns = await prisma.campaign.count({ where: { storeId: store.id, isActive: true } })
    }

    const invoices = resolved
      ? isRazorpay
        ? await prisma.razorpayInvoice.findMany({
            where: { subscriptionId: resolved.id },
            orderBy: { createdAt: 'desc' },
          })
        : await prisma.invoice.findMany({
            where: { subscriptionId: resolved.id },
            orderBy: { createdAt: 'desc' },
          })
      : []

    let revenueSharePaid = resolved?.revenueSharePaid ?? 0
    if (resolved && isRazorpay) {
      const paidInvoiceIds = invoices.filter((invoice: any) => invoice.status === 'paid').map((invoice: any) => invoice.id)
      if (paidInvoiceIds.length) {
        const usage = await prisma.razorpayUsageEvent.aggregate({
          where: { subscriptionId: resolved.id, kind: 'revenue_share', invoiceId: { in: paidInvoiceIds } },
          _sum: { chargeAmount: true },
        })
        revenueSharePaid = usage._sum.chargeAmount || 0
      }
    }
    const entitlement = evaluateSubscriptionEntitlement({
      ...resolved,
      // For Shopify the local period window is the usage-metering window; the
      // renewal date the merchant cares about is the next Shopify charge.
      renewalAt: isRazorpay ? resolved?.currentPeriodEnd : (resolved?.nextChargeAt ?? resolved?.currentPeriodEnd),
    })
    const resolvedPlan = Object.values(PLANS).find(p => p.id === entitlement.effectivePlanId) || PLANS.FREE
    const razorpayMissing = [...missingRazorpayBaseEnv(), ...missingRazorpayPlanEnv()]

    const billingCurrency: BillingCurrency | null = isRazorpay
      ? (RAZORPAY_CURRENCY as BillingCurrency)
      : availability.currency

    const currentPeriodStart = resolved?.currentPeriodStart ? new Date(resolved.currentPeriodStart) : null
    const currentPeriodEnd = resolved?.currentPeriodEnd ? new Date(resolved.currentPeriodEnd) : null
    const derivedBillingPeriod = currentPeriodStart && currentPeriodEnd
      ? currentPeriodEnd.getTime() - currentPeriodStart.getTime() > 45 * 24 * 60 * 60 * 1000
        ? 'yearly'
        : 'monthly'
      : null
    const currentPlanId = resolved?.plan ? resolvePlanId(resolved.plan) : null
    const currentBillingPeriod = resolved?.billingPeriod ?? derivedBillingPeriod ?? null
    const hasPendingChange = isRazorpay
      ? !!resolved?.pendingPlanId
      : !!resolved?.hasPendingShopifyChange

    // A Shopify plan change is approved on Shopify's own confirmation page. The
    // URL is stored when the charge is created (the 2026-04 Admin API does not
    // expose it on the AppSubscription node), so the merchant can finish the
    // change from the dashboard instead of hunting for it (or contacting
    // support). The live status is only used to tell the merchant whether the
    // charge is still waiting, already approved, or dead.
    let pendingChangeConfirmationUrl: string | null = null
    let pendingChangeStatus: string | null = null
    if (!isRazorpay && hasPendingChange) {
      pendingChangeConfirmationUrl = resolved?.pendingConfirmationUrl ?? null
      const pendingId = resolved?.pendingShopifySubscriptionId
      if (pendingId && shopifyStore) {
        const pendingLookup = await getShopifySubscriptionById(shopifyStore, pendingId).catch(() => null)
        pendingChangeStatus = pendingLookup?.subscription?.rawStatus ?? null
      }
    }
    const canChangePeriod = entitlement.isPaid && currentPlanId !== null && currentPlanId !== 'free' && !hasPendingChange
    const changeBlockedReason = hasPendingChange
      ? 'A plan change is already in progress. Complete it before switching again.'
      : null
    const purchaseDisabledReason = isRazorpay
      ? (isRazorpayConfigured() ? null : 'Razorpay billing is not configured')
      : (availability.available ? null : availability.reason ?? 'Shopify billing is not available for this store.')

    type PlanOption = {
      available: boolean
      amount: number | null
      currency: BillingCurrency | null
      usageCap: number | null
      overage: { message: number; deal: number; cart: number } | null
      reason: string | null
      /** Amount charged per billing cycle (Shopify always bills every 30 days). */
      cycleAmount?: number | null
      /** Total committed amount for the term (Shopify annual = 12 cycles). */
      committedTotal?: number | null
      /** How the recurring charge is presented to the merchant. */
      billingModel?: 'monthly' | 'annual_commitment'
      /** Cycles covered by the committed term. */
      cycleCount?: number | null
    }

    const planOptions: Record<string, Record<'monthly' | 'yearly', PlanOption | null>> = {}
    for (const planId of [PLANS.GROWTH.id, PLANS.PRO.id]) {
      planOptions[planId] = { monthly: null, yearly: null }
      for (const period of ['monthly', 'yearly'] as const) {
        let option: PlanOption | null = null
        if (isRazorpay) {
          if (isRazorpayConfigured()) {
            const plan = PLANS[planId]
            option = {
              available: true,
              amount: period === 'yearly' ? plan.yearlyPrice : plan.price,
              currency: RAZORPAY_CURRENCY as BillingCurrency,
              usageCap: plan.revShareCap,
              overage: resolveRazorpayOveragePrices(planId),
              reason: null,
              cycleAmount: period === 'yearly' ? plan.yearlyPrice : plan.price,
              committedTotal: period === 'yearly' ? plan.yearlyPrice : plan.price,
              billingModel: period === 'yearly' ? 'annual_commitment' : 'monthly',
              cycleCount: period === 'yearly' ? 1 : 1,
            }
          } else {
            option = { available: false, amount: null, currency: RAZORPAY_CURRENCY as BillingCurrency, usageCap: null, overage: null, reason: 'Razorpay billing is not configured' }
          }
        } else if (availability.available) {
          const terms = resolveShopifyPlanTerms(planId, period, store?.currency)
          if (terms) {
            option = {
              available: true,
              amount: terms.cycleAmount,
              currency: terms.currency,
              usageCap: terms.usageCap,
              overage: resolveOveragePrices(planId, store?.currency),
              reason: null,
              cycleAmount: terms.cycleAmount,
              committedTotal: terms.committedTotal,
              billingModel: period === 'yearly' ? 'annual_commitment' : 'monthly',
              cycleCount: period === 'yearly' ? 12 : 1,
            }
          } else {
            option = { available: false, amount: null, currency: availability.currency ?? null, usageCap: null, overage: null, reason: 'Price not configured for this store currency' }
          }
        } else {
          option = { available: false, amount: null, currency: availability.currency ?? null, usageCap: null, overage: null, reason: availability.reason ?? 'Shopify billing is unavailable' }
        }
        planOptions[planId][period] = option
      }
    }

    return NextResponse.json({
      subscription: resolved
        ? {
            id: resolved.id,
            plan: resolved.plan,
            status: resolved.status,
            provider: resolved.provider,
            billingKind: resolved.kind,
            storeId: resolved.storeId,
            shopDomain: resolved.shopDomain ?? null,
            revenueShareAccrued: resolved.revenueShareAccrued,
            revenueSharePaid,
            currentPeriodEnd: resolved.currentPeriodEnd,
            currentPeriodStart: resolved.currentPeriodStart,
            billingPeriod: resolved.billingPeriod ?? null,
            billingAmount: resolved.billingAmount ?? null,
            billingCurrency: resolved.billingCurrency ?? null,
            annualCommitmentEnd: resolved.annualCommitmentEnd ?? null,
            nextChargeAt: resolved.nextChargeAt ?? null,
            hasPendingChange,
            pendingChangeConfirmationUrl,
            pendingChangeStatus,
            manualGrant: resolved.manualGrant === true,
            cancelAtPeriodEnd: resolved.cancelAtPeriodEnd ?? false,
            pendingPlanId: resolved.pendingPlanId ?? null,
            pendingBillingPeriod: resolved.pendingBillingPeriod ?? null,
            pendingStartAt: resolved.pendingStartAt ?? null,
            pendingAuthorizedAt: resolved.pendingAuthorizedAt ?? null,
            nextBillingAt: isRazorpay
              ? (await prisma.razorpaySubscription.findUnique({ where: { id: resolved.id }, select: { nextBillingAt: true } }))?.nextBillingAt ?? null
              : null,
            amount: resolved.amount ?? null,
            currency: resolved.currency ?? null,
            cartsUsedInPeriod: resolved.cartsUsedInPeriod,
            cartsLimit: resolvedPlan.maxCarts,
            overageEnabled: entitlement.isPaid && resolvedPlan.bargainOverageDealPrice > 0,
            overageMessages: resolved.overageMessages,
            cartOverage: resolved.cartOverage,
            resolvedPlan: {
              id: resolvedPlan.id,
              name: resolvedPlan.name,
              price: resolvedPlan.price,
              maxCampaigns: resolvedPlan.maxCampaigns,
              maxMessagesPerCustomer: resolvedPlan.maxMessagesPerCustomer,
            },
            entitlement: {
              effectivePlan: entitlement.effectivePlanId,
              isPaid: entitlement.isPaid,
              isEntitled: entitlement.isEntitled,
              isExpired: entitlement.isExpired,
              daysRemaining: entitlement.daysRemaining,
              renewalDueSoon: entitlement.renewalDueSoon,
            },
            activeCampaigns,
          }
        : null,
      store: store
        ? {
            id: store.id,
            name: store.name,
            domain: store.domain,
            platform: store.platform,
            currency: store.currency,
            cartsProcessed,
            cartsRecovered,
          }
        : null,
      invoices,
      plans: PLANS,
      billing: {
        provider: isRazorpay ? 'razorpay' : 'shopify',
        currency: billingCurrency,
        shopifyAvailable: availability.available,
        shopifyCurrency: availability.currency,
        shopifyUnavailableReason: availability.reason ?? null,
        shopifyTokenState: availability.tokenState,
        shopDomain: resolved?.shopDomain ?? shopifyStore?.domain ?? null,
        legacyBilling: !!resolved && !isRazorpay && resolved.provider !== 'shopify' &&
          resolved.provider !== 'manual' &&
          (resolved.status === 'active' || resolved.status === 'pending'),
        razorpayConfigured: isRazorpayConfigured() && razorpayMissing.length === 0,
        razorpayMissingConfig: razorpayMissing,
        planOptions,
        current: {
          planId: currentPlanId ?? null,
          billingPeriod: currentBillingPeriod,
          canChangePeriod,
          changeBlockedReason,
        },
        purchaseDisabledReason,
      },
      meta: {
        activeCampaigns,
      },
    })
  } catch (error) {
    console.error('Subscription fetch error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
