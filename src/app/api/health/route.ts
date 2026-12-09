import { NextResponse } from 'next/server'
import crypto from 'crypto'
import prisma from '@/lib/db'
import { redisPing } from '@/lib/redis'
import { getAiHealth } from '@/lib/ai-client'
import { getEmailProviderStatus } from '@/lib/services/email'
import { currentEnvironment, currentRelease } from '@/lib/observability/version'
import {
  isWhatsAppConfigured,
  resolveWhatsAppAccessToken,
  resolveWhatsAppAppSecret,
  resolveWhatsAppUtilityTemplateName,
  resolveWhatsAppVerifyToken,
} from '@/lib/whatsapp/config'
import { whatsappSendTimeoutMs } from '@/lib/services/whatsapp'
import { getShopifyApiKey } from '@/lib/shopify-app-bridge'
import { bargainRequestMetrics, type StageLatency } from '@/lib/bargain/request-metrics'
import { featureFlagSnapshot, type FeatureFlag } from '@/lib/feature-flags'
import { normalizeStoreUrlAccessState } from '@/lib/recovery/checkout-url'
import {
  resolveOveragePrices,
  resolveShopifyPlanTerms,
  resolveUsageCap,
} from '@/lib/shopify-billing/plans'

export const dynamic = 'force-dynamic'

interface HealthStatus {
  status: 'ok' | 'degraded' | 'error'
  timestamp: string
  uptime: number
  environment: string
  release: string
  featureFlags: Record<FeatureFlag, boolean>
  checks: {
    database: { status: 'ok' | 'error'; latencyMs: number; error?: string }
    redis: { status: 'ok' | 'degraded' | 'error'; latencyMs?: number; error?: string }
    env: { status: 'ok' | 'degraded'; missing: string[]; unpadded?: boolean; optionalMissing?: boolean }
    ai: {
      status: 'ok' | 'degraded'
      activeTier: 'primary' | 'fallback' | 'none'
      primary: { configured: boolean; tripped: boolean }
      fallback: { configured: boolean; tripped: boolean }
      forceFallback: boolean
    }
    email: {
      status: 'ok' | 'degraded'
      resend: boolean
      smtp: boolean
      configured: boolean
      deliveryWebhook: boolean
    }
    whatsapp: {
      // Inbound/status webhooks are verified with the Meta app secret. Without
      // it Meta's delivery receipts and customer replies are rejected (401),
      // so recovery messages stay "sent" and STOP replies are not recorded.
      appSecret: boolean
      verifyToken: boolean
      configured: boolean
      /**
       * Which approved template the recovery sender will use, and the payload
       * shape it will build. The names are not secrets (they are Meta template
       * identifiers) and reporting them makes a payload mismatch diagnosable
       * from outside instead of looking like a silent send failure.
       */
      utilityTemplate: string | null
      reminderTemplate: string | null
      followupTemplate: string | null
      urgentTemplate: string | null
      paramFormat: 'named' | 'positional' | null
      paramNames: string | null
      imageHeader: boolean
      button: boolean
      sendTimeoutMs: number
    }
    shopify: {
      // Which app this deployment talks to. The client id is public (it ships
      // in the embedded app's HTML) but a fingerprint keeps the endpoint free
      // of configuration details while still making "the wrong app is
      // configured" diagnosable from the outside.
      apiKeyFingerprint: string | null
      appBridgeReady: boolean
    }
    billing: {
      status: 'ok' | 'degraded'
      /** True when the USD price set is complete, so a USD shop can subscribe. */
      usdConfigured: boolean
    }
    /** Level 2 protected customer data (AbandonedCheckout.abandonedCheckoutUrl) readiness. */
    protectedData: {
      /** Share of active stores that currently have Level 2 URL access granted/denied/unknown. */
      access: Record<string, number>
      /** True when every active store reports ACCESS_DENIED (approval may be pending). */
      allDenied: boolean
    }
    version: string
    performance: { stages: StageLatency[] }
  }
}

export async function GET() {
  const start = Date.now()

  const requiredVars = [
    'DATABASE_URL',
    'NEXTAUTH_URL',
    'NEXTAUTH_SECRET',
    'RESEND_API_KEY',
    'OPENAI_API_KEY',
    'ENCRYPTION_KEY',
    // Shopify drives installs, OAuth and every webhook delivery. When these
    // went missing nothing else reported it: the health check stayed green
    // while installs redirected to an error page and every webhook 401'd.
    'SHOPIFY_API_KEY',
    'SHOPIFY_API_SECRET',
  ]
  const optionalVars = [
    'WHATSAPP_BUSINESS_TOKEN',
    'WHATSAPP_PHONE_NUMBER_ID',
    'WHATSAPP_APP_SECRET',
    'WHATSAPP_VERIFY_TOKEN',
    'JOB_SECRET',
    'ALERT_EMAIL',
    // Redis is optional (rate-limiting/queue degrade to in-process fallbacks),
    // but its absence changes behaviour, so surface it rather than keep it a
    // silent configuration gap. SMTP is the email fallback path.
    'REDIS_URL',
    'EMAIL_SERVER_HOST',
    'EMAIL_SERVER_USER',
    // Without it the delivery webhook answers 401 and email rows never leave
    // "sent", so it is reported (never fatal) like the other integrations.
    'RESEND_WEBHOOK_SECRET',
    'EMAIL_SERVER_PASSWORD',
  ]

  const requiredMissing: string[] = []
  for (const key of requiredVars) {
    if (!process.env[key]) requiredMissing.push(key)
  }

  // Optional integrations (WhatsApp, email alerts, …) degrade gracefully when
  // unset, so their absence is reported but NEVER flips the overall status to
  // "degraded". Treating them as failures kept the endpoint permanently
  // "degraded", which trained everyone to ignore a signal that should mean
  // something.
  // WhatsApp credentials may be supplied under Meta/Facebook alias names; the
  // canonical names below are only "missing" when NO alias resolves.
  const optionalResolvers: Record<string, () => string | undefined> = {
    WHATSAPP_APP_SECRET: resolveWhatsAppAppSecret,
    WHATSAPP_VERIFY_TOKEN: resolveWhatsAppVerifyToken,
    WHATSAPP_BUSINESS_TOKEN: resolveWhatsAppAccessToken,
  }
  const optionalMissing: string[] = []
  for (const key of optionalVars) {
    const value = optionalResolvers[key] ? optionalResolvers[key]() : process.env[key]
    if (!value) optionalMissing.push(key)
  }

  // Secrets pasted into the Vercel dashboard frequently arrive with a
  // trailing newline. Read sites now trim, so this cannot silently break
  // HMAC again — but padding is a reliable tell that the value was pasted
  // rather than copied from the Partner Dashboard, and the same sloppiness
  // tends to affect other vars. Surface it instead of trusting it.
  const unpadded: string[] = []
  for (const key of [...requiredVars, ...optionalVars]) {
    const value = process.env[key]
    if (value && value !== value.trim()) unpadded.push(key)
  }

  // Names go to the logs, not the response: /api/health is unauthenticated, so
  // the response must not reveal which variables this app depends on.
  if (unpadded.length > 0) {
    console.warn(
      `[health] ${unpadded.length} env var(s) carry surrounding whitespace: ${unpadded.join(', ')}. ` +
      `Read sites trim, so these still work — re-paste them without padding.`,
    )
  }

  // Database check
  let dbStatus: HealthStatus['checks']['database'] = { status: 'ok', latencyMs: 0 }
  try {
    const dbStart = Date.now()
    await prisma.$queryRaw`SELECT 1`
    dbStatus.latencyMs = Date.now() - dbStart
  } catch {
    dbStatus = {
      status: 'error',
      latencyMs: Date.now() - start,
      error: 'Database unreachable',
    }
  }

  // Redis check. The Bull queue is disabled on Vercel (no worker), so ping
  // the Redis client directly instead of waiting on a queue connection.
  let redisStatus: HealthStatus['checks']['redis'] = { status: 'ok' }
  const redisLatency = await redisPing()
  if (redisLatency === null) {
    redisStatus = {
      status: 'degraded',
      error: 'Redis unavailable (using in-process fallbacks)',
    }
  } else {
    redisStatus.latencyMs = redisLatency
  }

  const ai = getAiHealth()
  const aiStatus: HealthStatus['checks']['ai'] = {
    status: ai.activeTier === 'none' ? 'degraded' : 'ok',
    activeTier: ai.activeTier,
    primary: { configured: ai.primary.configured, tripped: ai.primary.tripped },
    // /api/health is unauthenticated — never disclose the fallback provider's
    // model name or base URL (that would fingerprint our AI vendor/keys).
    fallback: {
      configured: ai.fallback.configured,
      tripped: ai.fallback.tripped,
    },
    forceFallback: ai.forceFallback,
  }

  // Transactional email: with no provider configured every verification/reset
  // and recovery email silently disappears. Resend-only setups also risk silent
  // drops unless the FROM domain is verified, so report the configuration and a
  // non-fatal warning (logged, never returned) without flipping overall status —
  // same treatment as the other optional integrations.
  const email = getEmailProviderStatus()
  const emailStatus: HealthStatus['checks']['email'] = {
    status: email.configured ? 'ok' : 'degraded',
    resend: email.resend,
    smtp: email.smtp,
    configured: email.configured,
    deliveryWebhook: Boolean(process.env.RESEND_WEBHOOK_SECRET),
  }

  const whatsappStatus: HealthStatus['checks']['whatsapp'] = {
    appSecret: Boolean(resolveWhatsAppAppSecret()),
    verifyToken: Boolean(resolveWhatsAppVerifyToken()),
    configured: isWhatsAppConfigured(),
    utilityTemplate: resolveWhatsAppUtilityTemplateName() || null,
    reminderTemplate: process.env.WHATSAPP_TEMPLATE_REMINDER || null,
    followupTemplate: process.env.WHATSAPP_TEMPLATE_FOLLOWUP || null,
    urgentTemplate: process.env.WHATSAPP_TEMPLATE_URGENT || null,
    paramFormat:
      (process.env.WHATSAPP_TEMPLATE_PARAM_FORMAT || '').trim().toLowerCase() === 'named'
        ? 'named'
        : (process.env.WHATSAPP_TEMPLATE_PARAM_FORMAT || '').trim()
          ? 'positional'
          : null,
    paramNames: process.env.WHATSAPP_TEMPLATE_PARAM_NAMES || null,
    imageHeader: process.env.WHATSAPP_TEMPLATE_IMAGE_HEADER === 'true',
    button: Boolean(process.env.WHATSAPP_TEMPLATE_BUTTON_BASE),
    sendTimeoutMs: whatsappSendTimeoutMs(),
  }

  // Billing configuration. A shop is billed in ITS OWN currency, so a missing
  // USD price set does not break INR merchants — but it silently makes every
  // USD shop un-buyable ("price not configured for this store currency"). The
  // names are never exposed (the endpoint is unauthenticated); only whether the
  // price set is complete is reported, so this class of misconfiguration is
  // visible instead of invisible.
  const usdBillingReady = Boolean(
    resolveShopifyPlanTerms('growth', 'monthly', 'USD') &&
    resolveShopifyPlanTerms('growth', 'yearly', 'USD') &&
    resolveShopifyPlanTerms('pro', 'monthly', 'USD') &&
    resolveShopifyPlanTerms('pro', 'yearly', 'USD') &&
    resolveUsageCap('growth', 'USD') &&
    resolveUsageCap('pro', 'USD') &&
    resolveOveragePrices('growth', 'USD') &&
    resolveOveragePrices('pro', 'USD'),
  )
  const billingStatus: HealthStatus['checks']['billing'] = {
    // Never fatal: INR merchants (the majority) are unaffected by a USD gap.
    status: usdBillingReady ? 'ok' : 'degraded',
    usdConfigured: usdBillingReady,
  }
  if (!usdBillingReady) {
    console.warn('[health] the USD billing price set is incomplete — USD shops cannot subscribe until it is configured')
  }

  // Level 2 protected customer data readiness: report how many active stores
  // currently have AbandonedCheckout.abandonedCheckoutUrl access granted vs
  // denied vs unknown. Informational only — the recovery pipeline degrades
  // honestly (storefront fallback) when access is denied, so this never flips
  // overall health.
  let accessCounts: Record<string, number> = {}
  let allDenied = false
  try {
    const stores = await prisma.store.findMany({
      where: { isActive: true },
      select: { abandonedCheckoutUrlAccess: true },
    })
    for (const s of stores) {
      const state = normalizeStoreUrlAccessState(s.abandonedCheckoutUrlAccess)
      accessCounts[state] = (accessCounts[state] || 0) + 1
    }
    allDenied = stores.length > 0 && accessCounts['ACCESS_DENIED'] === stores.length
  } catch {
    // Table may not exist yet (migration pending) or DB unreachable; report
    // empty rather than breaking the health endpoint.
    accessCounts = {}
    allDenied = false
  }

  // Which Shopify app this deployment is configured for. The client id is
  // public information (it is rendered into the embedded app's HTML), so a
  // short fingerprint is enough to tell "the wrong app is wired up" from the
  // outside without dumping configuration details.
  const shopifyApiKey = getShopifyApiKey()
  const shopifyApiKeyFingerprint = shopifyApiKey
    ? crypto.createHash('sha256').update(shopifyApiKey, 'utf8').digest('hex').slice(0, 12)
    : null

  const overall: HealthStatus['status'] =
    dbStatus.status === 'error' ? 'error' :
    requiredMissing.length > 0 || redisStatus.status === 'error' ? 'error' :
    redisStatus.status === 'degraded' || aiStatus.status === 'degraded' || emailStatus.status === 'degraded' ? 'degraded' :
    'ok'

  const body: HealthStatus = {
    status: overall,
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: currentEnvironment(),
    release: currentRelease(),
    featureFlags: featureFlagSnapshot(),
    checks: {
      database: dbStatus,
      redis: redisStatus,
      env: {
        status: requiredMissing.length === 0 ? 'ok' : 'degraded',
        // Never expose WHICH variables are missing — an attacker would learn our stack.
        missing: requiredMissing.length > 0 ? ['N'] : [],
        // Boolean only, for the same reason: a count or list would leak the stack.
        unpadded: unpadded.length > 0,
        // Optional integrations are missing but the app still works.
        optionalMissing: optionalMissing.length > 0,
      },
      ai: aiStatus,
      email: emailStatus,
      whatsapp: whatsappStatus,
      billing: billingStatus,
      shopify: {
        apiKeyFingerprint: shopifyApiKeyFingerprint,
        appBridgeReady: Boolean(shopifyApiKey),
      },
      protectedData: {
        access: accessCounts,
        allDenied,
      },
      version: '1.0.0',
      performance: { stages: bargainRequestMetrics.snapshot() },
    },
  }

  const statusCode = overall === 'error' ? 503 : overall === 'degraded' ? 200 : 200

  return NextResponse.json(body, { status: statusCode })
}
