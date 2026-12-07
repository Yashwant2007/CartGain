-- Per-customer per-product reminder cooldown to prevent reminder spam.
-- One row per (store, customerIdentity, product). Tracks when the last
-- reminder was sent and whether the customer is in a cooling-off suppression
-- window after repeated abandonments without purchase. Reset on purchase.
CREATE TABLE IF NOT EXISTS "CustomerProductReminder" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "storeId" TEXT NOT NULL,
  "customerIdentityId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "lastReminderSentAt" TIMESTAMP(3),
  "reminderCount" INTEGER NOT NULL DEFAULT 0,
  "suppressedUntil" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CustomerProductReminder_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE,
  CONSTRAINT "CustomerProductReminder_customerIdentityId_fkey" FOREIGN KEY ("customerIdentityId") REFERENCES "CustomerIdentity"("id") ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "CustomerProductReminder_storeId_customerIdentityId_productId_key" ON "CustomerProductReminder"("storeId", "customerIdentityId", "productId");
CREATE INDEX IF NOT EXISTS "CustomerProductReminder_storeId_suppressedUntil_idx" ON "CustomerProductReminder"("storeId", "suppressedUntil");
CREATE INDEX IF NOT EXISTS "CustomerProductReminder_customerIdentityId_productId_idx" ON "CustomerProductReminder"("customerIdentityId", "productId");
