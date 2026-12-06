import {
  bargainTotalTimeoutMs,
  classifyAiFailure,
  decorateForFallback,
  decorateForPrimary,
  fallbackTimeoutMs,
  modelForTier,
  primaryBaseUrl,
  primaryModelName,
  primaryTimeoutMs,
  resolvePrimaryModel,
} from '../ai-client'

function fakeChatCompletions(createImpl: jest.Mock) {
  return {
    chat: {
      completions: {
        create: createImpl,
      },
    },
  }
}

describe('bounded AI timeouts', () => {
  it('keeps the default reply inside the client request budget', () => {
    const original = { ...process.env }
    delete process.env.AI_PRIMARY_TIMEOUT_MS
    delete process.env.AI_FALLBACK_TIMEOUT_MS
    delete process.env.BARGAIN_AI_TOTAL_TIMEOUT_MS
    try {
      // The exact budgets are an operational knob (they move with provider
      // latency), so the test pins the guarantees instead of one number: the
      // primary stays short, the fallback is allowed more room, and one turn
      // never stacks more than the sum of both tiers.
      const primary = primaryTimeoutMs()
      const fallback = fallbackTimeoutMs()
      const total = bargainTotalTimeoutMs()
      expect(primary).toBeGreaterThanOrEqual(3_000)
      expect(primary).toBeLessThanOrEqual(8_000)
      expect(fallback).toBeGreaterThanOrEqual(primary)
      expect(fallback).toBeLessThanOrEqual(20_000)
      expect(total).toBeLessThanOrEqual(primary + fallback)
      expect(total).toBeLessThan(16_000)
    } finally {
      process.env = original
    }
  })
})

describe('primary provider (AICredits / Claude Haiku)', () => {
  const ORIGINAL = { ...process.env }

  afterEach(() => {
    process.env = { ...ORIGINAL }
    jest.resetModules()
  })

  it('defaults to the AICredits gateway and Claude Haiku', () => {
    delete process.env.AI_PRIMARY_BASE_URL
    delete process.env.OPENAI_BASE_URL
    delete process.env.AI_PRIMARY_MODEL

    expect(primaryBaseUrl()).toBe('https://api.aicredits.in/v1')
    expect(primaryModelName()).toBe('anthropic/claude-haiku-5.5')
    expect(modelForTier('primary')).toBe('anthropic/claude-haiku-5.5')
  })

  it('normalizes legacy stored model ids instead of forwarding them to AICredits', () => {
    delete process.env.AI_PRIMARY_MODEL

    expect(resolvePrimaryModel('gpt-4o-mini')).toBe('anthropic/claude-haiku-5.5')
    expect(resolvePrimaryModel('gpt-4o')).toBe('anthropic/claude-haiku-5.5')
    expect(resolvePrimaryModel('claude-haiku-5.5')).toBe('anthropic/claude-haiku-5.5')
    expect(resolvePrimaryModel('anthropic/claude-haiku-5.5')).toBe('anthropic/claude-haiku-5.5')
  })

  it('lets an explicit AI_PRIMARY_MODEL override the default', () => {
    process.env.AI_PRIMARY_MODEL = ' anthropic/claude-sonnet-5.5 '

    expect(primaryModelName()).toBe('anthropic/claude-sonnet-5.5')
    expect(modelForTier('primary', 'gpt-4o')).toBe('anthropic/claude-sonnet-5.5')
  })

  it('rewrites a legacy requested model and retries without an unsupported response_format', async () => {
    process.env.AI_PRIMARY_MODEL = ''
    const formatError = Object.assign(new Error('response_format is not supported'), { status: 400 })
    const create = jest
      .fn()
      .mockRejectedValueOnce(formatError)
      .mockResolvedValueOnce({ ok: true })

    const decorated = decorateForPrimary(fakeChatCompletions(create))
    const result = await (decorated as any).chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [],
      response_format: { type: 'json_object' },
    })

    expect(result).toEqual({ ok: true })
    expect(create.mock.calls[0][0].model).toBe('anthropic/claude-haiku-5.5')
    expect(create.mock.calls[0][0]).toHaveProperty('response_format')
    expect(create.mock.calls[1][0].model).toBe('anthropic/claude-haiku-5.5')
    expect(create.mock.calls[1][0]).not.toHaveProperty('response_format')
  })
})

describe('decorateForFallback', () => {
  it('overrides the requested model with the fallback model for every call', async () => {
    const create = jest.fn().mockResolvedValue({ ok: true })
    const decorated = decorateForFallback(fakeChatCompletions(create), 'llama-3.3-70b-versatile')

    await (decorated as any).chat.completions.create({ model: 'gpt-4o-mini', messages: [] })

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'llama-3.3-70b-versatile' }),
      undefined,
    )
    expect(create.mock.calls[0][0].model).not.toBe('gpt-4o-mini')
  })

  it('passes other request fields through unchanged', async () => {
    const create = jest.fn().mockResolvedValue({ ok: true })
    const decorated = decorateForFallback(fakeChatCompletions(create), 'llama-3.3-70b-versatile')
    const messages = [{ role: 'user', content: 'hi' }]

    await (decorated as any).chat.completions.create({ model: 'gpt-4o-mini', messages, temperature: 0.5 })

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ messages, temperature: 0.5 }), undefined)
  })

  it('forwards request options so provider calls can be aborted', async () => {
    const create = jest.fn().mockResolvedValue({ ok: true })
    const decorated = decorateForFallback(fakeChatCompletions(create), 'llama-3.3-70b-versatile')
    const options = { signal: new AbortController().signal }

    await (decorated as any).chat.completions.create({ model: 'gpt-4o-mini', messages: [] }, options)

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ model: 'llama-3.3-70b-versatile' }), options)
  })

  it('passes properties other than chat through to the raw client', () => {
    const client: any = fakeChatCompletions(jest.fn())
    client.someOtherProp = 'kept'
    const decorated: any = decorateForFallback(client, 'llama-3.3-70b-versatile')
    expect(decorated.someOtherProp).toBe('kept')
  })

  it('retries once without response_format when the provider rejects it (400)', async () => {
    const formatError = Object.assign(new Error('response_format is not supported'), { status: 400 })
    const create = jest
      .fn()
      .mockRejectedValueOnce(formatError)
      .mockResolvedValueOnce({ ok: true })

    const decorated = decorateForFallback(fakeChatCompletions(create), 'llama-3.3-70b-versatile')

    const result = await (decorated as any).chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [],
      response_format: { type: 'json_object' },
    })

    expect(result).toEqual({ ok: true })
    expect(create).toHaveBeenCalledTimes(2)
    expect(create.mock.calls[0][0]).toHaveProperty('response_format')
    expect(create.mock.calls[1][0]).not.toHaveProperty('response_format')
  })

  it('rethrows non-format errors without retrying', async () => {
    const rateError = Object.assign(new Error('rate limited'), { status: 429 })
    const create = jest.fn().mockRejectedValue(rateError)
    const decorated = decorateForFallback(fakeChatCompletions(create), 'llama-3.3-70b-versatile')

    await expect(
      (decorated as any).chat.completions.create({ model: 'gpt-4o-mini', messages: [] })
    ).rejects.toBe(rateError)
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('caps reasoning effort on gpt-oss so the answer fits the token budget', async () => {
    const create = jest.fn().mockResolvedValue({ ok: true })
    const decorated = decorateForFallback(fakeChatCompletions(create), 'openai/gpt-oss-120b')

    await (decorated as any).chat.completions.create({ model: 'gpt-4o', messages: [] })

    expect(create.mock.calls[0][0].reasoning_effort).toBe('low')
  })

  it('does not add reasoning_effort for non-reasoning fallback models', async () => {
    const create = jest.fn().mockResolvedValue({ ok: true })
    const decorated = decorateForFallback(fakeChatCompletions(create), 'llama-3.3-70b-versatile')

    await (decorated as any).chat.completions.create({ model: 'gpt-4o', messages: [] })

    expect(create.mock.calls[0][0]).not.toHaveProperty('reasoning_effort')
  })
})
describe('handleAiFailure trips the tier on provider failures', () => {
  const ORIGINAL = { ...process.env }

  afterEach(() => {
    process.env = { ...ORIGINAL }
    jest.resetModules()
  })

  it('trips the primary on a plain 429 rate-limit (no insufficient_quota code)', async () => {
    const { handleAiFailure } = await import('../ai-client')
    const { isTierTripped, resetQuotaBreakForTests } = await import('../ai-quota')
    resetQuotaBreakForTests()

    handleAiFailure({ status: 429, error: { code: 'rate_limit_exceeded' } }, 'test', undefined, 'primary')

    expect(isTierTripped('primary')).toBe(true)
  })

  it('cools a rate-limited tier briefly instead of disabling it for 15 minutes', async () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-10-28T10:00:00Z'))
    try {
      const { handleAiFailure } = await import('../ai-client')
      const { isTierTripped, resetQuotaBreakForTests, rateLimitBreakerMs } = await import('../ai-quota')
      resetQuotaBreakForTests()

      handleAiFailure({ status: 429, error: { code: 'rate_limit_exceeded' } }, 'test', undefined, 'fallback')

      expect(isTierTripped('fallback')).toBe(true)
      jest.setSystemTime(Date.now() + 31_000)
      expect(isTierTripped('fallback')).toBe(false)
      expect(rateLimitBreakerMs()).toBeLessThan(15 * 60_000)
    } finally {
      jest.useRealTimers()
    }
  })

  it('trips on other HTTP provider failures (401/403/404/500)', async () => {
    const { handleAiFailure } = await import('../ai-client')
    const { isTierTripped, resetQuotaBreakForTests } = await import('../ai-quota')

    for (const status of [401, 403, 404, 500, 503]) {
      resetQuotaBreakForTests()
      handleAiFailure({ status }, 'test', undefined, 'primary')
      expect(isTierTripped('primary')).toBe(true)
    }
  })

  it('does NOT trip on a 413 request-size error (handled by the compact retry)', async () => {
    const { handleAiFailure } = await import('../ai-client')
    const { isTierTripped, resetQuotaBreakForTests } = await import('../ai-quota')
    resetQuotaBreakForTests()

    handleAiFailure({ status: 413, error: { message: 'Request too large' } }, 'test', undefined, 'primary')

    expect(isTierTripped('primary')).toBe(false)
  })

  it('does NOT trip on a no-status timeout (one slow reply is not an outage)', async () => {
    const { handleAiFailure } = await import('../ai-client')
    const { isTierTripped, resetQuotaBreakForTests } = await import('../ai-quota')
    resetQuotaBreakForTests()

    handleAiFailure({ code: 'ETIMEDOUT', message: 'Request timed out.' }, 'test', undefined, 'primary')

    expect(isTierTripped('primary')).toBe(false)
  })

  it('does NOT trip on the SDK connection-timeout type either', async () => {
    const { handleAiFailure } = await import('../ai-client')
    const { isTierTripped, resetQuotaBreakForTests } = await import('../ai-quota')
    resetQuotaBreakForTests()

    handleAiFailure({ name: 'APIConnectionTimeoutError', message: 'Connection timed out.' }, 'test', undefined, 'primary')

    expect(isTierTripped('primary')).toBe(false)
  })

  it('trips when the provider is unreachable (connection error / refused)', async () => {
    const { handleAiFailure } = await import('../ai-client')
    const { isTierTripped, resetQuotaBreakForTests } = await import('../ai-quota')

    for (const err of [{ name: 'APIConnectionError' }, { code: 'ECONNREFUSED' }, { code: 'ENOTFOUND' }]) {
      resetQuotaBreakForTests()
      handleAiFailure(err, 'test', undefined, 'primary')
      expect(isTierTripped('primary')).toBe(true)
    }
  })
})

describe('unusable primary keeps the fallback serving', () => {
  const ORIGINAL = { ...process.env }

  afterEach(() => {
    process.env = { ...ORIGINAL }
    jest.resetModules()
    jest.useRealTimers()
  })

  it('keeps a revoked-key primary out of rotation well past the rate-limit window', async () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-12-01T10:00:00Z'))
    process.env.OPENAI_API_KEY = 'sk-revoked'
    process.env.AI_FALLBACK_API_KEY = 'fb-key'

    const { handleAiFailure, getAiClient } = await import('../ai-client')
    const { isTierTripped, resetQuotaBreakForTests } = await import('../ai-quota')
    resetQuotaBreakForTests()

    handleAiFailure({ status: 401 }, 'test', undefined, 'primary')

    jest.setSystemTime(Date.now() + 16 * 60_000)
    expect(isTierTripped('primary')).toBe(true)
    expect(getAiClient()?.tier).toBe('fallback')
  })

  it('also lengthens the exhausted-quota cooldown so the fallback stays primary', async () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-12-01T10:00:00Z'))
    process.env.OPENAI_API_KEY = 'sk-nocredits'
    process.env.AI_FALLBACK_API_KEY = 'fb-key'

    const { handleAiFailure, getAiClient } = await import('../ai-client')
    const { isTierTripped, resetQuotaBreakForTests } = await import('../ai-quota')
    resetQuotaBreakForTests()

    handleAiFailure({ status: 429, error: { code: 'insufficient_quota' } }, 'test', undefined, 'primary')

    jest.setSystemTime(Date.now() + 16 * 60_000)
    expect(isTierTripped('primary')).toBe(true)
    expect(getAiClient()?.tier).toBe('fallback')
  })

  it('reportAiUnusable cools a tier so the next call resolves the other tier', async () => {
    process.env.OPENAI_API_KEY = 'sk-primary'
    process.env.AI_FALLBACK_API_KEY = 'fb-key'

    const { reportAiUnusable, getAiClient } = await import('../ai-client')
    const { isTierTripped, resetQuotaBreakForTests } = await import('../ai-quota')
    resetQuotaBreakForTests()

    reportAiUnusable('primary')

    expect(isTierTripped('primary')).toBe(true)
    expect(getAiClient()?.tier).toBe('fallback')
  })
})

describe('provider env parsing (getAiHealth)', () => {
  const ORIGINAL = { ...process.env }

  afterEach(() => {
    process.env = { ...ORIGINAL }
    jest.resetModules()
  })

  it('trims a pasted base URL that has a leading space', async () => {
    // Shipped to production exactly like this. The OpenAI SDK concatenates
    // `${baseURL}/chat/completions`, so the leading space made every fallback
    // call throw on URL parse → tier breaker trips → the whole storefront
    // silently falls back to hard-coded templates.
    process.env.AI_FALLBACK_BASE_URL = ' https://api.groq.com/openai/v1'
    process.env.AI_FALLBACK_API_KEY = 'gsk_test'
    process.env.AI_FALLBACK_MODEL = ' openai/gpt-oss-120b '

    const { getAiHealth } = await import('../ai-client')
    const ai = getAiHealth()

    expect(ai.fallback.baseUrl).toBe('https://api.groq.com/openai/v1')
    expect(ai.fallback.model).toBe('openai/gpt-oss-120b')
    expect(ai.fallback.baseUrl.startsWith(' ')).toBe(false)
    expect(ai.fallback.configured).toBe(true)
  })

  it('treats a whitespace-only value as unset and falls back to the default', async () => {
    process.env.AI_FALLBACK_BASE_URL = '   '
    process.env.AI_FALLBACK_API_KEY = 'gsk_test'

    const { getAiHealth } = await import('../ai-client')
    const ai = getAiHealth()

    expect(ai.fallback.baseUrl).toBe('https://api.groq.com/openai/v1')
    expect(ai.fallback.model).toBe('openai/gpt-oss-120b')
  })

  it('trims the API key so a pasted newline does not look configured-but-broken', async () => {
    process.env.AI_FALLBACK_API_KEY = '\n  gsk_test  \n'

    const { getAiHealth } = await import('../ai-client')
    expect(getAiHealth().fallback.configured).toBe(true)
  })
})

describe('classifyAiFailure', () => {
  it('classifies timeout without tripping the breaker', () => {
    expect(classifyAiFailure({ name: 'APIConnectionTimeoutError' })).toEqual({
      category: 'timeout',
      status: undefined,
      fallbackEligible: true,
      tripBreaker: false,
    })
  })

  it('classifies credentials, rate limits and quota separately', () => {
    expect(classifyAiFailure({ status: 401 }).category).toBe('invalid_credentials')
    expect(classifyAiFailure({ status: 429 }).category).toBe('rate_limit')
    expect(classifyAiFailure({ status: 429, error: { code: 'insufficient_quota' } }).category).toBe('quota_exhausted')
    expect(classifyAiFailure({ status: 429, error: { code: 'insufficient_quota' } }).tripBreaker).toBe(true)
  })

  it('keeps oversized requests out of the outage breaker', () => {
    expect(classifyAiFailure({ status: 413 })).toEqual({
      category: 'request_too_large',
      status: 413,
      fallbackEligible: true,
      tripBreaker: false,
    })
  })

  it('classifies provider outages and connection failures', () => {
    expect(classifyAiFailure({ status: 503 }).category).toBe('provider_unavailable')
    expect(classifyAiFailure({ code: 'ECONNREFUSED' }).category).toBe('provider_unavailable')
    expect(classifyAiFailure({ name: 'APIConnectionError' }).category).toBe('provider_unavailable')
  })
})

describe('emergency tier probing', () => {
  const ORIGINAL = { ...process.env }

  afterEach(() => {
    process.env = { ...ORIGINAL }
    jest.resetModules()
  })

  it('probes a tripped primary once when no other tier is available', async () => {
    process.env.OPENAI_API_KEY = 'sk-test'
    delete process.env.AI_FALLBACK_API_KEY
    delete process.env.AI_FALLBACK_BASE_URL
    delete process.env.AI_FORCE_FALLBACK
    jest.resetModules()

    const { getAiClient, reportAiSuccess } = await import('../ai-client')
    const { isTierTripped, resetQuotaBreakForTests, tripTierBreaker } = await import('../ai-quota')
    resetQuotaBreakForTests()
    tripTierBreaker('primary')

    expect(getAiClient(undefined, { emergency: true })?.tier).toBe('primary')
    expect(getAiClient(undefined, { emergency: true })).toBeNull()
    reportAiSuccess('primary')
    expect(isTierTripped('primary')).toBe(false)
  })

  it('forces one fallback probe when both tiers are cooling down', async () => {
    process.env.OPENAI_API_KEY = 'sk-test'
    process.env.AI_FALLBACK_API_KEY = 'gsk-test'
    delete process.env.AI_FORCE_FALLBACK
    jest.resetModules()

    const { getFallbackAiClient, reportAiSuccess } = await import('../ai-client')
    const { isTierTripped, resetQuotaBreakForTests, tripTierBreaker } = await import('../ai-quota')
    resetQuotaBreakForTests()
    tripTierBreaker('primary')
    tripTierBreaker('fallback')

    expect(getFallbackAiClient({ force: true })?.tier).toBe('fallback')
    expect(getFallbackAiClient({ force: true })).toBeNull()
    reportAiSuccess('fallback')
    expect(isTierTripped('fallback')).toBe(false)
  })

  it('honours Retry-After for a rate-limited tier', async () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-11-26T10:00:00Z'))
    try {
      const { handleAiFailure } = await import('../ai-client')
      const { isTierTripped, resetQuotaBreakForTests } = await import('../ai-quota')
      resetQuotaBreakForTests()

      handleAiFailure(
        { status: 429, headers: { 'retry-after': '3' }, error: { code: 'rate_limit_exceeded' } },
        'test',
        undefined,
        'fallback',
      )
      expect(isTierTripped('fallback')).toBe(true)
      jest.setSystemTime(Date.now() + 2_000)
      expect(isTierTripped('fallback')).toBe(true)
      jest.setSystemTime(Date.now() + 2_000)
      expect(isTierTripped('fallback')).toBe(false)
    } finally {
      jest.useRealTimers()
    }
  })
})
