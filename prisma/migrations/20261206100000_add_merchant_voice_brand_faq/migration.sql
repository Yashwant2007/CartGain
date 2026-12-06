-- Merchant brand knowledge for the storefront shopkeeper.
-- The columns were added to prisma/schema.prisma with the merchant FAQ work but
-- no migration ever created them, so every MerchantVoice read failed in
-- production with "The column MerchantVoice.brandFaq does not exist".
ALTER TABLE "MerchantVoice" ADD COLUMN IF NOT EXISTS "brandFaq" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "MerchantVoice" ADD COLUMN IF NOT EXISTS "brandSellingPoints" JSONB NOT NULL DEFAULT '[]';
