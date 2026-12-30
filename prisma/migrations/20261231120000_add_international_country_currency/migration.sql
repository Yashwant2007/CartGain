-- Add country field to Store for international merchant support
-- Additive only: existing stores keep their current behavior (country defaults to detection)
ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS "country" TEXT;
