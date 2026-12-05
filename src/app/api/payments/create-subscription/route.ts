import { NextRequest, NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/rate-limit'
import { resolvePlanId, getPlan, cancelRazorpaySubscription } from '@/lib/payment'
import { getAppBaseUrl } from '@/lib/app-base-url'
import {
  resolveShopifyStoreForUser,
  shopifyBillingAvailability,
} from '@/lib/shopify-billing/service'
import {
  annualCommitmentEndFrom,
  resolveShopifyPlanTerms,
} from '@/lib/shopify-billing/plans'
import {
  createShopifySubscription,
  getShopifySubscriptionById,
} from '@/lib/shopify-billing/subscriptions'
import {
  clearPendingChangeData,
  pendingPlanChangeData,
} from '@/lib/shopify-billing/plan-change'
import { ShopifyReconnectRequiredError } from '@/lib/shopify-billing/client'
import { track } from '@/lib/analytics/track'
import { captureError } from '@/lib/observability/logger'
import prisma from '@/lib/db'
import { getAuthContext, unauthorizedResponse } from '@/lib/embedded-auth'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const rateLimitResult = await checkRateLimit('payments-create-subscription', {
      maxAttempts: 10,
      windowMs: 5 * 60 * 1000,
    })
    if (!rateLimitResult.success) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 })
    }

    const auth = await getAuthContext(req)
    if (!auth?.user?.id) {
      return unauthorizedResponse()
    }
    const authType = auth.type as string
    if (authType === 'url-shop') {
      return unauthorizedResponse()
    }

    const { plan, period } = await req.json()
    if (period !== 'monthly' && period !== 'yearly') {
      return NextResponse.json({ error: 'Invalid billing period', code: 'INVALID_PERIOD' }, { status: 400 })
    }
    const normalizedPeriod = period

    if (!plan) {
      return NextResponse.json({ error: 'Plan is required' }, { status: 400 })
    }

    const resolvedPlanId = resolvePlanId(plan)
    const planConfig = getPlan(plan)
    if (!planConfig || planConfig.price === 0) {
      return NextResponse.json({ error: 'Invalid plan' }, { status: 400 })
    }

    // ── Shopify Billing only ────────────────────────────────────────────
    // Shopify App Store policy requires every app charge to use Shopify App
    // Pricing or the Billing API. The server — never the client — decides
    // whether Shopify Billing is available; there is no off-platform fallback.
    // Determine the store ID based on auth type
    let embeddedStoreId: string | undefined
    if (authType === 'shopify_session') {
      embeddedStoreId = auth.store?.id
    } else if (authType === 'nextauth' || authType === 'url-shop') {
      // TypeScript narrowing doesn't work well with the union type, so we use a check
      const store = auth.store as { platform: string; id: string } | undefined
      if (store?.platform === 'shopify') {
        embeddedStoreId = store.id
      }
    }
    const shopifyStore = await resolveShopifyStoreForUser(auth.user.id, embeddedStoreId)
    const availability = shopifyBillingAvailability(shopifyStore)

    if (!availability.available || !shopifyStore) {
      return shopifyUnavailableResponse(availability.reason, shopifyStore?.domain)
    }

    const existingSub = await prisma.subscription.findFirst({
      where: { userId: auth.user.id, shopDomain: shopifyStore.domain },
      orderBy: { createdAt: 'desc' },
    })

    // The current schema stores one subscription per CartGain user. If that
    // row belongs to a different Shopify shop, do not replace it using the
    // token for another shop or overwrite its local billing association.
    if (
      existingSub?.provider === 'shopify' &&
      existingSub.shopDomain &&
      existingSub.shopDomain.toLowerCase() !== shopifyStore.domain.toLowerCase() &&
      (existingSub.status === 'active' || existingSub.status === 'pending')
    ) {
      return NextResponse.json(
        { error: 'This CartGain account has an active Shopify subscription for another connected store. Manage billing from that store.' },
        { status: 409 },
      )
    }

    return await startShopifySubscription({
      req,
      userId: auth.user.id,
      store: shopifyStore,
      planId: resolvedPlanId,
      planName: planConfig.name,
      planConfig,
      period: normalizedPeriod,
      existingSub,
    })
    } catch (error) {
      if (error instanceof ShopifyReconnectRequiredError) {
        return NextResponse.json(
          {
            error: 'Your Shopify connection has expired. Reconnect Shopify in Integrations, then try again.',
            code: 'SHOPIFY_RECONNECT_REQUIRED',
          },
          { status: 409 },
        )
      }

      // Surface Shopify's actual rejection reason so merchants (and reviewers)
      // can see why a charge couldn't be created instead of a generic message.
      const message = error instanceof Error ? error.message : 'Failed to create subscription'

      await captureError({
        level: 'error',
        component: 'billing',
        operation: 'create_subscription',
        error,
        req,
        persist: true,
        statusCode: 500,
      })
      return NextResponse.json(
        { error: message, code: 'SHOPIFY_BILLING_CREATE_FAILED' },
        { status: 500 },
      )
    }
}

function shopifyUnavailableResponse(
  reason: ReturnType<typeof shopifyBillingAvailability>['reason'],
  domain?: string,
): NextResponse {
  const reconnectMessage = domain
    ? `Your Shopify store (${domain}) needs to be reconnected before billing can continue. Open Integrations, reconnect Shopify, then try again.`
    : 'Reconnect your Shopify store in Integrations before choosing a plan.'

  switch (reason) {
    case 'reconnect_required':
      return NextResponse.json(
        { error: reconnectMessage, code: 'SHOPIFY_RECONNECT_REQUIRED' },
        { status: 409 },
      )
    case 'store_inactive':
      return NextResponse.json(
        { error: reconnectMessage, code: 'SHOPIFY_STORE_INACTIVE' },
        { status: 409 },
      )
    case 'unsupported_currency':
      return NextResponse.json(
        { error: 'Billing is not available for your store currency. Please contact support.', code: 'UNSUPPORTED_CURRENCY' },
        { status: 400 },
      )
    default:
      return NextResponse.json(
        { error: 'Connect a Shopify store before choosing a Shopify-billed plan.', code: 'SHOPIFY_NOT_CONNECTED' },
        { status: 400 },
      )
  }
}

interface StartShopifyParams {
  req: NextRequest
  userId: string
  store: NonNullable<Awaited<ReturnType<typeof resolveShopifyStoreForUser>>>
  planId: string
  planName: string
  planConfig: ReturnType<typeof getPlan>
  period: 'monthly' | 'yearly'
  existingSub: Awaited<ReturnType<typeof prisma.subscription.findFirst>>
}

async function startShopifySubscription(params: StartShopifyParams): Promise<NextResponse> {
  const { req, userId, store, planId, planName, planConfig, period, existingSub } = params

  // Shopify only allows a usage (revenue share) line item on a 30-day recurring
  // fee. An ANNUAL interval plus usage is rejected by Shopify with "Annual app
  // subscriptions can not be created with usage based pricing plans." The annual
  // tier is therefore sold as a discounted 30-day subscription for 12 cycles,
  // which keeps revenue share, overage and plan changes working.
  const terms = resolveShopifyPlanTerms(planId, period, store.currency)
  if (!terms) {
    return NextResponse.json(
      { error: `Billing is not available for your store currency (${store.currency}). Please contact support.` },
      { status: 400 },
    )
  }

  // A plan change may already be waiting for merchant approval. Verify with
  // Shopify before refusing: if the pending charge was declined, expired, or
  // otherwise cleared by Shopify, the local pending state is stale and should
  // be cleared so the merchant can start a new plan change (Shopify requirement
  // 1.2.3 — merchants must be able to change plans without contacting support).
  if (existingSub?.pendingShopifySubscriptionId) {
    const lookup = await getShopifySubscriptionById(store, existingSub.pendingShopifySubscriptionId)
    const rawStatus = lookup.subscription ? String(lookup.subscription.rawStatus).toUpperCase() : null
    if (rawStatus && ['ACTIVE', 'PENDING'].includes(rawStatus)) {
      // Shopify confirms the pending charge still exists — merchant must
      // finish or cancel it first.
      return NextResponse.json(
        {
          error: 'A plan change is already waiting for your approval in Shopify. Finish or cancel that one first.',
          code: 'PLAN_CHANGE_PENDING',
          pendingConfirmationUrl: existingSub.pendingConfirmationUrl ?? null,
        },
        { status: 409 },
      )
    }
    if (rawStatus && ['DECLINED', 'EXPIRED', 'CANCELLED'].includes(rawStatus)) {
      // Shopify confirms the charge is finished and dead. Discard the stale
      // local pending state so the merchant can start a new plan change.
      await prisma.subscription.update({
        where: { id: existingSub.id },
        data: clearPendingChangeData(),
      })
    } else if (lookup.missing) {
      // Shopify confirms the charge no longer exists at all.
      await prisma.subscription.update({
        where: { id: existingSub.id },
        data: clearPendingChangeData(),
      })
    } else {
      // Shopify could not answer (transport/API failure). Fail CLOSED: never
      // discard the pending state on an uncertain answer, because that could
      // create a second charge while the first is still awaiting approval.
      // The merchant is never left without a way out though — the approval URL
      // we stored when the charge was created is returned with it, so they can
      // approve or cancel the pending change without contacting support.
      console.error(
        `[BILLING] could not verify pending plan change ${existingSub.pendingShopifySubscriptionId} for store ${store.domain}:`,
        lookup.error || 'unknown Shopify error',
      )
      return NextResponse.json(
        {
          error:
            'A plan change is already waiting for your approval in Shopify. Approve it or cancel it below — your current plan keeps running until then.',
          code: 'PLAN_CHANGE_PENDING',
          pendingConfirmationUrl: existingSub.pendingConfirmationUrl ?? null,
          verificationFailed: true,
        },
        { status: 409 },
      )
    }
  }

  // Migration path: a merchant on the Razorpay / direct track who now bills via
  // Shopify must have the old gateway subscription cancelled too — otherwise
  // Razorpay keeps charging its own recurring amount on top of Shopify Billing.
  if (
    existingSub?.provider !== 'shopify' &&
    existingSub?.subscriptionId &&
    (existingSub.status === 'pending' || existingSub.status === 'active')
  ) {
    const cancelled = await cancelRazorpaySubscription(existingSub.subscriptionId)
    if (!cancelled) {
      return NextResponse.json(
        { error: "We couldn't cancel your existing Razorpay subscription. Please contact support." },
        { status: 502 },
      )
    }
  }

  const baseUrl = getAppBaseUrl(req)
  const returnUrl = `${baseUrl}/dashboard/subscription?billing=success&shop=${encodeURIComponent(store.domain)}`

  // The replacement subscription is created while the current one is still
  // active. Shopify cancels and replaces the old charge once the merchant
  // approves the new one (with proration), so:
  //   • the merchant never loses their services while the change is pending,
  //   • declining the new charge leaves the current plan untouched,
  //   • the application charge history shows one clean processed charge.
  const created = await createShopifySubscription({
    store,
    planName: `CartGain ${planName} (${period === 'yearly' ? 'annual' : 'monthly'})`,
    amount: terms.recurringAmount,
    discountAmount: terms.discountAmount,
    discountIntervals: terms.discountIntervals,
    currency: terms.currency,
    returnUrl,
    usageCap: terms.usageCap ?? undefined,
    usageTerms: `Revenue share on recovered sales (${planConfig.revSharePercent}%)`,
  })

  const now = new Date()
  // The local window is the USAGE/METERING window (plan limits are per month),
  // so it always runs in 30-day cycles — even for the annual tier. The annual
  // commitment is tracked separately via annualCommitmentEnd.
  const periodMs = 30 * 86400000
  const annualCommitmentEnd = period === 'yearly' ? annualCommitmentEndFrom(now) : null

  const pending = pendingPlanChangeData({
    shopifySubscriptionId: created.shopifySubscriptionId,
    plan: planId,
    billingPeriod: period,
    amount: terms.cycleAmount,
    currency: terms.currency,
    annualCommitmentEnd,
    startedAt: now,
    // Shopify only returns this URL when the charge is created (the 2026-04
    // AppSubscription node has no such field), so it is persisted here — it is
    // the merchant's only way to approve the pending plan change.
    confirmationUrl: created.confirmationUrl,
  })

  // The merchant keeps their CURRENT plan until Shopify confirms the new one,
  // so the local plan/period fields are only written when the change is
  // approved (see reconcileShopifySubscription / the app_subscriptions webhook).
  const keepExistingPlan = existingSub?.provider === 'shopify' && existingSub.status === 'active'

  await prisma.subscription.upsert({
    where: { userId },
    update: {
      provider: 'shopify',
      shopDomain: store.domain,
      ...(keepExistingPlan
        ? {}
        : {
            status: 'pending',
            currentPeriodStart: now,
            currentPeriodEnd: new Date(now.getTime() + periodMs),
          }),
      ...pending,
    },
    create: {
      userId,
      customerId: `shopify_${userId}`,
      provider: 'shopify',
      plan: 'free',
      status: 'pending',
      shopDomain: store.domain,
      currentPeriodStart: now,
      currentPeriodEnd: new Date(now.getTime() + periodMs),
      ...pending,
    },
  })

  await track({
    name: 'cartgain_billing_started',
    userId,
    properties: {
      plan: planId,
      period,
      provider: 'shopify',
      currency: terms.currency,
      amount: terms.cycleAmount,
      committedTotal: terms.committedTotal,
      planChange: keepExistingPlan,
    },
  })

  return NextResponse.json({
    provider: 'shopify',
    confirmationUrl: created.confirmationUrl,
    planChange: keepExistingPlan,
  })
}
