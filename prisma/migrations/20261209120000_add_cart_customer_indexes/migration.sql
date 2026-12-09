-- Add indexes on Cart for customer lookup by email/phone/id within a store.
-- These support recovery consent matching and cart-to-identity joins without
-- full-table scans. Additive only — no data changes, no column drops.
CREATE INDEX IF NOT EXISTS "Cart_storeId_customerEmail_idx" ON "Cart"("storeId", "customerEmail");
CREATE INDEX IF NOT EXISTS "Cart_storeId_customerPhone_idx" ON "Cart"("storeId", "customerPhone");
CREATE INDEX IF NOT EXISTS "Cart_storeId_customerId_idx" ON "Cart"("storeId", "customerId");
