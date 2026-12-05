import prisma from '@/lib/db'
import { getPlan, resolvePlanId } from '@/lib/payment'
import { sendEmail, escapeHtml } from '@/lib/services/email'
import { getAppBaseUrl } from '@/lib/app-base-url'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Reminder stages, in days before the renewal date. Each stage produces one
 * email per renewal, so a merchant is reminded at 7 days, 3 days and 1 day â€”
 * never more often than that.
 */
export const RENEWAL_REMINDER_STAGES = [7, 3, 1] as const

/** Days before the committed annual term ends that the merchant is told. */
export const ANNUAL_TERM_WARNING_DAYS = 14

export type SubscriptionReminderKind =
  | 'renewal_due'
  | 'expired'
  | 'plan_change_pending'
  | 'annual_term_ending'

export interface ReminderCandidate {
  provider: 'shopify' | 'razorpay'
  subscriptionRef: string
  userId: string
  plan: string
  kind: SubscriptionReminderKind
  /** The date the reminder is about (renewal date, expiry date, ...). */
  reminderDate: Date
  amount: number | null
  currency: string | null
  email: string
  name: string | null
  /** Human-readable extra context (Shopify vs Woo, plan change, ...). */
  note?: string | null
}

function startOfDay(date: Date): Date {
  const copy = new Date(date)
  copy.setUTCHours(0, 0, 0, 0)
  return copy
}

function daysUntil(date: Date, now: Date): number {
  return Math.ceil((date.getTime() - now.getTime()) / DAY_MS)
}

function isPaidPlan(plan: string): boolean {
  const resolved = resolvePlanId(plan || 'free')
  return resolved === 'growth' || resolved === 'pro' || resolved === 'enterprise'
}

function formatMoney(amount: number | null, currency: string | null): string {
  if (amount == null) return 'your plan price'
  const code = currency || 'INR'
  try {
    return new Intl.NumberFormat(code === 'USD' ? 'en-US' : 'en-IN', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: 2,
    }).format(amount)
  } catch {
    return `${code} ${amount.toFixed(2)}`
  }
}

/**
 * Decide whether a renewal falls into one of the reminder stages.
 * Pure so the thresholds can be tested without a database.
 */
export function renewalStage(
  renewalAt: Date,
  now: Date = new Date(),
): { kind: SubscriptionReminderKind; days: number } | null {
  const days = daysUntil(renewalAt, now)
  if (days < 0) return null
  for (const stage of RENEWAL_REMINDER_STAGES) {
    if (days <= stage) return { kind: 'renewal_due', days }
  }
  return null
}

/**
 * Collect every reminder that is due right now.
 *
 * - renewal_due: the charge lands in 7 / 3 / 1 days
 * - expired: the paid period ended and the merchant is back on the free plan
 * - plan_change_pending: a Shopify plan change is still waiting for approval
 * - annual_term_ending: the discounted annual term is about to expire
 */
export async function collectSubscriptionReminders(now: Date = new Date()): Promise<ReminderCandidate[]> {
  const candidates: ReminderCandidate[] = []

  const shopifyRows = await prisma.subscription.findMany({
    where: { provider: 'shopify' },
    include: { user: { select: { id: true, email: true, name: true } } },
  })

  for (const row of shopifyRows) {
    if (!row.user?.email) continue
    const email = row.user.email

    if (row.pendingShopifySubscriptionId) {
      candidates.push({
        provider: 'shopify',
        subscriptionRef: row.id,
        userId: row.userId,
        plan: row.pendingPlan || row.plan,
        kind: 'plan_change_pending',
        reminderDate: startOfDay(row.pendingStartedAt || now),
        amount: row.pendingAmount,
        currency: row.pendingCurrency,
        email,
        name: row.user.name,
        note: row.pendingPlan ? getPlan(resolvePlanId(row.pendingPlan)).name : null,
      })
    }

    if (row.annualCommitmentEnd) {
      const days = daysUntil(row.annualCommitmentEnd, now)
      if (days >= 0 && days <= ANNUAL_TERM_WARNING_DAYS) {
        candidates.push({
          provider: 'shopify',
          subscriptionRef: row.id,
          userId: row.userId,
          plan: row.plan,
          kind: 'annual_term_ending',
          reminderDate: startOfDay(row.annualCommitmentEnd),
          amount: row.billingAmount,
          currency: row.billingCurrency,
          email,
          name: row.user.name,
        })
      }
    }

    if (!isPaidPlan(row.plan)) continue

    // A complimentary plan (dev store, partner, support case) is never charged
    // and never expires, so a renewal or expiry email would be false.
    if (row.manualGrant) continue

    if (row.status === 'active' || row.status === 'pending') {
      const renewalAt = row.shopifyNextChargeAt || row.currentPeriodEnd
      const stage = renewalStage(renewalAt, now)
      if (stage) {
        candidates.push({
          provider: 'shopify',
          subscriptionRef: row.id,
          userId: row.userId,
          plan: row.plan,
          kind: stage.kind,
          reminderDate: startOfDay(renewalAt),
          amount: row.billingAmount,
          currency: row.billingCurrency,
          email,
          name: row.user.name,
        })
      }
    }
  }

  const wooRows = await prisma.razorpaySubscription.findMany({
    where: { provider: 'razorpay' },
  })

  const wooUserIds = Array.from(new Set(wooRows.map(row => row.userId)))
  const wooUsers = wooUserIds.length
    ? await prisma.user.findMany({
        where: { id: { in: wooUserIds } },
        select: { id: true, email: true, name: true },
      })
    : []
  const wooUserById = new Map(wooUsers.map(user => [user.id, user]))

  for (const row of wooRows) {
    const user = wooUserById.get(row.userId)
    if (!user?.email) continue
    const email = user.email

    if (row.pendingPlanId && !row.pendingAuthorizedAt) {
      candidates.push({
        provider: 'razorpay',
        subscriptionRef: row.id,
        userId: row.userId,
        plan: row.pendingPlanId,
        kind: 'plan_change_pending',
        reminderDate: startOfDay(row.pendingStartAt || now),
        amount: row.pendingAmount,
        currency: row.currency,
        email,
        name: user.name,
        note: getPlan(resolvePlanId(row.pendingPlanId)).name,
      })
    }

    if (!isPaidPlan(row.plan)) continue

    if (row.status === 'active' || row.status === 'past_due') {
      const renewalAt = row.nextBillingAt || row.currentPeriodEnd
      const stage = renewalStage(renewalAt, now)
      if (stage) {
        candidates.push({
          provider: 'razorpay',
          subscriptionRef: row.id,
          userId: row.userId,
          plan: row.plan,
          kind: stage.kind,
          reminderDate: startOfDay(renewalAt),
          amount: row.amount,
          currency: row.currency,
          email,
          name: user.name,
        })
      }
    } else if (row.status === 'expired' || row.status === 'cancelled') {
      candidates.push({
        provider: 'razorpay',
        subscriptionRef: row.id,
        userId: row.userId,
        plan: row.plan,
        kind: 'expired',
        reminderDate: startOfDay(row.currentPeriodEnd),
        amount: row.amount,
        currency: row.currency,
        email,
        name: user.name,
      })
    }
  }

  return candidates
}

function reminderCopy(candidate: ReminderCandidate, appUrl: string): { subject: string; html: string; text: string } {
  const planName = getPlan(resolvePlanId(candidate.plan)).name
  const amount = formatMoney(candidate.amount, candidate.currency)
  const date = candidate.reminderDate.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
  const greeting = escapeHtml(candidate.name || 'there')
  const dashboardUrl = `${appUrl}/dashboard/subscription`

  switch (candidate.kind) {
    case 'plan_change_pending': {
      const target = candidate.note ? escapeHtml(candidate.note) : escapeHtml(planName)
      return {
        subject: `Action needed: approve your CartGain ${target} plan change`,
        html: `<p>Hi ${greeting},</p><p>Your plan change to <strong>${target}</strong> is still waiting for approval. Your current plan and every service it includes keep running until you approve it.</p><p><a href="${escapeHtml(dashboardUrl)}">Review the plan change</a></p><p>Nothing is charged until you approve the new plan.</p>`,
        text: `Hi ${candidate.name || 'there'}, your plan change to ${candidate.note || planName} is still waiting for approval. Your current plan keeps running until you approve it. Review it: ${dashboardUrl}`,
      }
    }
    case 'annual_term_ending': {
      return {
        subject: `Your CartGain annual rate ends on ${date}`,
        html: `<p>Hi ${greeting},</p><p>Your committed annual CartGain rate ends on <strong>${date}</strong>. Until then you keep the annual price you signed up for (${amount} per cycle on Shopify).</p><p>After that date the same plan continues at the standard price. Nothing else changes and you stay on the same plan.</p><p><a href="${escapeHtml(dashboardUrl)}">View your plan</a></p>`,
        text: `Hi ${candidate.name || 'there'}, your committed annual CartGain rate ends on ${date}. You keep the annual price until then, and the same plan continues at the standard price afterwards. View your plan: ${dashboardUrl}`,
      }
    }
    case 'expired': {
      return {
        subject: `Your CartGain ${planName} plan has expired`,
        html: `<p>Hi ${greeting},</p><p>Your CartGain ${escapeHtml(planName)} plan ended on <strong>${date}</strong>, so paid features are paused and your store is running on the Free allowance.</p><p>You can restore the same plan any time:</p><p><a href="${escapeHtml(dashboardUrl)}">Renew your plan</a></p>`,
        text: `Hi ${candidate.name || 'there'}, your CartGain ${planName} plan ended on ${date}. Paid features are paused. Renew here: ${dashboardUrl}`,
      }
    }
    default: {
      const providerLine = candidate.provider === 'shopify'
        ? 'Shopify will charge the payment method on file for your store.'
        : 'Razorpay will charge the payment method on file for your store.'
      return {
        subject: `Your CartGain ${planName} plan renews on ${date}`,
        html: `<p>Hi ${greeting},</p><p>Your CartGain <strong>${escapeHtml(planName)}</strong> plan renews on <strong>${date}</strong> for ${amount}.</p><p>${providerLine}</p><p>Want a different plan? Change it any time before the renewal:</p><p><a href="${escapeHtml(dashboardUrl)}">Manage your plan</a></p>`,
        text: `Hi ${candidate.name || 'there'}, your CartGain ${planName} plan renews on ${date} for ${amount}. ${providerLine} Manage your plan: ${dashboardUrl}`,
      }
    }
  }
}

export interface SubscriptionReminderResult {
  sent: number
  skipped: number
  errors: Array<{ subscriptionRef: string; error: string }>
}

/**
 * Send every due billing reminder exactly once.
 *
 * The `SubscriptionReminder` unique key is the idempotency guard: the row is
 * created BEFORE the email is sent, so a crash between the write and the send
 * can never produce a duplicate email on the next run.
 */
export async function processSubscriptionReminders(now: Date = new Date()): Promise<SubscriptionReminderResult> {
  const result: SubscriptionReminderResult = { sent: 0, skipped: 0, errors: [] }
  const candidates = await collectSubscriptionReminders(now)
  const appUrl = getAppBaseUrl()

  for (const candidate of candidates) {
    try {
      const claimed = await prisma.subscriptionReminder.create({
        data: {
          userId: candidate.userId,
          provider: candidate.provider,
          subscriptionRef: candidate.subscriptionRef,
          kind: candidate.kind,
          reminderDate: candidate.reminderDate,
          amount: candidate.amount,
          currency: candidate.currency,
        },
      }).catch((error: any) => {
        if (error?.code === 'P2002') return null
        throw error
      })
      if (!claimed) {
        result.skipped++
        continue
      }

      const copy = reminderCopy(candidate, appUrl)
      await sendEmail({
        to: candidate.email,
        subject: copy.subject,
        html: copy.html,
        text: copy.text,
      })
      result.sent++
    } catch (error: any) {
      result.errors.push({
        subscriptionRef: candidate.subscriptionRef,
        error: error?.message || String(error),
      })
    }
  }

  return result
}
