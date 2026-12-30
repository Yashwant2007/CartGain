-- Add CookieConsent model for ePrivacy/GDPR cookie consent management
CREATE TABLE IF NOT EXISTS "CookieConsent" (
    "id" TEXT NOT NULL,
    "consentId" TEXT NOT NULL,
    "essential" BOOLEAN NOT NULL DEFAULT true,
    "analytics" BOOLEAN NOT NULL DEFAULT false,
    "marketing" BOOLEAN NOT NULL DEFAULT false,
    "functional" BOOLEAN NOT NULL DEFAULT true,
    "country" TEXT,
    "consentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawnAt" TIMESTAMP(3),
    "userAgent" TEXT,
    "ipHash" TEXT,

    CONSTRAINT "CookieConsent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CookieConsent_consentId_key" ON "CookieConsent"("consentId");
CREATE INDEX IF NOT EXISTS "CookieConsent_country_idx" ON "CookieConsent"("country");
CREATE INDEX IF NOT EXISTS "CookieConsent_consentAt_idx" ON "CookieConsent"("consentAt");
