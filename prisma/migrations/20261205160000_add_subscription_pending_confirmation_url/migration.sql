-- Persist Shopify's approval URL for a pending plan change.
--
-- The 2026-04 Admin API does not expose `confirmationUrl` on the
-- AppSubscription node; the URL is only returned by the appSubscriptionCreate
-- mutation. Persisting it lets the dashboard link the merchant straight to
-- Shopify's approval page for the pending charge.
ALTER TABLE "Subscription"
  ADD COLUMN "pendingConfirmationUrl" TEXT;
