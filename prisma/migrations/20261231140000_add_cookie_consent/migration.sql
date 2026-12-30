-- Add CookieConsent model for ePrivacy/GDPR cookie consent management
CREATE TABLE "CookieConsent" (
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

CREATE UNIQUE INDEX "CookieConsent_consentId_key" ON "CookieConsent"("consentId");
CREATE INDEX "CookieConsent_country_idx" ON "CookieConsent"("country");
CREATE INDEX "CookieConsent_consentAt_idx" ON "CookieConsent"("consentAt");
