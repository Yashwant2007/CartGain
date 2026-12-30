import { NextResponse } from 'next/server'
import { getCountryMessagingRule, getMessagingCountries } from '@/lib/messaging-compliance'

export const dynamic = 'force-dynamic'

// GET /api/international/messaging-rules?country=IN
// Returns the messaging compliance rules for a country, or all countries if no country specified.
export async function GET(req: Request) {
  try {
    const url = new URL(req.url)
    const country = url.searchParams.get('country')

    if (country) {
      const rule = getCountryMessagingRule(country)
      return NextResponse.json({ rule })
    }

    return NextResponse.json({ rules: getMessagingCountries() })
  } catch (error) {
    console.error('Messaging rules error:', error)
    return NextResponse.json({ message: 'Something went wrong' }, { status: 500 })
  }
}
