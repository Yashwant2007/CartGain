-- Shopify billing plan terms + pending plan-change state.
--
-- Shopify only allows usage (revenue share) charges on a 30-day recurring fee,
-- so the annual tier is sold as a discounted 30-day subscription for 12 cycles.
-- These columns record the committed period, the effective per-cycle amount
-- and the pending AppSubscription that is awaiting merchant approval.
ALTER TABLE "Subscription"
  ADD COLUMN "billingPeriod" TEXT,
  ADD COLUMN "billingAmount" DOUBLE PRECISION,
  ADD COLUMN "billingCurrency" TEXT,
  ADD COLUMN "annualCommitmentEnd" TIMESTAMP(3),
  ADD COLUMN "shopifyNextChargeAt" TIMESTAMP(3),
  ADD COLUMN "pendingShopifySubscriptionId" TEXT,
  ADD COLUMN "pendingPlan" TEXT,
  ADD COLUMN "pendingBillingPeriod" TEXT,
  ADD COLUMN "pendingAmount" DOUBLE PRECISION,
  ADD COLUMN "pendingCurrency" TEXT,
  ADD COLUMN "pendingAnnualCommitmentEnd" TIMESTAMP(3),
  ADD COLUMN "pendingStartedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "Subscription_pendingShopifySubscriptionId_key"
  ON "Subscription"("pendingShopifySubscriptionId");

CREATE INDEX "Subscription_annualCommitmentEnd_idx"
  ON "Subscription"("annualCommitmentEnd");
