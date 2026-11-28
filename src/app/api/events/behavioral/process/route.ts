import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { requireJobAuth } from '@/lib/job-auth'
import { redisSetNXOrNull } from '@/lib/redis'
import { resolveCustomerIdentity, createOrUpdateJourney } from '@/lib/recovery/journeys/service'

export const dynamic = 'force-dynamic'

const BEHAVIORAL_DEDUPE_TTL_MS = 24 * 60 * 60 * 1000
const behavioralProcessSeen = new Map<string, number>()

function seenInMemory(key: string): boolean {
  const now = Date.now()
  const expiresAt = behavioralProcessSeen.get(key)
  if (expiresAt && expiresAt > now) return true
  if (expiresAt) behavioralProcessSeen.delete(key)
  behavioralProcessSeen.set(key, now + BEHAVIORAL_DEDUPE_TTL_MS)
  if (behavioralProcessSeen.size > 5000) {
    behavioralProcessSeen.forEach((exp, k) => {
      if (behavioralProcessSeen.size <= 4000) return
      if (exp <= now) behavioralProcessSeen.delete(k)
    })
  }
  return false
}

async function claimBehavioralEvent(eventId: string): Promise<boolean> {
  const key = `behavioral:process:${eventId}`
  const claimed = await redisSetNXOrNull(key, '1', BEHAVIORAL_DEDUPE_TTL_MS)
  if (claimed === true) return true
  if (claimed === false) return false
  return !seenInMemory(key)
}

export async function POST(req: NextRequest): Promise<Response> {
  const auth = await requireJobAuth(req)
  if (auth) return auth

  try {
    const body = await req.json().catch(() => ({}))
    const storeId = typeof body.storeId === 'string' && body.storeId.trim() ? body.storeId.trim() : null
    const limit = Math.min(Math.max(Number(body.limit) || 50, 1), 200)

    const where: any = {
      eventType: { in: ['product_engagement_threshold_reached', 'cart_item_added', 'checkout_started', 'payment_failed', 'checkout_abandoned'] },
    }
    if (storeId) where.storeId = storeId

    const events = await prisma.behavioralEvent.findMany({
      where,
      orderBy: { occurredAt: 'desc' },
      take: limit,
    })

    let created = 0
    let deduped = 0
    for (const ev of events) {
      const shouldProcess = await claimBehavioralEvent(ev.id)
      if (!shouldProcess) {
        deduped++
        continue
      }

      const identity = await resolveCustomerIdentity({
        storeId: ev.storeId,
        shopifyCustomerId: ev.customerId,
        email: ev.email,
        phone: ev.phone,
      })

      if (ev.eventType === 'product_engagement_threshold_reached' && identity && ev.productId) {
        await createOrUpdateJourney({
          storeId: ev.storeId,
          journeyType: 'product_browse',
          customerIdentityId: identity.id,
          sessionId: ev.sessionId,
          productId: ev.productId,
          priority: 1,
          delayMinutes: 60,
          metadata: { source: 'behavioral', eventId: ev.id },
        })
        created++
        continue
      }

      if (ev.eventType === 'cart_item_added') {
        await createOrUpdateJourney({
          storeId: ev.storeId,
          journeyType: 'add_to_cart',
          customerIdentityId: identity?.id || null,
          sessionId: ev.sessionId,
          cartId: ev.cartId,
          productId: ev.productId,
          priority: 5,
          delayMinutes: 45,
          metadata: { source: 'behavioral', eventId: ev.id },
        })
        created++
        continue
      }

      if (ev.eventType === 'checkout_started' || ev.eventType === 'checkout_abandoned') {
        await createOrUpdateJourney({
          storeId: ev.storeId,
          journeyType: 'checkout_abandon',
          customerIdentityId: identity?.id || null,
          sessionId: ev.sessionId,
          cartId: ev.cartId,
          checkoutId: ev.checkoutId,
          priority: 10,
          delayMinutes: 30,
          metadata: { source: 'behavioral', eventId: ev.id },
        })
        created++
        continue
      }

      if (ev.eventType === 'payment_failed') {
        await createOrUpdateJourney({
          storeId: ev.storeId,
          journeyType: 'payment_failed',
          customerIdentityId: identity?.id || null,
          sessionId: ev.sessionId,
          cartId: ev.cartId,
          checkoutId: ev.checkoutId,
          priority: 15,
          delayMinutes: 15,
          metadata: { source: 'behavioral', eventId: ev.id },
        })
        created++
        continue
      }
    }

    return NextResponse.json({ ok: true, processed: events.length, created, deduped })
  } catch (err) {
    console.error('process behavioral journeys error')
    return NextResponse.json({ message: 'Failed' }, { status: 500 })
  }
}
