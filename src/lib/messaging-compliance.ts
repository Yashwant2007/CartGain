// Country-specific messaging compliance rules for WhatsApp, email, and SMS.
// These rules define default consent requirements, quiet hours, and frequency
// limits per country. Stores can override these defaults in their MerchantConfig.
// Additive: existing Indian behavior is unchanged (IN defaults match existing practice).

export type MessagingChannel = 'email' | 'whatsapp' | 'sms'

export type CountryMessagingRule = {
  country: string
  name: string
  // Whether explicit opt-in is required before sending marketing messages
  explicitOptInRequired: boolean
  // Whether double opt-in (confirmation) is required
  doubleOptInRequired: boolean
  // Default quiet hours (local time, 0-23). Messages outside this window are held.
  quietHoursStart?: number
  quietHoursEnd?: number
  // Max marketing messages per day per customer
  maxMessagesPerDay: number
  // Max marketing messages per week per customer
  maxMessagesPerWeek: number
  // Whether an unsubscribe mechanism is required in every message
  unsubscribeRequired: boolean
  // Whether transactional messages are allowed without marketing consent
  transactionalWithoutConsent: boolean
  // Notes about specific requirements
  notes: string[]
}

// Default rules by country. These are conservative defaults; stores should
// verify against local regulations and their own legal counsel.
export const COUNTRY_MESSAGING_RULES: Record<string, CountryMessagingRule> = {
  IN: {
    country: 'IN',
    name: 'India',
    explicitOptInRequired: true,
    doubleOptInRequired: false,
    quietHoursStart: 21, // 9 PM
    quietHoursEnd: 9,    // 9 AM (TRAI regulations)
    maxMessagesPerDay: 3,
    maxMessagesPerWeek: 10,
    unsubscribeRequired: true,
    transactionalWithoutConsent: true, // Order-related SMS is transactional
    notes: [
      'TRAI regulations restrict commercial SMS/calls between 9 PM and 9 AM',
      'WhatsApp business messaging requires opt-in via the business-initiated flow',
      'Transactional messages (order confirmations, OTPs) are exempt from marketing restrictions',
    ],
  },
  US: {
    country: 'US',
    name: 'United States',
    explicitOptInRequired: true,
    doubleOptInRequired: false,
    quietHoursStart: 21, // 9 PM (TCPA)
    quietHoursEnd: 8,    // 8 AM (TCPA)
    maxMessagesPerDay: 2,
    maxMessagesPerWeek: 5,
    unsubscribeRequired: true,
    transactionalWithoutConsent: true,
    notes: [
      'TCPA requires prior express written consent for marketing calls/texts',
      'CAN-SPAM requires opt-out mechanism in commercial email',
      'CTIA guidelines apply to SMS marketing',
    ],
  },
  GB: {
    country: 'GB',
    name: 'United Kingdom',
    explicitOptInRequired: true,
    doubleOptInRequired: false,
    quietHoursStart: 21,
    quietHoursEnd: 8,
    maxMessagesPerDay: 2,
    maxMessagesPerWeek: 5,
    unsubscribeRequired: true,
    transactionalWithoutConsent: true,
    notes: [
      'UK GDPR and PECR require consent for electronic marketing',
      'Soft opt-in allowed for existing customers on similar products',
      'Must provide opt-out in every marketing message',
    ],
  },
  EU: {
    country: 'EU',
    name: 'European Union',
    explicitOptInRequired: true,
    doubleOptInRequired: false,
    quietHoursStart: 22,
    quietHoursEnd: 8,
    maxMessagesPerDay: 2,
    maxMessagesPerWeek: 5,
    unsubscribeRequired: true,
    transactionalWithoutConsent: true,
    notes: [
      'GDPR and ePrivacy Directive require consent for electronic marketing',
      'Member states may have stricter rules (e.g., Germany, France)',
      'Right to object to direct marketing at any time',
    ],
  },
  AE: {
    country: 'AE',
    name: 'United Arab Emirates',
    explicitOptInRequired: true,
    doubleOptInRequired: false,
    quietHoursStart: 20,
    quietHoursEnd: 8,
    maxMessagesPerDay: 2,
    maxMessagesPerWeek: 5,
    unsubscribeRequired: true,
    transactionalWithoutConsent: true,
    notes: [
      'UAE Personal Data Protection Law (PDPL) requires consent for processing',
      'Telecommunications Regulatory Authority governs SMS marketing',
    ],
  },
  CA: {
    country: 'CA',
    name: 'Canada',
    explicitOptInRequired: true,
    doubleOptInRequired: false,
    quietHoursStart: 21,
    quietHoursEnd: 8,
    maxMessagesPerDay: 2,
    maxMessagesPerWeek: 5,
    unsubscribeRequired: true,
    transactionalWithoutConsent: true,
    notes: [
      'CASL requires express or implied consent for commercial electronic messages',
      'Must include unsubscribe mechanism in every message',
    ],
  },
  AU: {
    country: 'AU',
    name: 'Australia',
    explicitOptInRequired: true,
    doubleOptInRequired: false,
    quietHoursStart: 20,
    quietHoursEnd: 8,
    maxMessagesPerDay: 2,
    maxMessagesPerWeek: 5,
    unsubscribeRequired: true,
    transactionalWithoutConsent: true,
    notes: [
      'Spam Act 2003 requires consent for commercial electronic messages',
      'Must include functional unsubscribe facility',
    ],
  },
}

// Get the messaging rule for a country, falling back to conservative defaults.
export function getCountryMessagingRule(country?: string | null): CountryMessagingRule {
  if (country && COUNTRY_MESSAGING_RULES[country]) {
    return COUNTRY_MESSAGING_RULES[country]
  }
  // Conservative fallback: require opt-in, provide unsubscribe, respect quiet hours
  return {
    country: country || 'XX',
    name: country || 'Unknown',
    explicitOptInRequired: true,
    doubleOptInRequired: false,
    quietHoursStart: 21,
    quietHoursEnd: 8,
    maxMessagesPerDay: 2,
    maxMessagesPerWeek: 5,
    unsubscribeRequired: true,
    transactionalWithoutConsent: true,
    notes: ['Default conservative rules apply — verify against local regulations'],
  }
}

// Check if a message can be sent at the given local time for a country.
// Returns { allowed, reason }.
export function checkQuietHours(
  country: string | undefined,
  localHour: number,
): { allowed: boolean; reason?: string } {
  const rule = getCountryMessagingRule(country)
  if (rule.quietHoursStart == null || rule.quietHoursEnd == null) {
    return { allowed: true }
  }

  // Quiet hours wrap around midnight (e.g., 22:00 to 08:00)
  const { quietHoursStart, quietHoursEnd } = rule
  const inQuietHours =
    quietHoursStart > quietHoursEnd
      ? localHour >= quietHoursStart || localHour < quietHoursEnd
      : localHour >= quietHoursStart && localHour < quietHoursEnd

  if (inQuietHours) {
    return {
      allowed: false,
      reason: `Outside messaging hours (${quietHoursStart}:00-${quietHoursEnd}:00 local time)`,
    }
  }
  return { allowed: true }
}

// Get the merchant's local time hour from UTC and timezone offset.
export function getLocalHour(utcDate: Date, timezoneOffsetHours: number): number {
  const utcHour = utcDate.getUTCHours()
  let localHour = utcHour + timezoneOffsetHours
  while (localHour < 0) localHour += 24
  while (localHour >= 24) localHour -= 24
  return localHour
}

// Get all supported countries for messaging compliance.
export function getMessagingCountries(): Array<{ code: string; name: string }> {
  return Object.values(COUNTRY_MESSAGING_RULES).map((r) => ({ code: r.country, name: r.name }))
}
