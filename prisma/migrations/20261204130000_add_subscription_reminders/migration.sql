-- Idempotent ledger for billing notifications sent to merchants.
-- The unique key guarantees a reminder for the same subscription, kind and due
-- date is only ever sent once, no matter how often the job runs.
CREATE TABLE "SubscriptionReminder" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "subscriptionRef" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "reminderDate" TIMESTAMP(3) NOT NULL,
    "amount" DOUBLE PRECISION,
    "currency" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubscriptionReminder_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SubscriptionReminder_provider_subscriptionRef_kind_reminderDate_key"
    ON "SubscriptionReminder"("provider", "subscriptionRef", "kind", "reminderDate");

CREATE INDEX "SubscriptionReminder_userId_idx" ON "SubscriptionReminder"("userId");
CREATE INDEX "SubscriptionReminder_reminderDate_idx" ON "SubscriptionReminder"("reminderDate");
