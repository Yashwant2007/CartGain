import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/db'

export const dynamic = 'force-dynamic'

// GET /api/legal/acceptance?documentType=terms&documentVersion=2.0
// Returns whether the current merchant has accepted a specific document version.
// GET /api/legal/acceptance?all=1
// Returns all legal acceptance records for the current merchant.
export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 })
    }

    const all = req.nextUrl.searchParams.get('all') === '1'

    if (all) {
      const acceptances = await prisma.legalAcceptance.findMany({
        where: { userId: session.user.id },
        orderBy: { acceptedAt: 'desc' },
        select: {
          documentType: true,
          documentVersion: true,
          acceptedAt: true,
          storeId: true,
        },
      })
      return NextResponse.json({ acceptances })
    }

    const documentType = req.nextUrl.searchParams.get('documentType')
    const documentVersion = req.nextUrl.searchParams.get('documentVersion')

    if (!documentType || !documentVersion) {
      return NextResponse.json({ message: 'documentType and documentVersion are required' }, { status: 400 })
    }

    const acceptance = await prisma.legalAcceptance.findUnique({
      where: {
        userId_documentType_documentVersion: {
          userId: session.user.id,
          documentType,
          documentVersion,
        },
      },
    })

    return NextResponse.json({
      accepted: Boolean(acceptance),
      acceptedAt: acceptance?.acceptedAt || null,
      documentType,
      documentVersion,
    })
  } catch (error) {
    console.error('Legal acceptance error:', error)
    return NextResponse.json({ message: 'Something went wrong' }, { status: 500 })
  }
}
