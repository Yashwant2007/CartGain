import OpenAI from 'openai'
import {
  AiTier,
  beginTierProbe,
  finishTierProbe,
  isTierTripped,
  tripTierBreaker,
  shouldLogQuota,
  isInsufficientQuotaError,
  rateLimitCooldownMs,
  nonRetryableBreakerMs,
  malformedOutputBreakerMs,
} from '@/lib/ai-quota'

export type { AiTier }

const userCooldowns = new Map<string, number>()
const MAX_COOLDOWN_MS = 300_000
const BASE_COOLDOWN_MS = 5_000

function isUserOnCooldown(userKey: string): boolean {
  const until = userCooldowns.get(userKey)
  if (!until) return false
  if (Date.now() < until) return true
  userCooldowns.delete(userKey)
  return false
}

function applyUserCooldown(userKey: string, durationMs = BASE_COOLDOWN_MS): void {
  const existing = userCooldowns.get(userKey) || 0
  const next = Date.now() + durationMs
  userCooldowns.set(userKey, Math.max(existing, next))
  if (userCooldowns.size > 10000) {
    const now = Date.now()
    const toDelete: string[] = []
    userCooldowns.forEach((v, k) => { if (now >= v) toDelete.push(k) })
    toDelete.forEach(k => userCooldowns.delete(k))
  }
}

let primaryClient: OpenAI | null = null
let fallbackClient: OpenAI | null = null

const DEFAULT_PRIMARY_BASE_URL = 'https://api.aicredits.in/v1'
const DEFAULT_PRIMARY_MODEL = 'anthropic/claude-haiku-5.5'
const DEFAULT_FALLBACK_BASE_URL = 'https://api.groq.com/openai/v1'
const DEFAULT_PRIMARY_TIMEOUT_MS = 6_000
const DEFAULT_FALLBACK_TIMEOUT_MS = 12_000
// Our own primary/fallback failover already covers provider errors. The
// OpenAI SDK's default two retries stack on top of that and can add 10+ seconds
// to a single reply when a provider sends `retry-after`, so fail over now.
const DEFAULT_PROVIDER_MAX_RETRIES = 0
// openai/gpt-oss-120b: 131K context (handles the large bargain system prompt),
// JSON Object Mode (matches our response_format: json_object), strong reasoning
// (best for negotiation depth), available on Groq free tier. NOTE: the previous
// default llama-3.3-70b-versatile was deprecated by Groq (shutdown 08/16/26).
const DEFAULT_FALLBACK_MODEL = 'openai/gpt-oss-120b'

/**
 * Provider config is typed by hand into the Vercel dashboard, so a stray
 * leading/trailing space is a routine accident. We shipped exactly that:
 * `AI_FALLBACK_BASE_URL=" https://api.groq.com/openai/v1"`. The OpenAI SDK
 * builds request URLs by concatenation, so a leading space makes every
 * fallback call throw on URL parse — which trips the tier breaker and drops
 * the whole storefront back onto hard-coded templates, silently. Trim every
 * provider value and treat an empty-after-trim value as unset.
 */
function envTrimmed(name: string): string | undefined {
  const raw = process.env[name]
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function primaryApiKey(): string | undefined {
  return (
    envTrimmed('AI_PRIMARY_API_KEY') ??
    envTrimmed('AICREDITS_API_KEY') ??
    envTrimmed('OPENAI_API_KEY')
  )
}

export function primaryBaseUrl(): string {
  return envTrimmed('AI_PRIMARY_BASE_URL') ?? envTrimmed('OPENAI_BASE_URL') ?? DEFAULT_PRIMARY_BASE_URL
}

function isClaudeModelId(value: string): boolean {
  return /^anthropic\/claude-/i.test(value) || /^claude-/i.test(value)
}

/**
 * Resolve the model sent to the primary tier. The deployed default is Claude
 * Haiku through the AICredits OpenAI-compatible gateway; legacy stored model
 * ids (gpt-4o-mini, gpt-4o) must not be forwarded to that provider. A merchant
 * or operator can explicitly choose another provider/model with AI_PRIMARY_MODEL.
 */
export function resolvePrimaryModel(requested?: string): string {
  const configured = envTrimmed('AI_PRIMARY_MODEL')
  if (configured) return configured
  const candidate = typeof requested === 'string' ? requested.trim() : ''
  if (candidate && isClaudeModelId(candidate)) {
    return candidate.startsWith('anthropic/') ? candidate : `anthropic/${candidate}`
  }
  return DEFAULT_PRIMARY_MODEL
}

export function primaryModelName(): string {
  return resolvePrimaryModel()
}

export function modelForTier(tier: AiTier, requestedPrimaryModel?: string): string {
  return tier === 'fallback' ? fallbackModel() : resolvePrimaryModel(requestedPrimaryModel)
}

export function primaryProviderName(): string {
  try {
    return new URL(primaryBaseUrl()).hostname
  } catch {
    return 'invalid-config'
  }
}

function fallbackBaseUrl(): string {
  return envTrimmed('AI_FALLBACK_BASE_URL') ?? DEFAULT_FALLBACK_BASE_URL
}

function fallbackModel(): string {
  return envTrimmed('AI_FALLBACK_MODEL') ?? DEFAULT_FALLBACK_MODEL
}

function timeoutFromEnv(name: string, fallback: number): number {
  const raw = envTrimmed(name)
  if (!raw) return fallback
  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(60_000, Math.max(1_000, Math.round(parsed)))
}

export function primaryTimeoutMs(): number {
  return timeoutFromEnv('AI_PRIMARY_TIMEOUT_MS', DEFAULT_PRIMARY_TIMEOUT_MS)
}

export function fallbackTimeoutMs(): number {
  return timeoutFromEnv('AI_FALLBACK_TIMEOUT_MS', DEFAULT_FALLBACK_TIMEOUT_MS)
}

// One shopper turn must never stack 6s primary + 12s fallback + primary
// retries. Every attempt shares this deadline; the provider call gets only the
// time left in the budget.
const DEFAULT_BARGAIN_TOTAL_TIMEOUT_MS = 12_000

export function bargainTotalTimeoutMs(): number {
  return timeoutFromEnv('BARGAIN_AI_TOTAL_TIMEOUT_MS', DEFAULT_BARGAIN_TOTAL_TIMEOUT_MS)
}

function providerMaxRetries(): number {
  const raw = envTrimmed('AI_PROVIDER_MAX_RETRIES')
  if (!raw) return DEFAULT_PROVIDER_MAX_RETRIES
  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) return DEFAULT_PROVIDER_MAX_RETRIES
  return Math.min(2, Math.max(0, Math.round(parsed)))
}

export function fallbackModelName(): string {
  return fallbackModel()
}

export function fallbackProviderName(): string {
  try {
    return new URL(fallbackBaseUrl()).hostname
  } catch {
    return 'invalid-config'
  }
}

function isFormatUnsupported(err: any): boolean {
  const msg = `${err?.error?.message ?? err?.message ?? ''}`.toLowerCase()
  return Boolean(msg && /(response_format|json|structured|format|parameter)/i.test(msg))
}

/**
 * OpenAI-compatible gateways do not all implement every OpenAI request field.
 * When a provider names an unsupported optional parameter on a 400, retry once
 * without it instead of failing every customer turn. This is compatibility
 * only: required fields (model, messages) are never removed.
 */
function compatibilityRetryRequest(req: any, err: any): any | null {
  if (err?.status !== 400) return null
  const msg = `${err?.error?.message ?? err?.message ?? ''}`.toLowerCase()
  if (!msg) return null

  const retry: any = { ...req }
  let changed = false
  for (const key of ['response_format', 'presence_penalty', 'frequency_penalty', 'reasoning_effort']) {
    if (retry[key] != null && msg.includes(key)) {
      delete retry[key]
      changed = true
    }
  }
  if (retry.max_completion_tokens != null && msg.includes('max_completion_tokens')) {
    retry.max_tokens = retry.max_completion_tokens
    delete retry.max_completion_tokens
    changed = true
  }
  if (!changed && req.response_format && isFormatUnsupported(err)) {
    delete retry.response_format
    changed = true
  }
  return changed ? retry : null
}

export function decorateForPrimary(client: any): OpenAI {
  const rawCreate = client.chat.completions.create.bind(client.chat.completions)

  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === 'chat') {
        return {
          completions: {
            create: async (params: any, options?: any) => {
              const req: any = {
                ...params,
                model: resolvePrimaryModel(typeof params?.model === 'string' ? params.model : undefined),
              }
              try {
                return await rawCreate(req, options)
              } catch (err: any) {
                const retry = compatibilityRetryRequest(req, err)
                if (retry) return await rawCreate(retry, options)
                throw err
              }
            },
          },
        }
      }
      return Reflect.get(target, prop, receiver)
    },
  })
}

export function decorateForFallback(client: any, requestedModel: string): OpenAI {
  const model = requestedModel || fallbackModel()
  const rawCreate = client.chat.completions.create.bind(client.chat.completions)

  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === 'chat') {
        return {
          completions: {
            create: async (params: any, options?: any) => {
              const req: any = { ...params, model }
              // Groq's gpt-oss models are reasoning models: at the default
              // effort the hidden reasoning can eat the whole completion
              // budget, leaving `content` empty and dropping the shopper onto
              // template replies. Cap the effort so the negotiation JSON always
              // makes it out. Only applies to gpt-oss (other fallback models
              // would reject the parameter).
              if (/gpt-oss/i.test(model) && req.reasoning_effort == null) {
                req.reasoning_effort = 'low'
              }
              try {
                return await rawCreate(req, options)
              } catch (err: any) {
                const retry = compatibilityRetryRequest(req, err)
                if (retry) return await rawCreate(retry, options)
                throw err
              }
            },
          },
        }
      }
      return Reflect.get(target, prop, receiver)
    },
  })
}

function makePrimaryClient(): OpenAI | null {
  const key = primaryApiKey()
  if (!key) return null
  if (!primaryClient) {
    const client = new OpenAI({
      apiKey: key,
      baseURL: primaryBaseUrl(),
      timeout: primaryTimeoutMs(),
      maxRetries: providerMaxRetries(),
    })
    primaryClient = decorateForPrimary(client)
  }
  return primaryClient
}

function makeFallbackClient(): OpenAI | null {
  if (fallbackClient) return fallbackClient
  const fallbackKey = envTrimmed('AI_FALLBACK_API_KEY')
  if (!fallbackKey) return null
  const client = new OpenAI({
    apiKey: fallbackKey,
    baseURL: fallbackBaseUrl(),
    timeout: fallbackTimeoutMs(),
    maxRetries: providerMaxRetries(),
  })
  fallbackClient = decorateForFallback(client, fallbackModel())
  return fallbackClient
}

export type AiResolved = { client: OpenAI; tier: AiTier }

function forceFallbackEnabled(): boolean {
  const value = envTrimmed('AI_FORCE_FALLBACK')
  return value === 'true' || value === '1'
}

export type AiClientOptions = {
  force?: boolean
  emergency?: boolean
  probeStarted?: boolean
  bypassBreaker?: boolean
}

export function getPrimaryAiClient(options: AiClientOptions = {}): AiResolved | null {
  if (forceFallbackEnabled() && !options.force) return null
  const key = primaryApiKey()
  if (!key) return null
  if (isTierTripped('primary') && !options.bypassBreaker) {
    if (!options.force) return null
    if (!options.probeStarted && !beginTierProbe('primary')) return null
  }
  const client = makePrimaryClient()
  return client ? { client, tier: 'primary' } : null
}

export function getAiClient(userKey?: string, options: AiClientOptions = {}): AiResolved | null {
  if (userKey && !options.emergency && isUserOnCooldown(userKey)) return null

  const primary = getPrimaryAiClient(options)
  if (primary) return primary

  if (isTierTripped('fallback') && options.force && !options.probeStarted && !options.bypassBreaker && !beginTierProbe('fallback')) return null
  if (!isTierTripped('fallback') || options.force || options.bypassBreaker) {
    const fbClient = makeFallbackClient()
    if (fbClient) return { client: fbClient, tier: 'fallback' }
  }

  if (options.emergency) return getPrimaryAiClient({ force: true })
  return null
}

/**
 * Resolve ONLY the fallback tier. Used when the primary failed with a
 * non-tripping error (for example a timeout) but the request can still be
 * completed inside the overall latency budget.
 */
export function getFallbackAiClient(options: AiClientOptions = {}): AiResolved | null {
  if (isTierTripped('fallback') && !options.bypassBreaker) {
    if (!options.force) return null
    if (!options.probeStarted && !beginTierProbe('fallback')) return null
  }
  const fbClient = makeFallbackClient()
  return fbClient ? { client: fbClient, tier: 'fallback' } : null
}

export type AiFailureCategory =
  | 'timeout'
  | 'rate_limit'
  | 'quota_exhausted'
  | 'invalid_credentials'
  | 'request_too_large'
  | 'provider_unavailable'
  | 'malformed_output'
  | 'unknown'

export interface AiFailureClassification {
  category: AiFailureCategory
  status?: number
  /** Safe to try the other provider tier for this same request. */
  fallbackEligible: boolean
  /** The failed tier should be temporarily removed from rotation. */
  tripBreaker: boolean
}

export function classifyAiFailure(err: any): AiFailureClassification {
  const status: number | undefined = err?.status ?? err?.statusCode
  const name: string | undefined = err?.name
  const code: string | undefined = err?.code
  const quota = isInsufficientQuotaError(err)
  const timeout =
    name === 'APIConnectionTimeoutError' ||
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    code === 'ETIMEDOUT'
  const connection =
    name === 'APIConnectionError' ||
    ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH'].includes(
      code ?? '',
    )

  if (status === 413) {
    return { category: 'request_too_large', status, fallbackEligible: true, tripBreaker: false }
  }
  if (timeout) {
    return { category: 'timeout', status, fallbackEligible: true, tripBreaker: false }
  }
  if (quota) {
    return { category: 'quota_exhausted', status, fallbackEligible: true, tripBreaker: true }
  }
  if (status === 429) {
    return { category: 'rate_limit', status, fallbackEligible: true, tripBreaker: true }
  }
  if (status === 401 || status === 403) {
    return { category: 'invalid_credentials', status, fallbackEligible: true, tripBreaker: true }
  }
  if (connection || (typeof status === 'number' && status >= 500)) {
    return { category: 'provider_unavailable', status, fallbackEligible: true, tripBreaker: true }
  }
  if (typeof status === 'number' && status >= 400) {
    return { category: 'unknown', status, fallbackEligible: true, tripBreaker: true }
  }
  return { category: 'unknown', status, fallbackEligible: true, tripBreaker: false }
}

export function handleAiFailure(
  err: any,
  context: string,
  userKey: string | undefined,
  tier: AiTier,
): AiFailureClassification {
  const classification = classifyAiFailure(err)
  const status = classification.status
  finishTierProbe(tier, false)
  // A slow reply is NOT an outage: tripping a tier for 15 minutes because of one
  // timeout would push every shopper onto the fallback, so timeouts stay local.
  if (classification.tripBreaker) {
    // A 429 is transient. Honour the provider's Retry-After when present, then
    // fall back to a short cooldown instead of a 15-minute outage. A bad key or
    // an exhausted account will not recover by itself, so keep that tier out of
    // rotation for much longer and let the fallback carry every turn.
    const breakerMs =
      classification.category === 'rate_limit'
        ? rateLimitCooldownMs(err)
        : classification.category === 'invalid_credentials' || classification.category === 'quota_exhausted'
          ? nonRetryableBreakerMs()
          : undefined
    tripTierBreaker(tier, Date.now(), breakerMs)
    if (tier === 'fallback' && userKey) applyUserCooldown(userKey, MAX_COOLDOWN_MS)
    if (shouldLogQuota()) {
      const reason =
        classification.category === 'quota_exhausted'
          ? 'credits exhausted'
          : classification.category === 'rate_limit'
            ? 'HTTP 429'
            : classification.category === 'invalid_credentials'
              ? `HTTP ${status ?? 401}`
              : classification.category === 'provider_unavailable'
                ? status
                  ? `HTTP ${status}`
                  : 'provider unreachable'
                : status
                  ? `HTTP ${status}`
                  : classification.category
      console.warn(
        `[AI] ${context}: ${tier} tier failing (${reason}) — ${
          tier === 'primary' ? 'switching to fallback provider' : 'falling back to heuristics'
        }`
      )
    }
  } else {
    console.error(`[AI] ${context}: ${classification.category}`, err)
  }
  return classification
}

export function reportAiSuccess(tier: AiTier): void {
  finishTierProbe(tier, true)
}

/**
 * The provider returned a 2xx but no usable reply (empty content, or a non-JSON
 * blob with no salvageable prose). That is a real fault for the next turns too,
 * so mark the tier unhealthy instead of clearing its breaker: the next request
 * must fail over to the healthy fallback rather than paying the same empty
 * round-trip again and again. Never exposes provider internals to the shopper.
 */
export function reportAiUnusable(tier: AiTier): void {
  finishTierProbe(tier, false)
  tripTierBreaker(tier, Date.now(), malformedOutputBreakerMs())
}

export function getAiHealth() {
  const primaryConfigured = Boolean(primaryApiKey())
  const fallbackConfigured = Boolean(envTrimmed('AI_FALLBACK_API_KEY'))
  const primaryTripped = isTierTripped('primary')
  const fallbackTripped = isTierTripped('fallback')
  const forceFallback = envTrimmed('AI_FORCE_FALLBACK') === 'true' || envTrimmed('AI_FORCE_FALLBACK') === '1'
  const activeTier =
    !forceFallback && primaryConfigured && !primaryTripped
      ? 'primary'
      : fallbackConfigured && !fallbackTripped
      ? 'fallback'
      : 'none'
  return {
    primary: {
      configured: primaryConfigured,
      tripped: primaryTripped,
      baseUrl: primaryBaseUrl(),
      model: primaryModelName(),
      provider: primaryProviderName(),
      timeoutMs: primaryTimeoutMs(),
    },
    fallback: {
      configured: fallbackConfigured,
      tripped: fallbackTripped,
      baseUrl: fallbackBaseUrl(),
      model: fallbackModel(),
      provider: fallbackProviderName(),
      timeoutMs: fallbackTimeoutMs(),
    },
    forceFallback,
    activeTier,
  } as const
}

export function resetAiClientsForTests(): void {
  primaryClient = null
  fallbackClient = null
  userCooldowns.clear()
}