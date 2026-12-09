import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { checkRateLimit } from '@/lib/rate-limit'
import { track } from '@/lib/analytics/track'
import { captureError } from '@/lib/observability/logger'
import prisma from '@/lib/db'
import { assertAllowedShopifyHost } from '@/lib/shopify'

export const dynamic = 'force-dynamic'

const REVOKE_BODY_SCHEMA = {
  storeId: { type: 'string', optional: true },
  shop: { type: 'string', optional: true },
}

function validateRevokeBody(body: unknown): { storeId?: string; shop?: string } | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  if (b.storeId && typeof b.storeId !== 'string') return null
  if (b.shop && typeof b.shop !== 'string') return null
  if (!b.storeId && !b.shop) return null
  return { storeId: b.storeId as string | undefined, shop: b.shop as string | undefined }
}

export async function POST(req: NextRequest) {
  try {
    const rateLimitResult = await checkRateLimit('shopify-disconnect', {
      maxAttempts: 10,
      windowMs: 5 * 60 * 1000,
    })
    if (!rateLimitResult.success) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 })
    }

    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json()
    const parsed = validateRevokeBody(body)
    if (!parsed) {
      return NextResponse.json({ error: 'storeId or shop is required' }, { status: 400 })
    }

    let store: { id: string; userId: string; platform: string; domain: string | null; apiKey: string | null; shopifyRefreshToken: string | null } | null = null

    if (parsed.storeId) {
      store = await prisma.store.findUnique({ where: { id: parsed.storeId } })
    } else if (parsed.shop) {
      store = await prisma.store.findFirst({ where: { domain: parsed.shop, platform: 'shopify' } })
    }

    if (!store || store.userId !== session.user.id) {
      return NextResponse.json({ error: 'Store not found or not owned by the signed-in user' }, { status: 403 })
    }

    if (store.platform !== 'shopify') {
      return NextResponse.json({ error: 'Store is not a Shopify connection' }, { status: 400 })
    }

    if (!store.apiKey && !store.shopifyRefreshToken) {
      // Already disconnected — nothing to revoke locally, but still mark it.
      await prisma.store.update({
        where: { id: store.id },
        data: { isActive: false },
      })
      await track({
        name: 'cartgain_shopify_disconnect',
        userId: session.user.id,
        storeId: store.id,
        properties: { shop: store.domain, alreadyDisconnected: true },
      })
      return NextResponse.json({ disconnected: true, alreadyDisconnected: true })
    }

    // Decrypt the access token so we can ask Shopify to revoke it. If decryption
    // fails we still proceed to sever the local connection — revocation is
    // best-effort; the local deactivation is what matters for data safety.
    let accessToken: string | null = null
    const encryptedApiKey = store.apiKey
    if (encryptedApiKey) {
      try {
        const { decrypt } = await import('@/lib/encryption')
        accessToken = decrypt(encryptedApiKey)
      } catch {
        accessToken = null
      }
    }

    const apiKey = process.env.SHOPIFY_API_KEY
    const apiSecret = process.env.SHOPIFY_API_SECRET?.trim()
    const domain = store.domain
    let remoteRevoked = false
    let remoteError: string | null = null

    if (accessToken && apiKey && apiSecret && domain) {
      assertAllowedShopifyHost(`https://${domain}`)
      try {
        const res = await fetch(`https://${domain}/admin/oauth/access_token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(10000),
          body: JSON.stringify({
            grant_type: 'revoke',
            client_id: apiKey,
            client_secret: apiSecret,
            token: accessToken,
          }),
        })
        remoteRevoked = res.ok
        if (!res.ok) {
          remoteError = `Shopify revocation returned HTTP ${res.status}`
        }
      } catch (error) {
        remoteError = error instanceof Error ? error.message : 'Shopify revocation request failed'
      }
    }

    // Sever the local connection regardless of remote revocation outcome. A
    // failed remote revoke must not leave CartGain holding a usable token.
    await prisma.store.update({
      where: { id: store.id },
      data: {
        isActive: false,
        apiKey: null,
        shopifyRefreshToken: null,
        shopifyTokenExpiresAt: null,
      },
    })

    await track({
      name: 'cartgain_shopify_disconnect',
      userId: session.user.id,
      storeId: store.id,
      properties: {
        shop: store.domain,
        remoteRevoked,
        remoteError,
      },
    })

    return NextResponse.json({
      disconnected: true,
      storeId: store.id,
      shop: store.domain,
      remoteRevoked,
      ...(remoteError ? { remoteError } : {}),
    })
  } catch (error) {
    await captureError({
      level: 'error',
      component: 'oauth',
      operation: 'shopify_disconnect',
      error,
      req,
      persist: true,
      statusCode: 500,
    })
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
