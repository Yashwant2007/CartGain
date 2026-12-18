/**
 * Provider failover, end to end, through the real `negotiateStep`.
 *
 * Both shopper surfaces — the storefront widget (`/api/bargain/offer`) and the
 * /demo negotiation window (`/api/bargain/demo`) — negotiate through this one
 * function, so proving failover here proves it for both. The thing that matters
 * is not merely "the fallback is configured" (that is what `/api/health` shows)
 * but that a primary outage is absorbed *inside the same request*: the shopper
 * gets a real model reply from Groq instead of a canned template line.
 */
import { negotiateStep, type NegotiationContext } from '@/lib/services/bargain'
import { resetQuotaBreakForTests, isTierTripped } from '@/lib/ai-quota'
import * as quota from '@/lib/ai-quota'

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    bargainConfig: { findUnique: jest.fn().mockResolvedValue(null) },
    bargainProduct: { findUnique: jest.fn().mockResolvedValue(null) },
  },
}))

jest.mock('@/lib/analytics/track', () => ({
  track: jest.fn(),
}))

const ORIGINAL_ENV = { ...process.env }
const makeCreate = () => jest.fn()

/** Records which model + host each call went out on, keyed by model name. */
let sentModels: string[] = []
let ctorBaseUrls: (string | undefined)[] = []

jest.mock('openai', () => ({
  __esModule: true,
  default: class {
    baseURL?: string
    chat: any
    constructor(opts: any) {
      ctorBaseUrls.push(opts?.baseURL)
      this.chat = {
        completions: {
          create: (req: any) => {
            sentModels.push(req?.model)
            return (globalThis as any).__nextCreate(req)
          },
        },
      }
    }
  },
}))

function setEnv(vars: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
}

function ctx(over: Partial<NegotiationContext> = {}): NegotiationContext {
  return {
    storeName: 'Test Store',
    currencySymbol: '₹',
    originalPrice: 100,
    minPrice: 80,
    attemptsUsed: 1,
    maxAttempts: 3,
    persona: 'friendly_shopkeeper',
    ...over,
  }
}

function modelReply(counterOffer: number, extra: Record<string, unknown> = {}) {
  return {
    choices: [{ message: { content: JSON.stringify({ reply: 'Groq answered you.', decision: 'counter', counterOffer, ...extra }) } }],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  }
}

beforeEach(() => {
  jest.resetModules()
  quota.resetQuotaBreakForTests()
  process.env = { ...ORIGINAL_ENV }
  sentModels = []
  ctorBaseUrls = []
  setEnv({
    OPENAI_API_KEY: 'sk-primary',
    AI_FALLBACK_API_KEY: 'fb-key',
    AI_FALLBACK_BASE_URL: 'https://api.groq.com/openai/v1',
    AI_FALLBACK_MODEL: 'openai/gpt-oss-120b',
    AI_PRIMARY_MODEL: 'gpt-4o',
  })
})

afterAll(() => {
  process.env = { ...ORIGINAL_ENV }
})

describe('primary outage is absorbed inside the same request', () => {
  it('lets the model answer a convince-me request, and keeps the pitch honest when it is down', async () => {
    ;(globalThis as any).__nextCreate = jest.fn(async () => {
      throw new Error('provider unavailable')
    })

    const res = await negotiateStep(ctx(), [], 'broooo convince me to buy this product', undefined, 'sess-value-pitch')

    // The model IS asked now (AI first) - the template is only the offline
    // fallback, and the sales-pitch flag survives the degraded path.
    expect(sentModels.length).toBeGreaterThan(0)
    expect(res.reply).toMatch(/verified|honestly confirm|can confirm|stand behind|won't guess|break down|rundown|fair question/i)
    expect(res.reply).not.toMatch(/what price are you thinking/i)
    expect((res.metadata as any)?.aiSource).toBe('emergency')
    expect((res.metadata as any)?.salesPitchRequest).toBe(true)
  })

  it('answers a conversational turn with the model reply instead of a canned template', async () => {
    ;(globalThis as any).__nextCreate = jest.fn(async () => ({
      choices: [{ message: { content: JSON.stringify({ reply: 'Hey! The Trail Shoes are great for long walks - want the details?', decision: 'chat' }) } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }))

    const res = await negotiateStep(ctx({ productTitle: 'Trail Shoes' }), [], 'hello', undefined, 'sess-greeting')

    expect(res.reply).toContain('Trail Shoes')
    expect(res.reply).not.toMatch(/How can I help you with/i)
    expect((res.metadata as any)?.aiSource).toBe('primary')
    expect(sentModels).toEqual(['gpt-4o'])
  })

  it('does not repeat the Batman reply when the next turn asks for a Dark Knight pitch', async () => {
    ;(globalThis as any).__nextCreate = jest.fn(async () => {
      throw new Error('provider unavailable')
    })

    const first = await negotiateStep(ctx(), [], 'i am batman', undefined, 'sess-batman-first')
    const second = await negotiateStep(ctx(), [
      { role: 'customer', content: 'i am batman' },
      { role: 'ai', content: first.reply },
    ], 'pitch me for this product as i am the dark knight', undefined, 'sess-batman-second')

    expect(second.reply).not.toBe(first.reply)
    expect(second.reply).toMatch(/Dark Knight framing noted/i)
    expect(second.reply).toMatch(/I won't invent reasons|verified|stand behind/i)
    expect(second.reply).not.toMatch(/one callback|plot twist|Batman is back again/i)
    expect(sentModels.length).toBeGreaterThan(0)
  })

  it('rewrites an identical model reply instead of serving it twice', async () => {
    ;(globalThis as any).__nextCreate = jest.fn(async () => ({
      choices: [{ message: { content: JSON.stringify({ reply: 'The exact same sentence.', decision: 'chat' }) } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }))

    const res = await negotiateStep(
      ctx(),
      [{ role: 'ai', content: 'The exact same sentence.' }],
      'I was thinking about how this fits a busy week',
      undefined,
      'sess-ai-repeat',
    )

    expect(res.reply).not.toBe('The exact same sentence.')
    expect(sentModels.length).toBeGreaterThan(0)
  })

  it('serves a real Groq reply when OpenAI returns insufficient quota', async () => {
    // First call (primary) dies with the exact error that degraded the
    // storefront; the retry must land on the Groq tier.
    ;(globalThis as any).__nextCreate = jest.fn(async (req: any) => {
      if (req.model === 'gpt-4o') {
        throw { status: 429, error: { code: 'insufficient_quota', message: 'You exceeded your current quota' } }
      }
      return modelReply(90)
    })

    const res = await negotiateStep(ctx(), [{ role: 'customer', content: 'hi' }], 'can you do 90?', 90, 'sess-1')

    expect(res.reply).toBe('Groq answered you.')
    expect(res.decision).toBe('counter')
    // The session-specific pacing band holds the model's early ₹90 inside the
    // round's earned range (orig 100 / floor 81, casual buyer → ₹98.08):
    // concessions must be earned, never volunteered.
    expect(res.counterOffer).toBe(98.08)
    // Both tiers were exercised, in order, inside one call.
    expect(sentModels).toEqual(['gpt-4o', 'openai/gpt-oss-120b'])
    expect(isTierTripped('primary')).toBe(true)
    expect((res.metadata as any)?.aiSource).toBe('fallback')
    expect((res.metadata as any)?.aiModel).toBe('openai/gpt-oss-120b')
    expect((res.metadata as any)?.aiFallbackReason).toBe('quota_exhausted')
    expect(typeof (res.metadata as any)?.aiLatencyMs).toBe('number')
  })

  it('serves a real Groq reply when OpenAI 401s (revoked key)', async () => {
    ;(globalThis as any).__nextCreate = jest.fn(async (req: any) => {
      if (req.model === 'gpt-4o') throw { status: 401, error: { message: 'Incorrect API key provided' } }
      return modelReply(88)
    })

    const res = await negotiateStep(ctx(), [], '88?', 88, 'sess-2')

    expect(res.reply).toBe('Groq answered you.')
    expect(sentModels).toEqual(['gpt-4o', 'openai/gpt-oss-120b'])
  })

  it('serves a real Groq reply on a plain 429 rate-limit (the silent-degrade bug)', async () => {
    // The exact production failure: OpenAI returns a bare 429 rate-limit with
    // NO insufficient_quota code. This used to be swallowed silently (no
    // userKey on the bargain path → no cooldown, no trip, no log), so the retry
    // re-resolved the SAME primary tier and the shopper got a template. It must
    // now trip the primary and fail over to Groq inside the same request.
    ;(globalThis as any).__nextCreate = jest.fn(async (req: any) => {
      if (req.model === 'gpt-4o') {
        throw { status: 429, error: { message: 'Rate limit reached for gpt-4o', type: 'requests', code: 'rate_limit_exceeded' } }
      }
      return modelReply(90)
    })

    const res = await negotiateStep(ctx(), [{ role: 'customer', content: 'hi' }], 'can you do 90?', 90, 'sess-429')

    expect(res.reply).toBe('Groq answered you.')
    expect(res.decision).toBe('counter')
    expect(sentModels).toEqual(['gpt-4o', 'openai/gpt-oss-120b'])
    expect(isTierTripped('primary')).toBe(true)
  })

  it('still fails over on a primary rate-limit when the fallback breaker is cooling', async () => {
    quota.tripTierBreaker('fallback')
    expect(quota.beginTierProbe('fallback')).toBe(true)
    ;(globalThis as any).__nextCreate = jest.fn(async (req: any) => {
      if (req.model === 'gpt-4o') throw { status: 429, error: { code: 'rate_limit_exceeded' } }
      return modelReply(90)
    })

    const res = await negotiateStep(ctx(), [{ role: 'customer', content: 'hi' }], 'can you do 90?', 90, 'sess-fb-cooling')

    expect(sentModels).toEqual(['gpt-4o', 'openai/gpt-oss-120b'])
    expect(res.reply).toBe('Groq answered you.')
    expect((res.metadata as any)?.aiSource).toBe('fallback')
    expect(isTierTripped('fallback')).toBe(false)
  })

  it('does not bypass a cooling fallback for non-rate-limit failures', async () => {
    quota.tripTierBreaker('fallback')
    expect(quota.beginTierProbe('fallback')).toBe(true)
    ;(globalThis as any).__nextCreate = jest.fn(async (req: any) => {
      if (req.model === 'gpt-4o') throw { status: 401, error: { message: 'Invalid API key' } }
      return modelReply(90)
    })

    const res = await negotiateStep(ctx(), [], '90?', 90, 'sess-fb-cooling-auth')

    expect(sentModels).toEqual(['gpt-4o'])
    expect((res.metadata as any)?.aiSource).toBe('emergency')
    expect(isTierTripped('fallback')).toBe(true)
  })

  it('retries the primary when the fallback itself is rate-limited', async () => {
    // Sequence seen in production: primary timed out (breaker stays closed),
    // then Groq answered 429. The fallback 429 says nothing about OpenAI, and
    // giving up here is what served a template despite a healthy primary.
    let primaryCalls = 0
    ;(globalThis as any).__nextCreate = jest.fn(async (req: any) => {
      if (req.model === 'gpt-4o') {
        primaryCalls++
        if (primaryCalls === 1) {
          const timeout: any = new Error('Request timed out.')
          timeout.code = 'ETIMEDOUT'
          throw timeout
        }
        return modelReply(90)
      }
      throw { status: 429, error: { code: 'rate_limit_exceeded', message: 'Rate limit reached' } }
    })

    const res = await negotiateStep(ctx(), [], 'can you do 90?', 90, 'sess-fb-429')

    expect(sentModels).toEqual(['gpt-4o', 'openai/gpt-oss-120b', 'gpt-4o'])
    expect(res.reply).toBe('Groq answered you.')
    expect((res.metadata as any)?.aiSource).toBe('primary')
    expect(isTierTripped('primary')).toBe(false)
    expect(isTierTripped('fallback')).toBe(true)
  })

  it('keeps the large mastery before per-turn data so Groq can cache it', async () => {
    const systems: string[] = []
    ;(globalThis as any).__nextCreate = jest.fn(async (req: any) => {
      systems.push(req.messages[0].content)
      return modelReply(90)
    })

    await negotiateStep(ctx({ attemptsUsed: 1 }), [], '90?', 90, 'sess-cache-1')
    await negotiateStep(ctx({ attemptsUsed: 2 }), [], '91?', 91, 'sess-cache-2')

    const marker = 'NEGOTIATION SCENARIO'
    expect(systems[0].indexOf('professional salesperson and master negotiator')).toBeLessThan(
      systems[0].indexOf(marker),
    )
    const stablePrefix = systems[0].slice(0, systems[0].indexOf(marker))
    expect(systems[1].startsWith(stablePrefix)).toBe(true)
  })

  it('fails over on a single timeout without tripping the primary breaker', async () => {
    // A one-off slow response is not an outage, so the primary breaker stays
    // closed. The turn still gets one bounded fallback attempt; only when both
    // providers time out does it degrade to the deterministic rules.
    ;(globalThis as any).__nextCreate = jest.fn(async () => {
      const e: any = new Error('Request timed out.')
      e.code = 'ETIMEDOUT'
      throw e
    })

    const res = await negotiateStep(ctx({ minPrice: 80, attemptsUsed: 3, maxAttempts: 3 }), [], '70?', 70, 'sess-3')

    expect(sentModels).toEqual(['gpt-4o', 'openai/gpt-oss-120b'])
    expect(isTierTripped('primary')).toBe(false) // one timeout is not an outage
    expect((res.metadata as any)?.aiSource).toBe('emergency')
    expect((res.metadata as any)?.failureCategory).toBe('timeout')
    expect(res.reply).not.toMatch(/lowest i can go/i)
    expect(res.reply).not.toContain('80.00')
  })

  it('goes straight to Groq on the very first call when no primary key exists', async () => {
    setEnv({ OPENAI_API_KEY: undefined })
    ;(globalThis as any).__nextCreate = jest.fn(async () => modelReply(92))

    const res = await negotiateStep(ctx(), [], '92?', 92, 'sess-4')

    expect(res.reply).toBe('Groq answered you.')
    expect(sentModels).toEqual(['openai/gpt-oss-120b'])
  })

  it('still enforces the floor on a Groq reply', async () => {
    // Groq must not be able to sell below the floor just because it is the
    // fallback tier.
    setEnv({ OPENAI_API_KEY: undefined })
    ;(globalThis as any).__nextCreate = jest.fn(async () => modelReply(1))

    const res = await negotiateStep(ctx({ minPrice: 80 }), [], '60 rupees?', 60, 'sess-5')

    expect(res.counterOffer!).toBeGreaterThanOrEqual(80)
  })

  it('lands on the rules only when BOTH tiers fail, and stays floor-safe', async () => {
    ;(globalThis as any).__nextCreate = jest.fn(async () => {
      throw { status: 429, error: { code: 'insufficient_quota' } }
    })

    const res = await negotiateStep(ctx({ minPrice: 80, attemptsUsed: 3, maxAttempts: 3 }), [], '70?', 70, 'sess-6')

    expect(sentModels).toEqual(['gpt-4o', 'openai/gpt-oss-120b'])
    expect(res.reply).not.toMatch(/lowest i can go/i)
    expect(res.reply).not.toContain('80.00')
    if (res.decision === 'counter') expect(res.counterOffer!).toBeGreaterThan(80)
  })

  it('recursion is bounded — a flapping tier cannot loop forever', async () => {
    // Both breakers open, so the retry resolve has nothing left to offer and
    // must terminate on the rules rather than recursing.
    ;(globalThis as any).__nextCreate = jest.fn(async () => {
      throw { status: 500 }
    })

    const res = await negotiateStep(ctx(), [], 'hello there', undefined, 'sess-7')

    expect(typeof res.reply).toBe('string')
    expect(sentModels.length).toBeLessThanOrEqual(2)
  })

  it('keeps JSON-object mode, which the Groq tier must support', async () => {
    setEnv({ OPENAI_API_KEY: undefined })
    const seen: any[] = []
    ;(globalThis as any).__nextCreate = jest.fn(async (req: any) => {
      seen.push(req)
      return modelReply(87)
    })

    await negotiateStep(ctx(), [], '87?', 87, 'sess-8')

    expect(seen[0].response_format).toEqual({ type: 'json_object' })
    expect(seen[0].messages[0].role).toBe('system')
  })

  it('retries an empty primary reply once on the fallback agent', async () => {
    ;(globalThis as any).__nextCreate = jest.fn(async (req: any) => {
      if (req.model === 'gpt-4o') return { choices: [{ message: { content: '' } }], usage: {} }
      return modelReply(90)
    })

    const res = await negotiateStep(ctx(), [], 'can you do 90?', 90, 'sess-empty-primary')

    expect(sentModels).toEqual(['gpt-4o', 'openai/gpt-oss-120b'])
    expect(res.reply).toBe('Groq answered you.')
    expect((res.metadata as any)?.aiSource).toBe('fallback')
    expect((res.metadata as any)?.aiFallbackReason).toBe('malformed_output')
  })

  it('goes straight to the fallback on the next turn after an empty primary reply', async () => {
    // A primary that answers 200 with no content is not "healthy": it must be
    // cooled so every following turn keeps using the fallback instead of paying
    // another empty round-trip to the same broken tier.
    let primaryCalls = 0
    ;(globalThis as any).__nextCreate = jest.fn(async (req: any) => {
      if (req.model === 'gpt-4o') {
        primaryCalls++
        return { choices: [{ message: { content: '' } }], usage: {} }
      }
      return modelReply(90)
    })

    const first = await negotiateStep(ctx(), [], 'can you do 90?', 90, 'sess-empty-turn-1')
    expect((first.metadata as any)?.aiSource).toBe('fallback')
    sentModels = []

    const second = await negotiateStep(ctx(), [], 'how about 90?', 90, 'sess-empty-turn-2')

    expect(primaryCalls).toBe(1)
    expect(sentModels).toEqual(['openai/gpt-oss-120b'])
    expect((second.metadata as any)?.aiSource).toBe('fallback')
    expect((second.metadata as any)?.aiModel).toBe('openai/gpt-oss-120b')
  })

  it('clears half-open probes when both providers return empty content', async () => {
    quota.tripTierBreaker('primary')
    quota.tripTierBreaker('fallback')
    ;(globalThis as any).__nextCreate = jest.fn(async () => ({
      choices: [{ message: { content: '' } }],
      usage: {},
    }))

    await negotiateStep(ctx(), [], '90?', 90, 'sess-empty-both-probe')

    expect(quota.beginTierProbe('primary')).toBe(true)
    expect(quota.beginTierProbe('fallback')).toBe(true)
    quota.finishTierProbe('primary', false)
    quota.finishTierProbe('fallback', false)
  })

  it('passes the selected learning guidance to the fallback agent too', async () => {
    ;(globalThis as any).__nextCreate = jest.fn(async (req: any) => {
      if (req.model === 'gpt-4o') throw { status: 429, error: { code: 'insufficient_quota' } }
      return modelReply(90)
    })

    const learning = { prompt: 'LEARNING-HINT-XYZ', counterNudge: 0 } as any
    await negotiateStep(ctx({ learning }), [], 'can you do 90?', 90, 'sess-learning-fb')

    const fallbackSystem = (globalThis as any).__nextCreate.mock.calls[1][0].messages[0].content
    expect(fallbackSystem).toContain('LEARNING-HINT-XYZ')
  })

  it('passes the same trend context to the primary and fallback agents', async () => {
    const systems: string[] = []
    ;(globalThis as any).__nextCreate = jest.fn(async (req: any) => {
      systems.push(req.messages[0].content)
      if (req.model === 'gpt-4o') return { choices: [{ message: { content: '' } }], usage: {} }
      return modelReply(90)
    })

    await negotiateStep(ctx({ trendPrompt: 'TREND INTELLIGENCE: bounded test context.' }), [], '90?', 90, 'sess-trend-fb')

    expect(sentModels).toEqual(['gpt-4o', 'openai/gpt-oss-120b'])
    expect(systems[0]).toContain('TREND INTELLIGENCE: bounded test context.')
    expect(systems[1]).toContain('TREND INTELLIGENCE: bounded test context.')
  })

  it('salvages a non-JSON prose reply from Groq instead of serving a template', async () => {
    setEnv({ OPENAI_API_KEY: undefined })
    ;(globalThis as any).__nextCreate = jest.fn(async () => ({
      choices: [{ message: { content: 'Bhai, 88 pe bhi thoda kam pad raha hai — 90 pe set karein?' } }],
      usage: {},
    }))

    const res = await negotiateStep(ctx(), [], 'kuch kam karo', 88, 'sess-prose')

    // A real, human reply — not a canned template line.
    expect(res.reply).toContain('Bhai')
    expect(res.decision).toBe('counter')
    expect(res.counterOffer!).toBeGreaterThanOrEqual(80)
  })

  it('recovers a JSON reply wrapped in markdown fences', async () => {
    setEnv({ OPENAI_API_KEY: undefined })
    ;(globalThis as any).__nextCreate = jest.fn(async () => ({
      choices: [
        {
          message: {
            content:
              'Here you go:\n```json\n' +
              JSON.stringify({ reply: 'Fenced reply.', decision: 'counter', counterOffer: 90, tactic: 't', sentiment: 'happy' }) +
              '\n```',
          },
        },
      ],
      usage: {},
    }))

    const res = await negotiateStep(ctx(), [], '90?', 90, 'sess-fence')

    expect(res.reply).toBe('Fenced reply.')
    expect(res.decision).toBe('counter')
    expect(res.counterOffer).toBe(96.99)
  })

  it('degrades safely when Groq returns empty content (reasoning ate the budget)', async () => {
    setEnv({ OPENAI_API_KEY: undefined })
    ;(globalThis as any).__nextCreate = jest.fn(async () => ({
      choices: [{ message: { content: '' }, finish_reason: 'length' }],
      usage: { completion_tokens_details: { reasoning_tokens: 1200 } },
    }))

    const res = await negotiateStep(ctx({ minPrice: 80, attemptsUsed: 3, maxAttempts: 3 }), [], '70?', 70, 'sess-empty')

    expect(res.reply).not.toContain('80.00')
    if (res.decision === 'counter') expect(res.counterOffer!).toBeGreaterThan(80)
  })

  it('retries the SAME tier with the compact prompt on a 413 too-large error, without tripping the breaker', async () => {
    // The exact production failure: the request overflowed the provider's
    // per-minute token bucket. It is a size problem, not an outage, so we retry
    // in-request with the compact prompt + smaller budget — never a template.
    const seen: any[] = []
    ;(globalThis as any).__nextCreate = jest.fn(async (req: any) => {
      seen.push(req)
      if (seen.length === 1) {
        throw {
          status: 413,
          error: {
            message:
              'Request too large for model `gpt-4o` on tokens per minute (TPM): Limit 8000, Requested 8181, please reduce your message size',
          },
        }
      }
      return modelReply(90)
    })

    const res = await negotiateStep(ctx(), [], 'can you do 90?', 90, 'sess-413')

    expect(res.reply).toBe('Groq answered you.')
    // Two attempts, both on the primary (no failover), the second compact.
    expect(sentModels).toEqual(['gpt-4o', 'gpt-4o'])
    expect(seen[0].messages[0].content).toContain('NEGOTIATION PSYCHOLOGY')
    expect(seen[1].messages[0].content).toContain('professional salesperson and master negotiator')
    expect(seen[1].messages[0].content).not.toContain('NEGOTIATION PSYCHOLOGY')
    expect(seen[1].max_completion_tokens).toBeLessThan(seen[0].max_completion_tokens)
    // A size error is not an outage — the primary stays healthy for the next turn.
    expect(isTierTripped('primary')).toBe(false)
  })

  it('sends the compact prompt on the fallback tier from the very first call', async () => {
    setEnv({ OPENAI_API_KEY: undefined })
    const seen: any[] = []
    ;(globalThis as any).__nextCreate = jest.fn(async (req: any) => {
      seen.push(req)
      return modelReply(90)
    })

    await negotiateStep(ctx(), [], '90?', 90, 'sess-compact-fb')

    expect(seen[0].messages[0].content).toContain('professional salesperson and master negotiator')
    expect(seen[0].messages[0].content).not.toContain('NEGOTIATION PSYCHOLOGY')
    expect(seen[0].max_completion_tokens).toBe(280)
  })

  it('rewrites a below-floor price the model named so the spoken price matches the real offer', async () => {
    // Live demos showed the model say "₹790" while the backend clamped the real
    // offer to ₹808 — the shopper saw a price we would not honour. The reply text
    // must be corrected to the clamped value.
    setEnv({ OPENAI_API_KEY: undefined })
    ;(globalThis as any).__nextCreate = jest.fn(async () => ({
      choices: [
        {
          message: {
            content: JSON.stringify({ reply: 'I can do ₹70 for you.', decision: 'counter', counterOffer: 70 }),
          },
        },
      ],
      usage: {},
    }))

    const res = await negotiateStep(ctx({ minPrice: 80 }), [], '70?', 70, 'sess-rw')

    expect(res.reply).not.toContain('70')
    expect(res.counterOffer!).toBeGreaterThanOrEqual(80)
    expect(res.reply).toContain(String(res.counterOffer))
  })

  it('pins an AI accept to the customer offer, not a stale pacing number (badge/text mismatch)', async () => {
    // The live bug: the reply said "you've got it at ₹1000" but the counter badge
    // read ₹962.59 — the pacing fallback leaked into the accepted deal. On accept
    // the returned price must be the customer's own (bounded) offer.
    setEnv({ OPENAI_API_KEY: undefined })
    ;(globalThis as any).__nextCreate = jest.fn(async () => ({
      choices: [
        {
          message: {
            content: JSON.stringify({ reply: "You've got it at ₹1000. Deal!", decision: 'accept' }),
          },
        },
      ],
      usage: {},
    }))

    const res = await negotiateStep(ctx({ originalPrice: 1000, minPrice: 800 }), [], 'ok, 1000 final', 1000, 'sess-accept')

    expect(res.decision).toBe('accept')
    expect(res.counterOffer).toBe(1000)
  })

  it('reconciles an AI-stated accept figure with the true accepted price', async () => {
    setEnv({ OPENAI_API_KEY: undefined })
    ;(globalThis as any).__nextCreate = jest.fn(async () => ({
      choices: [
        {
          message: {
            content: JSON.stringify({
              reply: 'Alright, I can do ₹962.59 for you. Deal!',
              decision: 'accept',
              counterOffer: 962.59,
            }),
          },
        },
      ],
      usage: {},
    }))

    const res = await negotiateStep(ctx({ originalPrice: 1000, minPrice: 800 }), [], '1000, take it', 1000, 'sess-accept-rw')

    expect(res.decision).toBe('accept')
    expect(res.counterOffer).toBe(1000)
    // The spoken figure is corrected to the agreed price so text and badge agree.
    expect(res.reply).toContain('1000')
    expect(res.reply).not.toContain('962.59')
  })

  it('still refuses an accept below the floor (downgrades to a floor-safe counter)', async () => {
    setEnv({ OPENAI_API_KEY: undefined })
    ;(globalThis as any).__nextCreate = jest.fn(async () => ({
      choices: [
        { message: { content: JSON.stringify({ reply: 'Okay, ₹50 it is.', decision: 'accept' }) } },
      ],
      usage: {},
    }))

    const res = await negotiateStep(ctx({ originalPrice: 1000, minPrice: 800 }), [], '500 only', 500, 'sess-accept-low')

    expect(res.decision).toBe('counter')
    expect(res.counterOffer!).toBeGreaterThanOrEqual(800)
  })

  it('never quotes the listed price as a concession (a counter must be a real drop)', async () => {
    // The live "₹500 is a bold play! I can bring it down to ₹1000" on a ₹1000
    // item: the model held at the sticker. The backend steps it down to the
    // round's real pacing price and rewrites the spoken figure to match.
    setEnv({ OPENAI_API_KEY: undefined })
    ;(globalThis as any).__nextCreate = jest.fn(async () => ({
      choices: [
        {
          message: {
            content: JSON.stringify({
              reply: 'I can bring it down to ₹1000 for you.',
              decision: 'counter',
              counterOffer: 1000,
            }),
          },
        },
      ],
      usage: {},
    }))

    const res = await negotiateStep(ctx({ originalPrice: 1000, minPrice: 800 }), [], 'the other store gives 500', 500, 'sess-list')

    expect(res.decision).toBe('counter')
    expect(res.counterOffer!).toBeLessThan(1000)
    expect(res.counterOffer!).toBeGreaterThan(800)
    expect(res.reply).not.toContain('1000')
  })

  it('accepts a full-price offer instead of countering it', async () => {
    setEnv({ OPENAI_API_KEY: undefined })
    ;(globalThis as any).__nextCreate = jest.fn(async () => ({
      choices: [
        { message: { content: JSON.stringify({ reply: 'Let me think about that.', decision: 'counter', counterOffer: 980 }) } },
      ],
      usage: {},
    }))

    const res = await negotiateStep(ctx({ originalPrice: 1000, minPrice: 800 }), [], 'I will pay the full price, 1000', 1000, 'sess-full')

    expect(res.decision).toBe('accept')
    expect(res.counterOffer).toBe(1000)
  })

  it('degrades safely when even the compact retry is too large', async () => {
    ;(globalThis as any).__nextCreate = jest.fn(async () => {
      throw { status: 413, error: { message: 'Request too large' } }
    })

    const res = await negotiateStep(ctx({ minPrice: 80, attemptsUsed: 3, maxAttempts: 3 }), [], '70?', 70, 'sess-413-2')

    // Compact retried exactly once on the primary, then one fallback attempt,
    // then the deterministic rules.
    expect(sentModels).toEqual(['gpt-4o', 'gpt-4o', 'openai/gpt-oss-120b'])
    expect((res.metadata as any)?.aiSource).toBe('emergency')
    expect((res.metadata as any)?.failureCategory).toBe('request_too_large')
    expect(res.reply).not.toContain('80.00')
    if (res.decision === 'counter') expect(res.counterOffer!).toBeGreaterThan(80)
  })
})

describe('counter consistency — pinned to a tight schedule band', () => {
  it('lifts a below-schedule AI counter up to the round schedule', async () => {
    // Model low-balls its own counter; the backend must pin it up to the earned
    // round-one schedule (orig 1000 / floor 800 → ~966.90), never below.
    setEnv({ OPENAI_API_KEY: undefined })
    ;(globalThis as any).__nextCreate = jest.fn(async () => ({
      choices: [{ message: { content: JSON.stringify({ reply: 'I can do ₹820.', decision: 'counter', counterOffer: 820 }) } }],
      usage: {},
    }))

    const res = await negotiateStep(ctx({ originalPrice: 1000, minPrice: 800 }), [], 'how about 820?', 820, 'sess-band-low')
    expect(res.decision).toBe('counter')
    expect(res.counterOffer!).toBeGreaterThan(960)
    expect(res.counterOffer!).toBeLessThan(1000)
  })

  it('caps an above-schedule AI counter so it never parks at the sticker', async () => {
    // Model tries to hold at the list price (the classic "stuck" behaviour). The
    // band clamps it just above the schedule, always a real drop below the list.
    setEnv({ OPENAI_API_KEY: undefined })
    ;(globalThis as any).__nextCreate = jest.fn(async () => ({
      choices: [{ message: { content: JSON.stringify({ reply: 'Best I can do is ₹990.', decision: 'counter', counterOffer: 990 }) } }],
      usage: {},
    }))

    const res = await negotiateStep(ctx({ originalPrice: 1000, minPrice: 800 }), [], 'what about it?', 820, 'sess-band-high')
    expect(res.decision).toBe('counter')
    // The band still clamps a hold-at-sticker counter down to just above the
    // round schedule, so it is always a real drop below the list.
    expect(res.counterOffer!).toBeLessThan(1000)
    expect(res.counterOffer!).toBeGreaterThan(960)
  })
})
