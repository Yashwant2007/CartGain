-- A complimentary plan granted by us (dev store, partner, support case). It is
-- paid access without a gateway charge, so the Shopify reconcile must never
-- downgrade it and the entitlement must not expire it.
ALTER TABLE "Subscription" ADD COLUMN "manualGrant" BOOLEAN NOT NULL DEFAULT false;
