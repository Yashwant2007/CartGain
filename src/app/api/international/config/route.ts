import { NextResponse } from 'next/server'
import { getSupportedCountries, resolveCurrency, resolveLocale, DEFAULT_COUNTRY, DEFAULT_CURRENCY, DEFAULT_LOCALE } from '@/lib/country'

export const dynamic = 'force-dynamic'

// GET /api/international/config
// Returns supported countries, currencies, locales, and defaults.
// Public endpoint — no auth required, used by international onboarding.
export async function GET() {
  try {
    const countries = getSupportedCountries()
    return NextResponse.json({
      countries,
      defaultCountry: DEFAULT_COUNTRY,
      defaultCurrency: DEFAULT_CURRENCY,
      defaultLocale: DEFAULT_LOCALE,
      currencyMap: Object.fromEntries(countries.map((c) => [c.code, c.currency])),
    })
  } catch (error) {
    console.error('International config error:', error)
    return NextResponse.json({ message: 'Something went wrong' }, { status: 500 })
  }
}

// POST /api/international/config/resolve
// Resolves currency and locale for a given country or store country.
// Body: { country?: string, storeCurrency?: string }
export async function POST(req: Request) {
  try {
    const body = await req.json()
    const { country, storeCurrency } = body as { country?: string; storeCurrency?: string }

    const resolvedCurrency = resolveCurrency(storeCurrency || undefined, country || undefined)
    const resolvedLocale = resolveLocale(country || undefined)

    return NextResponse.json({
      country: country || DEFAULT_COUNTRY,
      currency: resolvedCurrency,
      locale: resolvedLocale,
    })
  } catch (error) {
    console.error('International resolve error:', error)
    return NextResponse.json({ message: 'Something went wrong' }, { status: 500 })
  }
}
