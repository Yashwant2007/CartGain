import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import prisma from '@/lib/db'
import { logDataAccess } from '@/lib/data-protection'

export const dynamic = 'force-dynamic'

const consentSchema = z.object({
  consentId: z.string().min(1).max(100),
  essential: z.boolean().default(true),
  analytics: z.boolean().default(false),
  marketing: z.boolean().default(false),
  functional: z.boolean().default(true),
  country: z.string().min(2).max(2).optional(),
  userAgent: z.string().optional(),
  ipHash: z.string().optional(),
})

// GET /api/cookies/consent?consentId=xxx
// Returns the cookie consent preferences for a given consent id.
export async function GET(req: NextRequest) {
  try {
    const consentId = req.nextUrl.searchParams.get('consentId')
    if (!consentId) {
      return NextResponse.json({ message: 'consentId is required' }, { status: 400 })
    }

    const consent = await prisma.cookieConsent.findUnique({
      where: { consentId },
      select: {
        consentId: true,
        essential: true,
        analytics: true,
        marketing: true,
        functional: true,
        country: true,
        consentAt: true,
        withdrawnAt: true,
      },
    })

    if (!consent) {
      return NextResponse.json({ consent: null })
    }

    return NextResponse.json({ consent })
  } catch (error) {
    console.error('Cookie consent GET error:', error)
    return NextResponse.json({ message: 'Something went wrong' }, { status: 500 })
  }
}

// POST /api/cookies/consent
// Records or updates cookie consent preferences.
// Body: { consentId, essential, analytics, marketing, functional, country?, userAgent?, ipHash? }
export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const parsed = consentSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ message: 'Invalid request body' }, { status: 400 })
    }

    const { consentId, essential, analytics, marketing, functional, country, userAgent, ipHash } = parsed.data

    const consent = await prisma.cookieConsent.upsert({
      where: { consentId },
      update: {
        essential,
        analytics,
        marketing,
        functional,
        country: country || null,
        userAgent: userAgent || null,
        ipHash: ipHash || null,
        consentAt: new Date(),
        withdrawnAt: null, // Re-consent clears withdrawal
      },
      create: {
        consentId,
        essential,
        analytics,
        marketing,
        functional,
        country: country || null,
        userAgent: userAgent || null,
        ipHash: ipHash || null,
      },
    })

    await logDataAccess({
      actorType: 'system',
      action: 'consent',
      resourceType: 'cookie_consent',
      resourceId: consentId,
      purpose: 'visitor cookie consent recorded',
      metadata: { essential, analytics, marketing, functional, country },
    })

    return NextResponse.json({
      consentId: consent.consentId,
      essential: consent.essential,
      analytics: consent.analytics,
      marketing: consent.marketing,
      functional: consent.functional,
      consentAt: consent.consentAt,
    })
  } catch (error) {
    console.error('Cookie consent POST error:', error)
    return NextResponse.json({ message: 'Something went wrong' }, { status: 500 })
  }
}

// DELETE /api/cookies/consent?consentId=xxx
// Withdraws cookie consent (marks as withdrawn, keeps audit trail).
export async function DELETE(req: NextRequest) {
  try {
    const consentId = req.nextUrl.searchParams.get('consentId')
    if (!consentId) {
      return NextResponse.json({ message: 'consentId is required' }, { status: 400 })
    }

    const consent = await prisma.cookieConsent.update({
      where: { consentId },
      data: {
        withdrawnAt: new Date(),
        analytics: false,
        marketing: false,
      },
    })

    await logDataAccess({
      actorType: 'system',
      action: 'withdraw',
      resourceType: 'cookie_consent',
      resourceId: consentId,
      purpose: 'visitor withdrew cookie consent',
    })

    return NextResponse.json({
      consentId: consent.consentId,
      withdrawnAt: consent.withdrawnAt,
    })
  } catch (error) {
    console.error('Cookie consent DELETE error:', error)
    return NextResponse.json({ message: 'Something went wrong' }, { status: 500 })
  }
}
