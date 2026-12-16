'use client'

import { useEffect, useState, useRef } from 'react'
import { Check, Shield, Percent, Zap, FileText, Download, ToggleLeft, Mail, MessageSquare } from 'lucide-react'
import { PLANS, FREE_CARTS_THRESHOLD } from '@/lib/plan-constants'
import { shopifySessionFetch } from '@/lib/shopify-session-fetch'
import { subscriptionStatusApiPath } from '@/lib/shopify-billing/return-url'

type SubscriptionData = {
  id: string
  plan: string
  status: string
  provider?: string
  shopDomain?: string | null
  storeId?: string | null
  platform?: string | null
  billingKind?: 'shopify' | 'razorpay'
  currentPeriodStart?: string
  billingPeriod?: string | null
  billingAmount?: number | null
  billingCurrency?: string | null
  annualCommitmentEnd?: string | null
  nextChargeAt?: string | null
  hasPendingChange?: boolean
  /** Shopify's approval page for the pending charge (Shopify only). */
  pendingChangeConfirmationUrl?: string | null
  /** Raw Shopify status of the pending charge (Shopify only). */
  pendingChangeStatus?: string | null
  /** A complimentary plan granted by us — paid access without a gateway charge. */
  manualGrant?: boolean
  cancelAtPeriodEnd?: boolean
  pendingPlanId?: string | null
  pendingBillingPeriod?: string | null
  pendingStartAt?: string | null
  pendingAuthorizedAt?: string | null
  nextBillingAt?: string | null
  amount?: number | null
  revenueShareAccrued: number
  revenueSharePaid: number
  currentPeriodEnd: string
  cartsUsedInPeriod: number
  cartsLimit: number
  overageEnabled: boolean
  overageMessages: number
  cartOverage?: number
  entitlement?: {
    effectivePlan: string
    isPaid: boolean
    isEntitled: boolean
    isExpired: boolean
    daysRemaining: number | null
    renewalDueSoon: boolean
  }
}

type BillingInfo = {
  provider: 'shopify' | 'razorpay'
  currency: string | null
  razorpayConfigured?: boolean
  razorpayMissingConfig?: string[]
  shopifyAvailable: boolean
  shopifyCurrency: string | null
  shopifyUnavailableReason: string | null
  shopifyTokenState?: 'ok' | 'refreshable' | 'expired' | 'missing' | null
  shopDomain: string | null
  legacyBilling?: boolean
  planOptions?: BillingOptions
  current?: {
    planId: string | null
    billingPeriod: string | null
    canChangePeriod: boolean
    changeBlockedReason: string | null
  }
  purchaseDisabledReason: string | null
}

type StoreData = {
  id: string
  name: string
  domain?: string | null
  platform?: string | null
  currency: string
  cartsRecovered?: number
}

type RecoveryMetrics = {
  cartsAbandoned: number
  messagesSent: number
  cartsRecovered: number
}

type InvoiceData = {
  id: string
  amount: number
  status: string
  periodStart: string
  periodEnd: string
  dueDate: string
  paidAt: string | null
  paymentLinkUrl?: string | null
  createdAt: string
}

type PlanOption = {
  available: boolean
  amount: number | null
  currency: string | null
  usageCap: number | null
  overage: { message: number; deal: number; cart: number } | null
  reason: string | null
  cycleAmount?: number | null
  committedTotal?: number | null
  billingModel?: 'monthly' | 'annual_commitment'
  cycleCount?: number | null
}

type BillingOptions = Record<string, Record<'monthly' | 'yearly', PlanOption | null>>

type PlanKey = keyof typeof PLANS

function loadRazorpayCheckout(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Checkout is unavailable'))
  if ((window as any).Razorpay) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Could not load Razorpay Checkout'))
    document.body.appendChild(script)
  })
}

export default function SubscriptionPage() {
  const [subscription, setSubscription] = useState<SubscriptionData | null>(null)
  const [store, setStore] = useState<StoreData | null>(null)
  const [invoices, setInvoices] = useState<InvoiceData[]>([])
  const [loading, setLoading] = useState(true)
  const [billing, setBilling] = useState<'monthly' | 'yearly'>('monthly')
  const [billingInfo, setBillingInfo] = useState<BillingInfo | null>(null)
  const [processing, setProcessing] = useState<string | null>(null)
  const [purchaseSuccess, setPurchaseSuccess] = useState<string | null>(null)
  const [monthlyRecoveredRevenue, setMonthlyRecoveredRevenue] = useState(0)
  const [recoveryMetrics, setRecoveryMetrics] = useState<RecoveryMetrics>({
    cartsAbandoned: 0,
    messagesSent: 0,
    cartsRecovered: 0,
  })
  const [cancelling, setCancelling] = useState(false)
  const [showCancelConfirm, setShowCancelConfirm] = useState(false)
  const [cancelError, setCancelError] = useState<string | null>(null)
  const [activeCampaigns, setActiveCampaigns] = useState(0)
  // A plan change that is already waiting for approval in Shopify. Shown as an
  // inline notice with Approve / Cancel actions instead of a dead-end alert.
  const [pendingChangeNotice, setPendingChangeNotice] = useState<string | null>(null)
  // Approval URL returned by the API when the banner state is stale.
  const [pendingApprovalOverride, setPendingApprovalOverride] = useState<string | null>(null)

  const abortFetchData = useRef<(() => void) | null>(null)
  const billingPeriodInitialized = useRef(false)
  const requestedPeriodApplied = useRef(false)
  // The period the merchant picked before signing up (?period=monthly|yearly).
  const [requestedPeriod, setRequestedPeriod] = useState<'monthly' | 'yearly' | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const period = new URLSearchParams(window.location.search).get('period')
    if (period === 'monthly' || period === 'yearly') setRequestedPeriod(period)
  }, [])

  const isRazorpayBilling = billingInfo?.provider === 'razorpay'
  const displayCurrency = isRazorpayBilling ? 'INR' : billingInfo?.currency ?? 'INR'
  const isUsd = displayCurrency === 'USD'
  const formatMoney = (amount: number) =>
    new Intl.NumberFormat(displayCurrency === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency',
      currency: displayCurrency,
      minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
      maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    }).format(amount)
  // Prices come only from server-authoritative billing options. The client never
  // converts INR plan numbers into USD/EUR/other currencies.
  const planOptionFor = (planId: string, period: 'monthly' | 'yearly') =>
    billingInfo?.planOptions?.[planId]?.[period] ?? null
  const planPrice = (plan: (typeof PLANS)[keyof typeof PLANS], period: 'monthly' | 'yearly') => {
    const option = planOptionFor(plan.id, period)
    return option?.available && option.amount != null ? option.amount : null
  }
  const planOverage = (plan: (typeof PLANS)[keyof typeof PLANS]) => {
    const option = planOptionFor(plan.id, billing)
    return option?.overage ?? null
  }
  const planUsageCap = (plan: (typeof PLANS)[keyof typeof PLANS]) => {
    const option = planOptionFor(plan.id, billing)
    return option?.usageCap ?? null
  }
  const recoveryEstimate = (plan: (typeof PLANS)[keyof typeof PLANS]) => {
    const scale = isUsd ? 1 / 83 : 1
    return {
      min: Math.round(plan.estimatedRecovery.min * scale),
      max: Math.round(plan.estimatedRecovery.max * scale),
    }
  }

  const fetchData = async () => {
    const controller = new AbortController()
    abortFetchData.current = () => controller.abort()
    try {
      const subscriptionUrl = subscriptionStatusApiPath(window.location.search)
      const [subRes, overviewRes] = await Promise.all([
        shopifySessionFetch(subscriptionUrl, { signal: controller.signal }),
        shopifySessionFetch('/api/analytics/overview', { signal: controller.signal }),
      ])

      if (subRes.ok) {
        const subData = await subRes.json()
        setSubscription(subData.subscription)
        setStore(subData.store)
        setInvoices(subData.invoices || [])
        setActiveCampaigns(subData.meta?.activeCampaigns ?? 0)
        setBillingInfo(subData.billing ?? null)
      }

      if (overviewRes.ok) {
        const overviewData = await overviewRes.json()
        const current = overviewData?.current?.overview
        if (current) {
          setMonthlyRecoveredRevenue(current.netRevenue ?? current.revenueRecovered ?? 0)
          setRecoveryMetrics({
            cartsAbandoned: current.cartsAbandoned ?? 0,
            messagesSent: current.messagesSent ?? 0,
            cartsRecovered: current.cartsRecovered ?? 0,
          })
        }
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      console.error('Failed to load subscription data', err)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    fetchData()
    return () => abortFetchData.current?.()
  }, [])

  // Use the server-authoritative billing period instead of guessing from the
  // period length. This lets monthly <-> yearly show the right toggle.
  useEffect(() => {
    if (billingPeriodInitialized.current) return
    const period = billingInfo?.current?.billingPeriod
    if (period === 'monthly' || period === 'yearly') {
      setBilling(period)
      billingPeriodInitialized.current = true
    }
  }, [billingInfo, billingInfo?.current?.billingPeriod])

  // A merchant who picked a period on the public pricing page arrives with
  // ?period=monthly|yearly. That intent wins until the server reports the
  // period of an ACTIVE subscription (then the live subscription wins).
  useEffect(() => {
    if (requestedPeriodApplied.current) return
    if (!requestedPeriod) return
    if (billingInfo?.current?.billingPeriod && subscription?.entitlement?.isPaid) return
    setBilling(requestedPeriod)
    requestedPeriodApplied.current = true
  }, [requestedPeriod, billingInfo, subscription])

  const PAID_PLANS = Object.values(PLANS).filter(p => p.price > 0).map(p => p.id)
  // Legacy plan ids (e.g. the old Starter tier) resolve to their closest unified tier
  const LEGACY_PLAN_MAP: Record<string, string> = { starter: 'growth' }
  const currentPlanId = subscription?.plan
    ? (LEGACY_PLAN_MAP[subscription.plan] ?? subscription.plan)
    : 'free'
  const entitlement = subscription?.entitlement
  const isPaidUser = entitlement
    ? entitlement.isPaid
    : !!(subscription && PAID_PLANS.includes(currentPlanId) && subscription.status === 'active')
  const isExpired = entitlement?.isExpired ?? false
  const renewalDueSoon = entitlement?.renewalDueSoon ?? false
  const isFreeUser = !isPaidUser

  const currentPlanKey = isPaidUser
    ? (currentPlanId as PlanKey)
    : null
  const normalizedKey = currentPlanKey
    ? (Object.keys(PLANS).find(k => PLANS[k].id === currentPlanKey) as PlanKey)
    : null
  const currentPlan = normalizedKey ? PLANS[normalizedKey] : null

  const pendingPlanKey = subscription?.pendingPlanId
    ? (Object.keys(PLANS).find(k => PLANS[k].id === subscription.pendingPlanId) as PlanKey | undefined)
    : undefined
  const hasPendingPlanChange = !!subscription?.pendingPlanId || !!subscription?.hasPendingChange
  const pendingPlan = pendingPlanKey ? PLANS[pendingPlanKey] : (subscription?.status === 'pending' ? currentPlan : null)
  // Shopify approves a replacement charge in the Shopify admin, so there is
  // nothing to "authorize" from our side — the merchant just needs to approve.
  const isShopifyPendingChange = !!subscription?.hasPendingChange
  // Shopify's own approval page for the pending charge, so the merchant can
  // finish the change from here instead of hunting for it.
  const pendingApprovalUrl = subscription?.pendingChangeConfirmationUrl || pendingApprovalOverride || null
  const annualCommitmentEnd = subscription?.annualCommitmentEnd ? new Date(subscription.annualCommitmentEnd) : null
  const annualCommitmentDaysLeft = annualCommitmentEnd
    ? Math.max(0, Math.ceil((annualCommitmentEnd.getTime() - Date.now()) / 86400000))
    : null
  const nextChargeAt = subscription?.nextChargeAt ? new Date(subscription.nextChargeAt) : null
  const currentCycleAmount = subscription?.billingAmount ?? null

  const cartsUsed = subscription?.cartsUsedInPeriod ?? 0
  const recoveredCarts = recoveryMetrics.cartsRecovered || store?.cartsRecovered || 0
  const freeCartsRemaining = Math.max(0, FREE_CARTS_THRESHOLD - cartsUsed)
  const revShareCarts = Math.max(0, recoveredCarts - FREE_CARTS_THRESHOLD)
  const avgCartValue = monthlyRecoveredRevenue > 0 && recoveredCarts > 0 ? Math.round(monthlyRecoveredRevenue / recoveredCarts) : 1000
  const revSharePercent = currentPlan ? currentPlan.revSharePercent : 0
  const estimatedRevShare = revShareCarts * avgCartValue * (revSharePercent / 100)

  const handleCancelSubscription = async () => {
    setCancelling(true)
    setCancelError(null)
    try {
      const res = await shopifySessionFetch(
        isRazorpayBilling ? '/api/billing/razorpay/cancel' : '/api/subscription/cancel',
        { method: 'POST', headers: isRazorpayBilling ? { 'Content-Type': 'application/json' } : undefined, body: isRazorpayBilling ? JSON.stringify({ storeId: store?.id }) : undefined },
      )
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to cancel')
      setShowCancelConfirm(false)
      setPurchaseSuccess('Free')
      setTimeout(() => { fetchData() }, 2000)
    } catch (error) {
      setCancelError(error instanceof Error ? error.message : 'Failed to cancel')
    } finally {
      setCancelling(false)
    }
  }

  const handleCancelPendingChange = async () => {
    setCancelling(true)
    setCancelError(null)
    try {
      const res = await shopifySessionFetch('/api/billing/shopify/cancel-pending-change', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shopDomain: store?.domain }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to cancel the plan change')
      setPurchaseSuccess('your current plan')
      setTimeout(() => { fetchData() }, 1500)
    } catch (error) {
      setCancelError(error instanceof Error ? error.message : 'Failed to cancel the plan change')
    } finally {
      setCancelling(false)
    }
  }

  const handlePurchase = async (planKey: PlanKey) => {
    setProcessing(planKey)

    try {
      const plan = PLANS[planKey]
      if (!plan || plan.price === 0) return

      if (isRazorpayBilling) {
        const res = await shopifySessionFetch('/api/billing/razorpay/create-subscription', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ plan: plan.id, period: billing, storeId: store?.id }),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || 'Failed to create subscription')
        if (!data.keyId || !data.subscriptionId) {
          throw new Error('Razorpay did not return a checkout session.')
        }

        let scheduledMessage: string | null = null
        await loadRazorpayCheckout()
        await new Promise<void>((resolve, reject) => {
          const checkout = new (window as any).Razorpay({
            key: data.keyId,
            subscription_id: data.subscriptionId,
            name: data.name,
            description: data.description,
            prefill: data.prefill,
            theme: { color: '#22d3ee' },
            handler: async (response: any) => {
              try {
                const verifyRes = await shopifySessionFetch('/api/billing/razorpay/verify', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    subscriptionId: data.subscriptionId,
                    paymentId: response.razorpay_payment_id,
                    signature: response.razorpay_signature,
                    storeId: store?.id,
                  }),
                })
                const verifyData = await verifyRes.json()
                if (!verifyRes.ok) throw new Error(verifyData.error || 'Payment verification failed')
                if (verifyData.status === 'scheduled') {
                  const startsOn = verifyData.effectiveAt || data.effectiveAt
                  scheduledMessage = startsOn
                    ? `${plan.name} authorized — starts ${new Date(startsOn).toLocaleDateString('en-IN')}`
                    : `${plan.name} authorized`
                }
                resolve()
              } catch (error) {
                reject(error)
              }
            },
            modal: { ondismiss: () => reject(new Error('Checkout was closed before payment')) },
          })
          checkout.open()
        })
        setPurchaseSuccess(scheduledMessage || plan.name)
        setTimeout(() => { fetchData() }, 1500)
        return
      }

      const res = await shopifySessionFetch('/api/payment/create-subscription', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: plan.id, period: billing }),
      })

      const data = await res.json()
      if (!res.ok) {
        // A plan change that is already waiting for approval is not a failure:
        // show the pending banner (with Approve / Cancel) instead of an alert
        // that leaves the merchant with no way forward.
        if (data?.code === 'PLAN_CHANGE_PENDING') {
          setPendingChangeNotice(
            data.pendingConfirmationUrl
              ? 'A plan change is already waiting for your approval in Shopify. Approve it or cancel it below.'
              : 'A plan change is already waiting for your approval in Shopify. Cancel it below to choose a different plan.',
          )
          if (data.pendingConfirmationUrl) setPendingApprovalOverride(data.pendingConfirmationUrl)
          await fetchData()
          return
        }
        throw new Error(data.error || 'Failed to create subscription')
      }

      // Shopify hosts the approval page and handles the charge. Break out of
      // the Shopify-admin iframe and send the top window there; on return the
      // ?billing=success reconcile syncs the local plan.
      if (data.provider !== 'shopify' || !data.confirmationUrl) {
        throw new Error('Shopify did not return an approval URL.')
      }
      const top = (window.top || window) as Window
      top.location.href = data.confirmationUrl
    } catch (error) {
      console.error('Billing error:', error)
      const msg = error instanceof Error ? error.message : 'Please try again.'
      alert(`Billing could not start. ${msg}`)
    } finally {
      setProcessing(null)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-blue-300/80 text-sm">Loading subscription...</div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Success Overlay */}
      {purchaseSuccess && (
        <div className="bg-emerald-900/30 border border-emerald-500/40 rounded-xl p-6 backdrop-blur-sm text-center">
          <div className="text-4xl mb-3">🎉</div>
          <h2 className="text-xl font-bold text-white mb-2">Welcome to {purchaseSuccess}!</h2>
          <p className="text-sm text-emerald-300/80 mb-3">Your {isRazorpayBilling ? 'Razorpay' : 'Shopify'} billing update is confirmed. Recovery will continue without interruption.</p>
          <div className="w-8 h-8 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs text-blue-300/60 mt-3">Refreshing your plan details...</p>
        </div>
      )}

      {isRazorpayBilling && billingInfo?.razorpayConfigured === false && (
        <div className="bg-amber-900/20 border border-amber-500/30 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-amber-200">Razorpay billing is not configured</h2>
          <p className="text-xs text-blue-300/70 mt-1">
            Missing environment variables: {(billingInfo.razorpayMissingConfig || []).join(', ') || 'unknown'}.
            Checkout is disabled until these are set in Vercel.
          </p>
        </div>
      )}

      {hasPendingPlanChange && pendingPlanKey && (
        <div className="bg-cyan-900/20 border border-cyan-500/30 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-cyan-200">
              {isShopifyPendingChange
                ? `Approve your ${pendingPlan?.name ?? 'new plan'} change in Shopify`
                : subscription?.pendingAuthorizedAt
                  ? `${pendingPlan?.name ?? 'Your new plan'} is authorized`
                  : `Finish setting up ${pendingPlan?.name ?? 'your new plan'}`}
            </h2>
            <p className="text-xs text-blue-300/70 mt-1">
              {isShopifyPendingChange
                ? `Your current plan and all of its services keep running until you approve the new charge in Shopify. ${subscription?.pendingBillingPeriod === 'yearly' ? 'The annual plan is billed every 30 days at the committed annual rate.' : 'Nothing changes until the new charge is approved.'}`
                : subscription?.pendingStartAt
                  ? `Your current plan stays active until ${new Date(subscription.pendingStartAt).toLocaleDateString('en-IN')}. `
                  : 'Your current plan stays active until the new plan is charged. '}
              {!isShopifyPendingChange && (subscription?.pendingAuthorizedAt
                ? 'No further action is needed.'
                : 'Open Razorpay Checkout once to authorize the scheduled change; no charge is taken now.')}
              {isShopifyPendingChange && !pendingApprovalUrl && (
                <span className="block mt-1 text-amber-200/90">
                  The approval link for this charge is no longer available — cancel it to choose a different plan.
                </span>
              )}
            </p>
          </div>
          {!isShopifyPendingChange && !subscription?.pendingAuthorizedAt && (
            <button
              onClick={() => handlePurchase(pendingPlanKey)}
              disabled={processing !== null || billingInfo?.razorpayConfigured === false}
              className="w-full px-5 py-2 rounded-lg text-xs font-medium sm:w-auto sm:whitespace-nowrap bg-gradient-to-r from-cyan-500 to-blue-500 text-white disabled:opacity-50 disabled:cursor-wait"
            >
              {processing === pendingPlanKey ? 'Opening checkout...' : 'Authorize plan change'}
            </button>
          )}
          {isShopifyPendingChange && (
            <div className="flex flex-col sm:flex-row gap-2">
              {pendingApprovalUrl && (
                <button
                  onClick={() => {
                    const top = (window.top || window) as Window
                    top.location.href = pendingApprovalUrl
                  }}
                  disabled={processing !== null}
                  className="w-full px-5 py-2 rounded-lg text-xs font-medium sm:w-auto sm:whitespace-nowrap bg-gradient-to-r from-cyan-500 to-blue-500 text-white disabled:opacity-50 disabled:cursor-wait"
                >
                  Approve in Shopify
                </button>
              )}
              <button
                onClick={handleCancelPendingChange}
                disabled={cancelling}
                className="w-full px-5 py-2 rounded-lg text-xs font-medium sm:w-auto sm:whitespace-nowrap bg-slate-700 text-blue-200 hover:bg-slate-600 transition disabled:opacity-50 disabled:cursor-wait"
              >
                {cancelling ? 'Cancelling...' : 'Cancel this change'}
              </button>
            </div>
          )}
        </div>
      )}

      <div>
        <h1 className="text-2xl font-bold text-white">Subscription</h1>
        <p className="text-blue-300/80 mt-1 text-sm">Choose a plan that fits your store size</p>
      </div>

      {isExpired && (
        <div className="bg-red-900/30 border border-red-500/40 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-red-200">Your paid plan has expired</h2>
          <p className="text-xs text-blue-300/70 mt-1">
            Paid features are paused and the account is running on the Free allowance. Renew below to restore your plan.
          </p>
        </div>
      )}

      {!isExpired && renewalDueSoon && !subscription?.manualGrant && entitlement?.daysRemaining != null && (
        <div className="bg-amber-900/20 border border-amber-500/30 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-amber-200">
            {isRazorpayBilling
              ? `Renewal due in ${entitlement.daysRemaining} day${entitlement.daysRemaining === 1 ? '' : 's'}`
              : `Next Shopify charge in ${entitlement.daysRemaining} day${entitlement.daysRemaining === 1 ? '' : 's'}`}
          </h2>
          <p className="text-xs text-blue-300/70 mt-1">
            {isRazorpayBilling
              ? 'Razorpay will charge the payment method on file when the subscription renews.'
              : `Shopify will charge the payment method on file for your store${currentCycleAmount ? ` (${formatMoney(currentCycleAmount)})` : ''}.`}{' '}
            Change your plan below before renewal if needed.
          </p>
        </div>
      )}

      {!isExpired && annualCommitmentDaysLeft != null && annualCommitmentDaysLeft <= 14 && (
        <div className="bg-amber-900/20 border border-amber-500/30 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-amber-200">
            Your committed annual rate ends in {annualCommitmentDaysLeft} day{annualCommitmentDaysLeft === 1 ? '' : 's'}
          </h2>
          <p className="text-xs text-blue-300/70 mt-1">
            {annualCommitmentEnd
              ? `Until ${annualCommitmentEnd.toLocaleDateString('en-IN')} you keep the annual price you signed up for. `
              : ''}
            After that your plan continues at the standard monthly price. Nothing changes automatically &mdash; you stay on the same plan and the same services.
          </p>
        </div>
      )}

      {!isRazorpayBilling && billingInfo?.shopifyUnavailableReason === 'reconnect_required' && (
        <div className="bg-amber-900/20 border border-amber-500/30 rounded-xl p-5 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-amber-200">Reconnect Shopify to manage billing</h2>
            <p className="text-xs text-blue-300/70 mt-1">
              Your Shopify access token has expired. Reconnect the store, then choose a plan again.
            </p>
          </div>
          <a
            href="/dashboard/integrations"
            className="w-full px-4 py-2 rounded-lg text-center text-xs font-medium sm:w-auto sm:whitespace-nowrap bg-gradient-to-r from-amber-500 to-orange-500 text-white"
          >
            Open Integrations
          </a>
        </div>
      )}

      {!isRazorpayBilling && billingInfo?.legacyBilling && (
        <div className="bg-amber-900/20 border border-amber-500/30 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-amber-200">Move this plan to Shopify billing</h2>
          <p className="text-xs text-blue-300/70 mt-1">
            This subscription was created before CartGain moved to Shopify Billing. Choose a plan below to switch;
            we cancel the old subscription before Shopify asks for approval.
          </p>
        </div>
      )}

      {/* Current Plan + Revenue Share Meter */}
      <div className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-6 backdrop-blur-sm">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center space-x-4">
            <div className="w-12 h-12 bg-gradient-to-br from-cyan-500 to-blue-600 rounded-xl flex items-center justify-center">
              <Shield className="w-6 h-6 text-white" />
            </div>
            <div>
              {isPaidUser && currentPlan ? (
                <>
                  <h2 className="text-lg font-semibold text-white">{currentPlan.name}</h2>
                  <p className="text-sm text-blue-300/60">
                    {subscription?.manualGrant ? (
                      'Complimentary plan — granted by CartGain, so no Shopify charge is created.'
                    ) : (() => {
                      const option = planOptionFor(currentPlan.id, billing)
                      if (!option?.available || option.amount == null) return 'Billing unavailable'
                      const cycle = currentCycleAmount ?? option.amount
                      const periodLabel = billing === 'yearly' ? 'per 30 days' : 'per 30 days'
                      const total = option.committedTotal
                      const priceLine = billing === 'yearly'
                        ? `${formatMoney(cycle)}/${periodLabel}${total ? ` · ${formatMoney(total)} committed for 12 months` : ''}`
                        : `${formatMoney(cycle)}/${periodLabel}`
                      const nextChargeText = nextChargeAt
                        ? ` · next charge ${nextChargeAt.toLocaleDateString('en-IN')}`
                        : subscription?.currentPeriodEnd
                          ? ` · ${isExpired ? 'Ended' : isRazorpayBilling ? 'Renews' : 'Next charge'} ${new Date(subscription.currentPeriodEnd).toLocaleDateString('en-IN')}`
                          : ''
                      return `${priceLine}${nextChargeText}`
                    })()}
                  </p>
                </>
              ) : isExpired ? (
                <>
                  <h2 className="text-lg font-semibold text-white">{currentPlan?.name ?? currentPlanId} — expired</h2>
                  <p className="text-sm text-blue-300/60">
                    {freeCartsRemaining > 0
                      ? `Running on Free: ${freeCartsRemaining} carts remaining`
                      : 'Free allowance exhausted — renew to continue'}
                  </p>
                </>
              ) : (
                <>
                  <h2 className="text-lg font-semibold text-white">Free Trial</h2>
                  <p className="text-sm text-blue-300/60">
                    {freeCartsRemaining > 0
                      ? `${freeCartsRemaining} of ${FREE_CARTS_THRESHOLD} free carts remaining`
                      : 'Free carts exhausted — pick a plan to continue'}
                  </p>
                </>
              )}
            </div>
          </div>
          <span className={`px-3 py-1 rounded-full text-sm font-medium border ${
            isExpired
              ? 'bg-red-600/30 text-red-300 border-red-500/40'
              : isPaidUser
                ? 'bg-emerald-600/40 text-emerald-300 border-emerald-500/40'
                : 'bg-amber-600/40 text-amber-300 border-amber-500/40'
          }`}>
            {isExpired ? 'Expired' : isPaidUser ? 'Active' : freeCartsRemaining > 0 ? 'Trial' : 'Trial Exhausted'}
          </span>
        </div>

        {/* Free Carts Progress (free users only) */}
        {!isPaidUser && (
          <div className="bg-slate-700/40 border border-blue-700/30 rounded-lg p-5 mb-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center space-x-2">
                <Zap className="w-4 h-4 text-amber-400" />
                <p className="text-sm text-blue-300/80 font-medium">Free Recovery Trial</p>
              </div>
              <p className="text-sm text-blue-300/60">
                {Math.min(cartsUsed, FREE_CARTS_THRESHOLD)} / {FREE_CARTS_THRESHOLD} carts messaged
              </p>
            </div>
            <div className="w-full bg-slate-600/50 rounded-full h-3 mb-1">
              <div
                className="bg-gradient-to-r from-amber-500 to-orange-500 rounded-full h-3 transition-all duration-500"
                style={{ width: `${Math.min((cartsUsed / FREE_CARTS_THRESHOLD) * 100, 100)}%` }}
              />
            </div>
            <p className="text-xs text-blue-300/60 mt-2">
              {freeCartsRemaining > 0
                ? `${freeCartsRemaining} more carts you can message at 0% revenue share`
                : `Free messaging allowance used. Revenue share is now active on recovered revenue.`}
            </p>
          </div>
        )}

        {/* Recovery numbers on the free plan — each counted separately, never combined */}
        {!isPaidUser && (
          <div className="bg-slate-700/30 border border-blue-700/30 rounded-lg p-5 mb-4">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold text-blue-200">Recovery at a glance</h3>
              <span className="text-xs text-blue-300/60">Last 30 days · counted separately</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-slate-800/50 rounded-lg p-4">
                <p className="text-xs text-blue-300/70">Carts Abandoned</p>
                <p className="text-2xl font-bold text-white mt-1">{recoveryMetrics.cartsAbandoned.toLocaleString('en-IN')}</p>
              </div>
              <div className="bg-slate-800/50 rounded-lg p-4">
                <p className="text-xs text-blue-300/70">Cart Messages Sent</p>
                <p className="text-2xl font-bold text-cyan-300 mt-1">{recoveryMetrics.messagesSent.toLocaleString('en-IN')}</p>
              </div>
              <div className="bg-slate-800/50 rounded-lg p-4">
                <p className="text-xs text-blue-300/70">Carts Recovered</p>
                <p className="text-2xl font-bold text-emerald-400 mt-1">{recoveryMetrics.cartsRecovered.toLocaleString('en-IN')}</p>
              </div>
            </div>
            <p className="text-xs text-blue-300/60 mt-3">
              Abandoned carts, messages sent and recovered carts are three independent counts — a shopper can get several messages before recovering, so these numbers are not added together.
            </p>
          </div>
        )}

        {/* Plan Usage (paid users only) */}
        {isPaidUser && currentPlan && (
          <div className="bg-slate-700/40 border border-blue-700/30 rounded-lg p-5 mb-4 space-y-4">
            {/* Carts */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center space-x-2">
                  <Zap className="w-4 h-4 text-cyan-400" />
                  <p className="text-sm text-blue-300/80 font-medium">Monthly Cart Usage</p>
                </div>
                <p className="text-sm text-blue-300/60">
                  {cartsUsed.toLocaleString('en-IN')} / {currentPlan.maxCarts === Infinity ? 'Unlimited' : currentPlan.maxCarts.toLocaleString('en-IN')}
                </p>
              </div>
              {currentPlan.maxCarts < Infinity && (
                <div className="w-full bg-slate-600/50 rounded-full h-2">
                  <div
                    className="bg-gradient-to-r from-cyan-500 to-blue-500 rounded-full h-2 transition-all duration-500"
                    style={{ width: `${Math.min((cartsUsed / currentPlan.maxCarts) * 100, 100)}%` }}
                  />
                </div>
              )}
            </div>

            {/* Campaigns */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center space-x-2">
                  <MessageSquare className="w-4 h-4 text-violet-400" />
                  <p className="text-sm text-blue-300/80 font-medium">Active Campaigns</p>
                </div>
                <p className="text-sm text-blue-300/60">
                  {activeCampaigns} / {currentPlan.maxCampaigns === Infinity ? 'Unlimited' : currentPlan.maxCampaigns}
                </p>
              </div>
              {currentPlan.maxCampaigns < Infinity && (
                <div className="w-full bg-slate-600/50 rounded-full h-2">
                  <div
                    className="bg-gradient-to-r from-violet-500 to-purple-500 rounded-full h-2 transition-all duration-500"
                    style={{ width: `${Math.min((activeCampaigns / currentPlan.maxCampaigns) * 100, 100)}%` }}
                  />
                </div>
              )}
            </div>

            {/* Per-customer message limits */}
            <div>
              <p className="text-xs text-blue-300/80 font-medium mb-2">Per-customer message limits</p>
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-slate-800/50 rounded-lg p-3 text-center">
                  <Mail className="w-4 h-4 text-blue-400 mx-auto mb-1" />
                  <p className="text-xs text-blue-300/60">Email</p>
                  <p className="text-sm font-semibold text-white">{currentPlan.maxMessagesPerCustomer.email === Infinity ? '∞' : currentPlan.maxMessagesPerCustomer.email}</p>
                </div>
                <div className="bg-slate-800/50 rounded-lg p-3 text-center">
                  <MessageSquare className="w-4 h-4 text-emerald-400 mx-auto mb-1" />
                  <p className="text-xs text-blue-300/60">WhatsApp</p>
                  <p className="text-sm font-semibold text-white">{currentPlan.maxMessagesPerCustomer.whatsapp === Infinity ? '∞' : currentPlan.maxMessagesPerCustomer.whatsapp}</p>
                </div>
              </div>
            </div>

            <p className="text-xs text-blue-300/60 mt-2">{currentPlan.revSharePercent}% revenue share on recovered revenue</p>
          </div>
        )}

        {/* Stats — each recovery metric is a separate count, never merged */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
          <div className="bg-slate-700/30 rounded-lg p-4">
            <p className="text-xs text-blue-300/60">Carts Abandoned</p>
            <p className="text-xl font-bold text-white mt-1">{recoveryMetrics.cartsAbandoned.toLocaleString('en-IN')}</p>
          </div>
          <div className="bg-slate-700/30 rounded-lg p-4">
            <p className="text-xs text-blue-300/60">Cart Messages Sent</p>
            <p className="text-xl font-bold text-cyan-300 mt-1">{recoveryMetrics.messagesSent.toLocaleString('en-IN')}</p>
          </div>
          <div className="bg-slate-700/30 rounded-lg p-4">
            <p className="text-xs text-blue-300/60">Carts Recovered</p>
            <p className="text-xl font-bold text-emerald-400 mt-1">{recoveryMetrics.cartsRecovered.toLocaleString('en-IN')}</p>
          </div>
          <div className="bg-slate-700/30 rounded-lg p-4">
            <p className="text-xs text-blue-300/60">Revenue Recovered</p>
            <p className="text-xl font-bold text-emerald-400 mt-1">{formatMoney(monthlyRecoveredRevenue)}</p>
          </div>
          <div className="bg-slate-700/30 rounded-lg p-4">
            <p className="text-xs text-blue-300/60">Rev Share Carts</p>
            <p className="text-xl font-bold text-white mt-1">{revShareCarts.toLocaleString('en-IN')}</p>
          </div>
          <div className="bg-slate-700/30 rounded-lg p-4">
            <p className="text-xs text-blue-300/60">Rev Share Accrued</p>
            <p className="text-xl font-bold text-cyan-400 mt-1">{formatMoney(Math.round(subscription?.revenueShareAccrued ?? estimatedRevShare))}</p>
          </div>
        </div>
      </div>

      {/* Usage Warning (paid users only) */}
      {isPaidUser && currentPlan && currentPlan.maxCarts < Infinity && cartsUsed > 0 && (
        (() => {
          const usagePercent = Math.min(100, (cartsUsed / currentPlan.maxCarts) * 100)
          if (usagePercent < 60) return null

          const nextPlan = Object.values(PLANS).find(p => p.price > currentPlan.price && p.id !== 'enterprise')
          const isUrgent = usagePercent >= 90

          return (
            <div className={`rounded-xl p-5 border backdrop-blur-sm ${
              isUrgent
                ? 'bg-red-900/20 border-red-500/40'
                : 'bg-amber-900/20 border-amber-500/40'
            }`}>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-white mb-1">
                    {isUrgent ? 'Plan limit nearly reached' : 'Approaching plan limit'}
                  </h3>
                  <p className="text-xs text-blue-300/70">
                    Carts processed: {cartsUsed.toLocaleString('en-IN')} of {currentPlan.maxCarts.toLocaleString('en-IN')} ({Math.round(usagePercent)}%).
                    {nextPlan ? ` Upgrade to ${nextPlan.name} to keep recovering without interruption.` : ''}
                  </p>
                  {pendingChangeNotice && (
                    <p className="text-xs text-amber-200/90 mt-2">{pendingChangeNotice}</p>
                  )}
                </div>
                {nextPlan && (
                  <button
                    onClick={() => {
                      const nextKey = Object.keys(PLANS).find(k => PLANS[k].id === nextPlan.id) as PlanKey
                      handlePurchase(nextKey)
                    }}
                    disabled={processing !== null}
                    className={`px-4 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-all ${
                      isUrgent
                        ? 'bg-gradient-to-r from-red-500 to-orange-500 text-white hover:shadow-lg hover:shadow-red-500/50'
                        : 'bg-gradient-to-r from-amber-500 to-orange-500 text-white hover:shadow-lg hover:shadow-amber-500/50'
                    } ${processing ? 'opacity-50 cursor-wait' : ''}`}
                  >
                    Upgrade to {nextPlan.name}
                  </button>
                )}
              </div>
            </div>
          )
        })()
      )}

      {/* How Pricing Works */}
      <div className="bg-gradient-to-r from-slate-800/50 to-blue-900/30 border border-blue-700/30 rounded-xl p-6 backdrop-blur-sm">
        <div className="flex items-start space-x-4">
          <div className="w-10 h-10 bg-gradient-to-br from-amber-500 to-orange-600 rounded-xl flex items-center justify-center flex-shrink-0">
            <Percent className="w-5 h-5 text-white" />
          </div>
          <div>
            <h3 className="text-lg font-semibold text-white mb-2">Simple, transparent pricing</h3>
            <div className="space-y-2 text-sm text-blue-300/80">
              <p className="flex items-start space-x-2">
                <Check className="w-4 h-4 text-emerald-400 mt-0.5 flex-shrink-0" />
                <span>Pay a fixed monthly subscription based on your cart volume</span>
              </p>
              <p className="flex items-start space-x-2">
                <Check className="w-4 h-4 text-emerald-400 mt-0.5 flex-shrink-0" />
                <span>First <strong className="text-white">{FREE_CARTS_THRESHOLD} recovered carts</strong> — zero revenue share. We prove our value first.</span>
              </p>
              <p className="flex items-start space-x-2">
                <Check className="w-4 h-4 text-emerald-400 mt-0.5 flex-shrink-0" />
                <span>Revenue share: <strong className="text-white">{PLANS.GROWTH.revSharePercent}% Growth</strong> (capped at {formatMoney(planUsageCap(PLANS.GROWTH) ?? 0)}/mo) / <strong className="text-white">{PLANS.PRO.revSharePercent}% Pro</strong> (capped at {formatMoney(planUsageCap(PLANS.PRO) ?? 0)}/mo).</span>
              </p>
              <p className="flex items-start space-x-2">
                <Check className="w-4 h-4 text-emerald-400 mt-0.5 flex-shrink-0" />
                <span>Campaign limits: <strong className="text-white">{PLANS.FREE.maxCampaigns} Free</strong> / <strong className="text-white">{PLANS.GROWTH.maxCampaigns} Growth</strong> / <strong className="text-white">{PLANS.PRO.maxCampaigns} Pro</strong> active campaigns</span>
              </p>
              <p className="flex items-start space-x-2">
                <Check className="w-4 h-4 text-emerald-400 mt-0.5 flex-shrink-0" />
                <span>Per-customer message caps: <strong className="text-white">{PLANS.FREE.maxMessagesPerCustomer.email} email + {PLANS.FREE.maxMessagesPerCustomer.whatsapp} WhatsApp</strong> per customer on every plan. Beyond that, paid plans keep sending and bill overage automatically.</span>
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Overage Billing Section */}
      {isPaidUser && currentPlan && (
        <div className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-6 backdrop-blur-sm">
          <div className="flex items-center space-x-3 mb-4">
            <div className="w-10 h-10 bg-gradient-to-br from-amber-500 to-orange-600 rounded-xl flex items-center justify-center">
              <Percent className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-white">Overage Billing</h2>
              <p className="text-sm text-blue-300/60">
                Automatic. When a customer or your store goes past the plan&apos;s limits, we keep recovering and bill the extra usage on your next invoice.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="bg-slate-700/40 border border-amber-500/30 rounded-lg p-4">
              <p className="text-xs text-blue-300/80 font-medium mb-1">Overage messages this period</p>
              <p className="text-xl font-bold text-amber-400">{(subscription?.overageMessages ?? 0).toLocaleString('en-IN')}</p>
              <p className="text-xs text-blue-300/60 mt-1">Messages sent beyond the per-customer cap.</p>
            </div>
            <div className="bg-slate-700/40 border border-amber-500/30 rounded-lg p-4">
              <p className="text-xs text-blue-300/80 font-medium mb-1">Overage carts this period</p>
              <p className="text-xl font-bold text-amber-400">{(subscription?.cartOverage ?? 0).toLocaleString('en-IN')}</p>
              <p className="text-xs text-blue-300/60 mt-1">Carts recovered beyond your plan&apos;s cart allowance.</p>
            </div>
          </div>

          <p className="text-xs text-blue-300/60 mt-3">
            Overage is billed automatically on the next invoice — you never have to turn anything on.
          </p>
        </div>
      )}

      {/* Invoices Section */}
      {isPaidUser && (
        <div className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-6 backdrop-blur-sm">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 bg-gradient-to-br from-cyan-500 to-blue-600 rounded-xl flex items-center justify-center">
                <FileText className="w-5 h-5 text-white" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-white">Revenue Share & Invoices</h2>
                <p className="text-sm text-blue-300/60">
                  {subscription?.revenueShareAccrued && subscription.revenueShareAccrued > 0
                    ? `${formatMoney(Math.round(subscription.revenueShareAccrued))} accrued, ${formatMoney(Math.round(subscription.revenueSharePaid))} paid`
                    : 'No revenue share accrued yet'}
                </p>
              </div>
            </div>
          </div>

          <p className="text-xs text-blue-300/60 mb-4">
            {isRazorpayBilling
              ? 'Usage above your plan allowance is invoiced through Razorpay at the end of each billing period. Pay any pending invoice from the link below.'
              : 'Revenue share and overage are charged automatically through Shopify within the usage cap you approved. No separate payment is needed.'}
          </p>

          {invoices.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-blue-300/60 border-b border-blue-700/20">
                    <th className="pb-3 font-medium">Period</th>
                    <th className="pb-3 font-medium">Amount</th>
                    <th className="pb-3 font-medium">Status</th>
                    <th className="pb-3 font-medium">Due Date</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map(inv => (
                    <tr key={inv.id} className="border-b border-blue-700/10">
                      <td className="py-3 text-white">
                        {new Date(inv.periodStart).toLocaleDateString('en-IN')} - {new Date(inv.periodEnd).toLocaleDateString('en-IN')}
                      </td>
                      <td className="py-3 text-white font-medium">
                        {formatMoney(inv.amount)}
                        {isRazorpayBilling && inv.paymentLinkUrl && inv.status === 'pending' && (
                          <a href={inv.paymentLinkUrl} target="_blank" rel="noreferrer" className="block mt-1 text-xs text-cyan-300 hover:text-cyan-200 underline">
                            Pay invoice
                          </a>
                        )}
                      </td>
                      <td className="py-3">
                        <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                          inv.status === 'paid'
                            ? 'bg-emerald-600/30 text-emerald-300'
                            : inv.status === 'pending'
                            ? 'bg-amber-600/30 text-amber-300'
                            : 'bg-red-600/30 text-red-300'
                        }`}>
                          {inv.status.charAt(0).toUpperCase() + inv.status.slice(1)}
                        </span>
                      </td>
                      <td className="py-3 text-blue-300/80">{new Date(inv.dueDate).toLocaleDateString('en-IN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-blue-300/50 text-center py-6">No invoices yet. Revenue share invoices will appear here once accrued.</p>
          )}
        </div>
      )}

      {/* Cancel Subscription Confirmation */}
      {showCancelConfirm && (
        <div className="bg-slate-800/90 border border-red-500/40 rounded-xl p-6 backdrop-blur-sm">
          <h3 className="text-lg font-semibold text-white mb-2">Cancel Subscription?</h3>
          <p className="text-sm text-blue-300/80 mb-4">
            You will be downgraded to the Free plan (first {FREE_CARTS_THRESHOLD} recovered carts free, then revenue share applies). Cart recovery will continue uninterrupted.
          </p>
          {cancelError && (
            <div className="mb-4 px-4 py-2 rounded-lg text-sm bg-red-900/30 text-red-300 border border-red-500/30">
              {cancelError}
            </div>
          )}
          <div className="flex items-center gap-3">
            <button
              onClick={handleCancelSubscription}
              disabled={cancelling}
              className="px-5 py-2 bg-gradient-to-r from-red-500 to-orange-500 text-white font-medium rounded-lg hover:shadow-lg hover:shadow-red-500/50 transition-all disabled:opacity-50 disabled:cursor-wait"
            >
              {cancelling ? 'Cancelling...' : 'Yes, Cancel Subscription'}
            </button>
            <button
              onClick={() => { setShowCancelConfirm(false); setCancelError(null) }}
              disabled={cancelling}
              className="px-5 py-2 bg-slate-700 text-blue-300 font-medium rounded-lg hover:bg-slate-600 transition-all disabled:opacity-50"
            >
              Keep My Plan
            </button>
          </div>
        </div>
      )}

      {/* Plan Comparison */}
      <div className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-6 backdrop-blur-sm">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-8 gap-4">
          <h2 className="text-lg font-semibold text-white">Choose your plan</h2>
          <div className="inline-flex items-center gap-1 bg-slate-700/50 border border-blue-700/30 p-1 rounded-full">
            <button
              onClick={() => setBilling('monthly')}
              className={`px-5 py-1.5 rounded-full text-xs font-semibold transition-all ${
                billing === 'monthly'
                  ? 'bg-gradient-to-r from-cyan-500 to-blue-500 text-white shadow-lg shadow-cyan-500/30'
                  : 'text-blue-300/60 hover:text-blue-300'
              }`}
            >
              Monthly
            </button>
            <button
              onClick={() => setBilling('yearly')}
              className={`px-5 py-1.5 rounded-full text-xs font-semibold transition-all flex items-center gap-1.5 ${
                billing === 'yearly'
                  ? 'bg-gradient-to-r from-cyan-500 to-blue-500 text-white shadow-lg shadow-cyan-500/30'
                  : 'text-blue-300/60 hover:text-blue-300'
              }`}
            >
              Yearly
              <span className="text-xs bg-emerald-500/30 text-emerald-300 px-1.5 py-0.5 rounded-full font-medium">Save 17%</span>
            </button>
          </div>
        </div>

        {billingInfo && (
          <div className="mb-6 text-xs text-blue-300/70 flex items-center gap-2">
            <Shield size={14} />
            <span>
              {isRazorpayBilling
                ? 'Billing for this WooCommerce store is handled securely by Razorpay. Prices shown are the canonical INR plan prices.'
                : billingInfo.shopifyAvailable
                ? `Billing is handled securely by Shopify${billingInfo.shopDomain ? ` for ${billingInfo.shopDomain}` : ''}. Charges appear on your Shopify invoice.${billing === 'yearly' ? ' Shopify bills every 30 days — the yearly option locks the annual price for 12 months.' : ''}`
                : billingInfo.shopifyUnavailableReason === 'reconnect_required'
                ? 'Reconnect Shopify above to choose or change a plan.'
                : billingInfo.shopifyUnavailableReason === 'store_inactive'
                ? 'Reactivate your Shopify store connection to choose or change a plan.'
                : billingInfo.shopifyUnavailableReason === 'unsupported_currency'
                ? 'Shopify billing is not available for this store currency yet.'
                : 'Connect your Shopify store to choose a paid plan. CartGain bills only through Shopify.'}
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {Object.values(PLANS).filter(p => p.id !== 'enterprise').map((plan) => {
            const isFree = plan.price === 0
            const currentBillingPeriod = billingInfo?.current?.billingPeriod ?? 'monthly'
            const isCurrentPlan = isFree ? isFreeUser : isPaidUser && currentPlan?.id === plan.id && billing === currentBillingPeriod
            const isPendingPlan = hasPendingPlanChange && pendingPlanKey === (Object.keys(PLANS).find(k => PLANS[k].id === plan.id) as PlanKey | undefined)
            const isGrowth = plan.recommended === true

            const option = planOptionFor(plan.id, billing)
            const periodUnavailable = !option?.available && !isFree

            // Compute clean display prices
            // Shopify bills every 30 days; yearly = 30-day fee × 12 cycles with discount
            // WooCommerce/Razorpay bills a true annual subscription for yearly
            const monthlyAmount = isFree ? 0 : option?.amount ?? plan.price
            const yearlyAmount = isFree ? 0 : option?.amount ?? plan.yearlyPrice
            const cycleAmount = billing === 'yearly' && !isRazorpayBilling
              ? option?.cycleAmount ?? Math.round(yearlyAmount / 12 * 100) / 100
              : monthlyAmount
            const yearlyTotal = billing === 'yearly' && !isRazorpayBilling
              ? option?.committedTotal ?? (option?.cycleAmount != null ? option.cycleAmount * 12 : plan.yearlyPrice)
              : yearlyAmount

            // Determine what the button should do and look like
            const currentPlanPrice = currentPlan?.price ?? 0
            const canUpgrade = !isCurrentPlan && plan.price > 0 && plan.price > currentPlanPrice && !periodUnavailable
            const canDowngrade = !isCurrentPlan && plan.price > 0 && isPaidUser && plan.price < currentPlanPrice && !periodUnavailable
            const isActionable = !periodUnavailable && (canUpgrade || canDowngrade || (!isFree && !isCurrentPlan))

            const overagePrices = planOverage(plan)
            const usageCap = planUsageCap(plan)

            // Card accent colours per plan
            const cardStyle = isCurrentPlan
              ? 'border-2 border-cyan-500/60 bg-gradient-to-b from-cyan-900/20 to-slate-800/60'
              : isGrowth
              ? 'border-2 border-amber-500/60 bg-gradient-to-b from-amber-900/10 to-slate-800/60'
              : isFree
              ? 'border border-emerald-500/30 bg-gradient-to-b from-emerald-900/10 to-slate-800/60'
              : 'border border-purple-500/30 bg-gradient-to-b from-purple-900/10 to-slate-800/60'

            // Button style
            const btnStyle = isCurrentPlan
              ? 'bg-slate-700/80 text-emerald-300 border-2 border-emerald-500/50 cursor-default font-semibold'
              : isFree && isPaidUser
              ? 'bg-gradient-to-r from-red-500 to-orange-500 text-white hover:opacity-90 hover:shadow-lg hover:shadow-red-500/40 cursor-pointer'
              : isGrowth && isActionable
              ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white hover:opacity-90 hover:shadow-lg hover:shadow-amber-500/40 cursor-pointer'
              : plan.id === 'pro' && isActionable
              ? 'bg-gradient-to-r from-purple-500 to-indigo-500 text-white hover:opacity-90 hover:shadow-lg hover:shadow-purple-500/40 cursor-pointer'
              : isActionable
              ? 'bg-gradient-to-r from-cyan-500 to-blue-500 text-white hover:opacity-90 hover:shadow-lg hover:shadow-cyan-500/40 cursor-pointer'
              : 'bg-slate-600/40 text-blue-300/50 border border-slate-600/40 cursor-not-allowed'

            const btnLabel = (() => {
              if (processing === plan.id.toUpperCase()) return 'Processing...'
              if (cancelling && isFree) return 'Cancelling...'
              if (isPendingPlan && !subscription?.pendingAuthorizedAt) {
                // A Shopify plan change is approved on Shopify's own confirmation
                // page, so we send the merchant there instead of starting a
                // second charge.
                return isShopifyPendingChange ? 'Approve in Shopify →' : 'Authorize plan change'
              }
              if (hasPendingPlanChange && !isFree) return 'Plan change pending'
              if (periodUnavailable) return `Unavailable — ${option?.reason ?? billingInfo?.purchaseDisabledReason ?? 'Billing unavailable'}`
              if (isCurrentPlan) return isFree ? '✓ Current Plan (Free)' : '✓ Current Plan'
              if (isFree && isPaidUser) return 'Downgrade to Free'
              if (canDowngrade) return `Switch to ${plan.name}`
              if (canUpgrade || (!isCurrentPlan && plan.price > 0)) return `Upgrade to ${plan.name} →`
              return `Get ${plan.name}`
            })()

            const handleClick = () => {
              if (isCurrentPlan) return
              if (periodUnavailable) return
              if (isPendingPlan && isShopifyPendingChange && pendingApprovalUrl) {
                const top = (window.top || window) as Window
                top.location.href = pendingApprovalUrl
                return
              }
              if (hasPendingPlanChange && isPendingPlan && subscription?.pendingAuthorizedAt) return
              if (isFree && isPaidUser) { setShowCancelConfirm(true); return }
              if (plan.price > 0) { handlePurchase(plan.id.toUpperCase() as PlanKey) }
            }

            // Price highlight colour
            const priceColor = isFree
              ? 'text-emerald-400'
              : isGrowth
              ? 'text-amber-400'
              : plan.id === 'pro'
              ? 'text-purple-400'
              : 'text-cyan-400'

            return (
              <div
                key={plan.id}
                className={`relative rounded-2xl p-6 flex flex-col transition-all duration-200 ${cardStyle} ${
                  !isCurrentPlan && isActionable ? 'hover:scale-[1.02] hover:shadow-xl' : ''
                }`}
              >
                {/* Top badges */}
                {isGrowth && !isCurrentPlan && (
                  <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-3 py-1 bg-gradient-to-r from-amber-500 to-orange-500 text-white text-xs font-bold rounded-full shadow-lg shadow-amber-500/30 whitespace-nowrap">
                    ⭐ Most Popular
                  </span>
                )}
                {isCurrentPlan && (
                  <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-3 py-1 bg-gradient-to-r from-cyan-500 to-blue-500 text-white text-xs font-bold rounded-full shadow-lg shadow-cyan-500/30 whitespace-nowrap">
                    ✓ Your Plan
                  </span>
                )}

                {/* Plan name & subtitle */}
                <h3 className="text-lg font-bold text-white mb-0.5 mt-2">{plan.name}</h3>
                <p className="text-xs text-blue-300/60 mb-4">
                  {isFree ? 'First 50 carts free' : `Up to ${plan.maxCarts.toLocaleString('en-IN')} carts/mo`}
                </p>

                {/* Price */}
                <div className="mb-1 flex items-end gap-1">
                  {isFree ? (
                    <span className={`text-4xl font-extrabold ${priceColor}`}>{formatMoney(0)}</span>
                  ) : periodUnavailable ? (
                    <span className="text-xl font-semibold text-blue-300/50">{option?.reason ?? billingInfo?.purchaseDisabledReason ?? 'Billing unavailable'}</span>
                  ) : (
                    <>
                      <span className={`text-4xl font-extrabold ${priceColor}`}>
                        {billing === 'yearly' && !isRazorpayBilling ? formatMoney(yearlyTotal) : formatMoney(monthlyAmount)}
                      </span>
                      <span className="text-xs text-blue-300/50 pb-1">
                        {billing === 'yearly' && !isRazorpayBilling
                          ? `${formatMoney(cycleAmount)}/mo x 12 cycles (${formatMoney(yearlyTotal)} committed)`
                          : billing === 'yearly'
                          ? '/year'
                          : '/mo'}
                      </span>
                    </>
                  )}
                </div>

                {billing === 'yearly' && !isRazorpayBilling && yearlyTotal != null && (
                  <p className="text-xs text-emerald-400/80 mb-2 font-medium">
                    Committed total: {formatMoney(yearlyTotal)} for 12 months
                  </p>
                )}

                {/* Recovery estimate */}
                <p className="text-xs text-emerald-400/80 mb-1 font-medium">
                  {(() => {
                    const est = recoveryEstimate(plan)
                    return isFree
                      ? `Recover up to ${formatMoney(est.max)}/mo typically`
                      : `Recover ${formatMoney(est.min)}–${formatMoney(est.max)}/mo typically`
                  })()}
                </p>

                {/* Rev share */}
                <p className="text-xs text-blue-300/40 mb-3">
                  {isFree ? 'No revenue share' : `${plan.revSharePercent}% revenue share on recovered revenue`}
                </p>

                {/* Revenue share cap — clearly displayed */}
                {usageCap != null && (
                  <p className="text-xs text-cyan-300/70 mb-5 font-medium">
                    Revenue share capped at {formatMoney(usageCap)}/mo
                  </p>
                )}

                {/* Feature list — INR copy is localised to the billing currency so
                    a USD shop never sees ₹ amounts. */}
                <div className="flex-1 space-y-2.5 mb-6">
                  {(isUsd
                    ? plan.features.map((feature) =>
                        feature
                          .replace(/₹\s?5,000\/mo/g, `${formatMoney(usageCap ?? 0)}/mo`)
                          .replace(/₹\s?10,000\/mo/g, `${formatMoney(usageCap ?? 0)}/mo`)
                          .replace(/₹\s?25 each/g, overagePrices ? `${formatMoney(overagePrices.deal)} each` : 'a small fee each')
                          .replace(/₹\s?15 each/g, overagePrices ? `${formatMoney(overagePrices.deal)} each` : 'a small fee each')
                          .replace(/₹\s?1 each/g, overagePrices ? `${formatMoney(overagePrices.message)} each` : 'a small fee each'),
                      )
                    : plan.features
                  ).map((feature, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-emerald-400 mt-0.5 flex-shrink-0" />
                      <span className="text-sm text-blue-200/90">{feature}</span>
                    </div>
                  ))}
                </div>

                {/* CTA Button */}
                <button
                  onClick={handleClick}
                  disabled={isCurrentPlan || periodUnavailable || processing === plan.id.toUpperCase() || (cancelling && isFree && isPaidUser) || (hasPendingPlanChange && !isPendingPlan) || (isRazorpayBilling && billingInfo?.razorpayConfigured === false)}
                  className={`w-full py-3 rounded-xl font-semibold text-sm transition-all duration-200 ${btnStyle} ${
                    processing === plan.id.toUpperCase() || cancelling ? 'opacity-60 cursor-wait' : ''
                  }`}
                >
                  {btnLabel}
                </button>
              </div>
            )
          })}
        </div>
      </div>


    </div>
  )
}
