import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/db'
import { logDataAccess } from '@/lib/data-protection'
import { checkSimpleRateLimit, clientIp } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

const incidentSchema = z.object({
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  component: z.string().min(1).max(100),
  operation: z.string().min(1).max(100),
  description: z.string().min(1).max(2000),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
})

// POST /api/security/incident
// Records a security incident. Authenticated merchants and system processes
// can report incidents. Rate-limited to prevent abuse.
export async function POST(req: NextRequest) {
  try {
    const rate = await checkSimpleRateLimit(`security_incident_${clientIp(req.headers)}`, {
      maxRequests: 10,
      windowMs: 60 * 60 * 1000, // 10 per hour per IP
    })
    if (!rate.allowed) {
      return NextResponse.json({ message: 'Too many requests' }, { status: 429 })
    }

    const session = await getServerSession(authOptions)
    const userId = session?.user?.id || null

    const body = await req.json()
    const parsed = incidentSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ message: 'Invalid request body' }, { status: 400 })
    }

    const { severity, component, operation, description, metadata } = parsed.data

    const incident = await prisma.errorLog.create({
      data: {
        level: severity === 'critical' ? 'critical' : severity === 'high' ? 'error' : 'warn',
        component: `security:${component}`,
        operation,
        message: description,
        stack: JSON.stringify(metadata),
        signature: `security::${component}::${operation}`,
        userId,
        environment: process.env.VERCEL_ENV || 'development',
      },
    })

    await logDataAccess({
      actorType: userId ? 'merchant' : 'system',
      actorId: userId || undefined,
      action: 'report',
      resourceType: 'security_incident',
      resourceId: incident.id,
      purpose: 'security incident report',
      metadata: { severity, component, operation },
    })

    return NextResponse.json({
      accepted: true,
      incidentId: incident.id,
      severity,
    })
  } catch (error) {
    console.error('Security incident error:', error)
    return NextResponse.json({ message: 'Something went wrong' }, { status: 500 })
  }
}

// GET /api/security/incident
// Lists security incidents for the authenticated user's stores.
export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 })
    }

    const incidents = await prisma.errorLog.findMany({
      where: {
        userId: session.user.id,
        component: { startsWith: 'security:' },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        level: true,
        component: true,
        operation: true,
        message: true,
        signature: true,
        createdAt: true,
      },
    })

    return NextResponse.json({ incidents })
  } catch (error) {
    console.error('Security incident list error:', error)
    return NextResponse.json({ message: 'Something went wrong' }, { status: 500 })
  }
}
