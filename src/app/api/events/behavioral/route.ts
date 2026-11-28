import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import prisma from '@/lib/db'
import { checkSimpleRateLimit, clientIp } from '@/lib/rate-limit'
import { resolveActiveStoreIdByShopDomain } from '@/lib/stores/resolve-by-domain'

export const dynamic = 'force-dynamic'

const ALLOWED_EVENT_TYPES = new Set([
  'product_viewed',
  'product_engagement_threshold_reached',
  'product_viewed_again',
  'cart_item_added',
  'cart_updated',
  'checkout_started',
  'checkout_abandoned',
  'payment_failed',
  'payment_cancelled',
  'order_paid',
  'order_cancelled',
])

function isValidEmail(v: unknown): v is string {
  return typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)
}

function normalizePhone(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const digits = v.replace(/\D/g, '')
  if (digits.length < 8 || digits.length > 15) return null
  return `+${digits}`
}

function asOptionalString(value: unknown, max = 255): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed.slice(0, max)
}

function sanitizeProperties(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, unknown> = {}
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (out[key] !== undefined) continue
    if (Object.keys(out).length >= 20) break
    if (!/^[a-zA-Z0-9_.:-]{1,64}$/.test(key)) continue
    if (/email|phone|name|address|floor|minprice|margin/i.test(key)) continue
    if (typeof raw === 'string') out[key] = raw.slice(0, 200)
    else if (typeof raw === 'number' && Number.isFinite(raw)) out[key] = raw
    else if (typeof raw === 'boolean') out[key] = raw
  }
  return out
}

async function resolveStoreId(raw: unknown): Promise<string | null> {
  const value = asOptionalString(raw, 255)
  if (!value) return null
  const byId = await prisma.store.findUnique({ where: { id: value }, select: { id: true, isActive: true } })
  if (byId?.isActive) return byId.id
  return resolveActiveStoreIdByShopDomain(prisma, value)
}

export async function POST(req: NextRequest) {
  const ip = clientIp(req.headers)
  const rate = await checkSimpleRateLimit(`behavioral_event_${ip}`)
  if (!rate.allowed) {
    return NextResponse.json({ message: 'Too many requests' }, { status: 429 })
  }

  let body: any
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ message: 'Invalid JSON' }, { status: 400 })
  }

  const { storeId, sessionId, eventType, productId, variantId, cartId, checkoutId, orderId, properties, email, phone, customerId } = body || {}

  if (typeof eventType !== 'string' || !ALLOWED_EVENT_TYPES.has(eventType)) {
    return NextResponse.json({ message: 'Invalid eventType' }, { status: 400 })
  }

  const resolvedStoreId = await resolveStoreId(storeId)
  if (!resolvedStoreId) {
    return NextResponse.json({ message: 'Store not found or inactive' }, { status: 404 })
  }

  const userAgent = req.headers.get('user-agent') || null
  const normalizedEmail = isValidEmail(email) ? email.toLowerCase().trim() : null
  const normalizedPhone = normalizePhone(phone)

  try {
    const event = await prisma.behavioralEvent.create({
      data: {
        storeId: resolvedStoreId,
        sessionId: asOptionalString(sessionId, 128),
        customerId: asOptionalString(customerId, 128),
        email: normalizedEmail,
        phone: normalizedPhone,
        eventType,
        productId: asOptionalString(productId, 128),
        variantId: asOptionalString(variantId, 128),
        cartId: asOptionalString(cartId, 128),
        checkoutId: asOptionalString(checkoutId, 128),
        orderId: asOptionalString(orderId, 128),
        properties: sanitizeProperties(properties) as Prisma.InputJsonValue,
        ip,
        userAgent,
      },
    })

    return NextResponse.json({ ok: true, id: event.id })
  } catch (err) {
    console.error('behavioral event error')
    return NextResponse.json({ message: 'Failed to record event' }, { status: 500 })
  }
}
