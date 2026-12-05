import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { checkRateLimit } from '@/lib/rate-limit'
import { getAuthContext, unauthorizedResponse } from '@/lib/embedded-auth'
import {
  resolveShopifyStoreForUser,
  resolveShopifyStoreForDomain,
} from '@/lib/shopify-billing/service'
import {
  cancelShopifySubscription,
  getShopifySubscriptionById,
} from '@/lib/shopify-billing/subscriptions'
import { clearPendingChangeData } from '@/lib/shopify-billing/plan-change'

export const dynamic = 'force-dynamic'

/**
 * Withdraw a Shopify plan change that is still waiting for approval.
 *
 * Shopify requires merchants to be able to change (and undo) their plan
 * without contacting support (App Store requirement 1.2.3). The current plan
 * and every service keep running while a change is pending, so this endpoint
 * only ever touches the PENDING charge:
 *
 *   • the pending app subscription is cancelled at Shopify, so it can never be
 *     approved later and start charging the merchant,
 *   • the local pending state is cleared only after Shopify confirms the
 *     cancellation, so we never claim "cancelled" while the charge is alive.
 *
 * The active plan, the current charge and the usage meters are untouched.
 */
export async function POST(req: NextRequest) {
  try {
    const rate = await checkRateLimit('shopify-cancel-pending-change', {
      maxAttempts: 10,
      windowMs: 5 * 60 * 1000,
    })
    if (!rate.success) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again in a moment.' },
        { status: 429 },
      )
    }

    const auth = await getAuthContext(req)
    if (!auth?.user?.id || auth.type === 'url-shop') {
      return unauthorizedResponse()
    }
    const userId = auth.user.id

    const body = await req.json().catch(() => ({}))
    const shopDomain = typeof body?.shopDomain === 'string' ? body.shopDomain : null

    const store = shopDomain
      ? await resolveShopifyStoreForDomain(userId, shopDomain)
      : (auth.store?.id ? await resolveShopifyStoreForUser(userId, auth.store.id) : await resolveShopifyStoreForUser(userId))
    if (!store) {
      return NextResponse.json(
        { error: 'Could not reach your connected Shopify store. Please reconnect it and try again.' },
        { status: 404 },
      )
    }

    const subscription = await prisma.subscription.findFirst({
      where: { userId, shopDomain: store.domain },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        pendingShopifySubscriptionId: true,
        plan: true,
        status: true,
      },
    })
    if (!subscription) {
      return NextResponse.json({ error: 'No subscription found' }, { status: 404 })
    }

    const pendingId = subscription.pendingShopifySubscriptionId
    if (!pendingId) {
      return NextResponse.json(
        { error: 'There is no plan change waiting for approval.' },
        { status: 400 },
      )
    }

    // If Shopify already killed the charge (declined/expired/cancelled or gone)
    // we only have to clear our local state — no gateway call needed. An
    // UNCERTAIN answer is not a confirmation, so we still ask Shopify to cancel
    // the charge and only clear locally once Shopify confirms it.
    const lookup = await getShopifySubscriptionById(store, pendingId).catch(() => null)
    const rawStatus = lookup?.subscription?.rawStatus ?? null
    const confirmedDead =
      lookup != null &&
      (lookup.missing === true ||
        (rawStatus != null && ['DECLINED', 'EXPIRED', 'CANCELLED'].includes(rawStatus)))

    if (!confirmedDead) {
      const cancelled = await cancelShopifySubscription(store, pendingId)
      if (!cancelled) {
        return NextResponse.json(
          {
            error:
              'Shopify could not cancel that pending plan change yet. Please decline it in Shopify, or try again in a moment.',
            code: 'PLAN_CHANGE_CANCEL_FAILED',
          },
          { status: 409 },
        )
      }
    }

    await prisma.subscription.update({
      where: { id: subscription.id },
      data: clearPendingChangeData(),
    })

    return NextResponse.json({
      success: true,
      message: 'Pending plan change cancelled. Your current plan is unchanged.',
      plan: subscription.plan,
      status: subscription.status,
    })
  } catch (error) {
    console.error('[BILLING] cancel pending plan change failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
