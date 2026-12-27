-- Add intelligent customer memory and smart recommendation config fields to BargainConfig
ALTER TABLE "BargainConfig" ADD COLUMN "customerMemoryEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "BargainConfig" ADD COLUMN "returningCustomerGreetingsEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "BargainConfig" ADD COLUMN "minCartValueForIncentives" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "BargainConfig" ADD COLUMN "allowedRecommendationCategories" TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE "BargainConfig" ADD COLUMN "smartBundleDiscountPercent" DOUBLE PRECISION;
