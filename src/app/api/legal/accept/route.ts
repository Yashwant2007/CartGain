import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/db'
import { z } from 'zod'

export const dynamic = 'force-dynamic'

const acceptSchema = z.object({
  documentType: z.enum(['terms', 'privacy', 'dpa', 'cookie', 'acceptable-use']),
  documentVersion: z.string().min(1).max(50),
  acceptedFrom: z.string().optional(), // IP address
})

// POST /api/legal/accept
// Records a merchant's acceptance of a legal document version.
// Body: { documentType, documentVersion, acceptedFrom? }
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json()
    const parsed = acceptSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ message: 'Invalid request body' }, { status: 400 })
    }

    const { documentType, documentVersion, acceptedFrom } = parsed.data

    // Get the user's primary store (if any)
    const store = await prisma.store.findFirst({
      where: { userId: session.user.id },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    })

    const acceptance = await prisma.legalAcceptance.upsert({
      where: {
        userId_documentType_documentVersion: {
          userId: session.user.id,
          documentType,
          documentVersion,
        },
      },
      update: {
        acceptedAt: new Date(),
        acceptedFrom: acceptedFrom || null,
        storeId: store?.id || null,
      },
      create: {
        userId: session.user.id,
        storeId: store?.id || null,
        documentType,
        documentVersion,
        acceptedFrom: acceptedFrom || null,
      },
    })

    return NextResponse.json({
      accepted: true,
      documentType: acceptance.documentType,
      documentVersion: acceptance.documentVersion,
      acceptedAt: acceptance.acceptedAt,
    })
  } catch (error) {
    console.error('Legal acceptance error:', error)
    return NextResponse.json({ message: 'Something went wrong' }, { status: 500 })
  }
}
