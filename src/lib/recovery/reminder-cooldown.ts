// ── Per-customer per-product reminder cooldown ────────────────────────────────
// Prevents the same shopper from being bombarded with recovery reminders every
// time they abandon the same product. One row per (store, customer, product).
//
// Rules:
//   • A reminder may be sent for a (customer, product) at most once per
//     RECOVERY_COOLDOWN_HOURS (default 24h).
//   • After RECOVERY_COOLDOWN_MAX_REMINDERS (default 3) reminders without a
//     purchase, the customer is suppressed for
//     RECOVERY_COOLDOWN_SUPPRESS_DAYS (default 7d) for that product.
//   • A purchase (orders/create webhook) resets the cooldown for that product.
//
// Env (all optional, safe defaults):
//   RECOVERY_COOLDOWN_HOURS        hours between reminders for same product   (default 24)
//   RECOVERY_COOLDOWN_MAX_REMINDERS reminders before cooling-off suppression   (default 3)
//   RECOVERY_COOLDOWN_SUPPRESS_DAYS days of suppression after max reminders    (default 7)

import prisma from '@/lib/db'

const COOLDOWN_HOURS =
  Number(process.env.RECOVERY_COOLDOWN_HOURS) || 24
const MAX_REMINDERS =
  Number(process.env.RECOVERY_COOLDOWN_MAX_REMINDERS) || 3
const SUPPRESS_DAYS =
  Number(process.env.RECOVERY_COOLDOWN_SUPPRESS_DAYS) || 7

export type ReminderCooldownCheck = {
  /** Whether a reminder may be sent for this customer + product right now. */
  allowed: boolean
  /** Human-readable reason when not allowed. */
  reason?: string
  /** When the suppression window ends (only when suppressed). */
  suppressedUntil: Date | null
  /** How many reminders have been sent for this product in the current window. */
  reminderCount: number
}

/**
 * Check whether a reminder may be sent for this customer + product.
 * Does NOT mutate anything — pure read.
 */
export async function checkReminderCooldown(
  storeId: string,
  customerIdentityId: string,
  productId: string,
): Promise<ReminderCooldownCheck> {
  const now = new Date()

  const row = await prisma.customerProductReminder.findUnique({
    where: {
      storeId_customerIdentityId_productId: {
        storeId,
        customerIdentityId,
        productId,
      },
    },
  })

  // No prior record → never reminded for this product → allowed.
  if (!row) {
    return { allowed: true, reminderCount: 0, suppressedUntil: null }
  }

  // Cooling-off suppression is active.
  if (row.suppressedUntil && row.suppressedUntil.getTime() > now.getTime()) {
    return {
      allowed: false,
      reason: 'suppressed_cooldown',
      suppressedUntil: row.suppressedUntil,
      reminderCount: row.reminderCount,
    }
  }

  // Within the cooldown window since the last reminder.
  if (row.lastReminderSentAt) {
    const hoursSince =
      (now.getTime() - row.lastReminderSentAt.getTime()) / (1000 * 60 * 60)
    if (hoursSince < COOLDOWN_HOURS) {
      return {
        allowed: false,
        reason: 'cooldown_window',
        suppressedUntil: null,
        reminderCount: row.reminderCount,
      }
    }
  }

  // Cooldown expired → allowed (count resets implicitly on record).
  return { allowed: true, reminderCount: row.reminderCount, suppressedUntil: null }
}

/**
 * Record that a reminder was just sent for this customer + product.
 * Increments the reminder count and enters cooling-off suppression if the
 * max reminders threshold is reached without a purchase.
 */
export async function recordReminderSent(
  storeId: string,
  customerIdentityId: string,
  productId: string,
): Promise<void> {
  const now = new Date()
  const suppressUntil = new Date(
    now.getTime() + SUPPRESS_DAYS * 24 * 60 * 60 * 1000,
  )

  await prisma.customerProductReminder.upsert({
    where: {
      storeId_customerIdentityId_productId: {
        storeId,
        customerIdentityId,
        productId,
      },
    },
    update: {
      lastReminderSentAt: now,
      reminderCount: { increment: 1 },
    },
    create: {
      storeId,
      customerIdentityId,
      productId,
      lastReminderSentAt: now,
      reminderCount: 1,
    },
  })

  // Second pass: if the new count reaches the max, set suppressedUntil.
  const updated = await prisma.customerProductReminder.findUnique({
    where: {
      storeId_customerIdentityId_productId: {
        storeId,
        customerIdentityId,
        productId,
      },
    },
    select: { reminderCount: true },
  })
  if (updated && updated.reminderCount >= MAX_REMINDERS) {
    await prisma.customerProductReminder.update({
      where: {
        storeId_customerIdentityId_productId: {
          storeId,
          customerIdentityId,
          productId,
        },
      },
      data: { suppressedUntil: suppressUntil },
    })
  }
}

/**
 * Reset the cooldown for this customer + product (called on purchase).
 * Clears the suppression window and reminder count so future abandonments
 * can be reminded again.
 */
export async function resetReminderCooldown(
  storeId: string,
  customerIdentityId: string,
  productId: string,
): Promise<void> {
  await prisma.customerProductReminder.upsert({
    where: {
      storeId_customerIdentityId_productId: {
        storeId,
        customerIdentityId,
        productId,
      },
    },
    update: {
      lastReminderSentAt: null,
      reminderCount: 0,
      suppressedUntil: null,
    },
    create: {
      storeId,
      customerIdentityId,
      productId,
      lastReminderSentAt: null,
      reminderCount: 0,
      suppressedUntil: null,
    },
  })
}
