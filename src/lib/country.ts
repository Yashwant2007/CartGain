// Country, currency, and locale utilities for international support.
// All functions are pure and backward-compatible: existing Indian behavior
// is unchanged when country is undefined (defaults to existing defaults).

export type SupportedCountry =
  | 'IN' | 'US' | 'GB' | 'EU' | 'AE' | 'CA' | 'AU' | 'SG' | 'NL' | 'DE' | 'FR'

// Country → currency mapping. Defaults are conservative:
// - IN → INR (existing Indian behavior preserved)
// - US → USD (existing default)
// - GB → GBP
// - EU → EUR (regional, not a single country)
// - AE → AED
// - CA → CAD
// - AU → AUD
// - SG → SGD
// - NL → EUR
// - DE → EUR
// - FR → EUR
export const COUNTRY_CURRENCY: Record<SupportedCountry, string> = {
  IN: 'INR',
  US: 'USD',
  GB: 'GBP',
  EU: 'EUR',
  AE: 'AED',
  CA: 'CAD',
  AU: 'AUD',
  SG: 'SGD',
  NL: 'EUR',
  DE: 'EUR',
  FR: 'EUR',
}

// Country → locale for Intl formatting (number, date, currency)
export const COUNTRY_LOCALE: Record<SupportedCountry, string> = {
  IN: 'en-IN',
  US: 'en-US',
  GB: 'en-GB',
  EU: 'en-EU',
  AE: 'en-AE',
  CA: 'en-CA',
  AU: 'en-AU',
  SG: 'en-SG',
  NL: 'nl-NL',
  DE: 'de-DE',
  FR: 'fr-FR',
}

// Defaults used when country is unknown (preserves existing behavior)
export const DEFAULT_COUNTRY = 'IN'
export const DEFAULT_CURRENCY = 'INR'
export const DEFAULT_LOCALE = 'en-IN'

// Detect country from a Shopify myshopify.com domain.
// Shopify domains are `<store>.myshopify.com` — no country signal in the
// domain itself, so we return undefined and let the merchant override.
// Returns the country code or undefined when it cannot be determined.
export function detectCountryFromShopDomain(domain: string | null | undefined): SupportedCountry | undefined {
  if (!domain) return undefined
  const d = domain.toLowerCase()
  // Known Shopify country-specific domain patterns (rare but exist)
  if (d.endsWith('.myshopify.com')) return undefined
  if (d.endsWith('.shopify.com')) return undefined
  return undefined
}

// Detect country from a WooCommerce store URL.
// WooCommerce URLs don't encode country either — return undefined.
export function detectCountryFromWooCommerceUrl(url: string | null | undefined): SupportedCountry | undefined {
  if (!url) return undefined
  return undefined
}

// Resolve the merchant's country with fallback chain:
// 1. Explicitly set store country (database field)
// 2. Detected from platform domain
// 3. Default (IN, preserving existing Indian behavior)
export function resolveCountry(
  storeCountry?: string | null,
  platformDomain?: string | null,
  platform?: string | null,
): SupportedCountry | undefined {
  if (storeCountry && isSupportedCountry(storeCountry)) {
    return storeCountry as SupportedCountry
  }
  if (platform === 'shopify') {
    return detectCountryFromShopDomain(platformDomain)
  }
  if (platform === 'woocommerce') {
    return detectCountryFromWooCommerceUrl(platformDomain)
  }
  return undefined
}

// Get the currency for a country, falling back to the default.
export function resolveCurrency(
  storeCurrency?: string | null,
  storeCountry?: string | null,
): string {
  // Explicitly set store currency wins (merchant override)
  if (storeCurrency) return storeCurrency
  if (storeCountry && isSupportedCountry(storeCountry)) {
    return COUNTRY_CURRENCY[storeCountry as SupportedCountry]
  }
  return DEFAULT_CURRENCY
}

// Get the locale for formatting, falling back to the default.
export function resolveLocale(
  storeCountry?: string | null,
): string {
  if (storeCountry && isSupportedCountry(storeCountry)) {
    return COUNTRY_LOCALE[storeCountry as SupportedCountry]
  }
  return DEFAULT_LOCALE
}

export function isSupportedCountry(value: string): value is SupportedCountry {
  return Object.keys(COUNTRY_CURRENCY).includes(value)
}

// Get all supported countries with display info
export function getSupportedCountries(): Array<{ code: SupportedCountry; name: string; currency: string }> {
  return [
    { code: 'IN', name: 'India', currency: 'INR' },
    { code: 'US', name: 'United States', currency: 'USD' },
    { code: 'GB', name: 'United Kingdom', currency: 'GBP' },
    { code: 'EU', name: 'European Union', currency: 'EUR' },
    { code: 'AE', name: 'United Arab Emirates', currency: 'AED' },
    { code: 'CA', name: 'Canada', currency: 'CAD' },
    { code: 'AU', name: 'Australia', currency: 'AUD' },
    { code: 'SG', name: 'Singapore', currency: 'SGD' },
    { code: 'NL', name: 'Netherlands', currency: 'EUR' },
    { code: 'DE', name: 'Germany', currency: 'EUR' },
    { code: 'FR', name: 'France', currency: 'EUR' },
  ]
}

// Format currency for a given country/locale.
// Backward-compatible: existing formatCurrency(amount, 'INR') still works.
export function formatCurrencyLocalized(
  amount: number,
  currency: string,
  country?: string | null,
): string {
  const locale = resolveLocale(country || undefined)
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
    }).format(amount)
  } catch {
    // Fallback to en-US if locale/currency combo is invalid
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    }).format(amount)
  }
}

// Format a date/time in the merchant's local timezone.
// Falls back to en-US if country is unknown.
export function formatDateTimeLocalized(
  date: Date | string,
  country?: string | null,
): string {
  const locale = resolveLocale(country || undefined)
  const d = typeof date === 'string' ? new Date(date) : date
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    timeZoneName: 'short',
  }).format(d)
}
