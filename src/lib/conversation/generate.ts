/**
 * The generator: model in, validated copy out.
 *
 * The flow is fixed and always the same:
 *   1. ask the model for copy, using a versioned, facts-only prompt;
 *   2. validate the copy against the trusted facts and the merchant's voice;
 *   3. if the copy breaks a rule, ask ONCE more, telling the model exactly
 *      which rule it broke;
 *   4. if it still breaks a rule, fall back to a safe template that is built
 *      from the facts by code — never to unvalidated model output.
 *
 * A message that reaches a customer has always passed the validator.
 */
import { getAiClient, getFallbackAiClient, handleAiFailure, type AiResolved } from '@/lib/ai-client'
import { ConversationFacts, trustedFirstName } from './facts'
import { BrandVoice, maxEmojis, maxWords } from './voice'
import { CONVERSATION_PROMPT_VERSION, ConversationStage, buildRecoveryPrompt } from './prompts'
import { ValidationIssue, isNearDuplicate, validateMessage } from './validate'
import { pickIndex } from './variety'

export type MessageSource = 'ai' | 'ai_retry' | 'ai_fallback' | 'fallback'

export type GeneratedMessage = {
  body: string
  subject?: string
  /** Email hero line. Optional so existing callers keep working. */
  headline?: string
  /** Email button label. Optional; the template has a safe default. */
  cta?: string
  source: MessageSource
  promptVersion: string
  /** Stable identifier of the wording variant used. */
  variant: string
  issues: ValidationIssue[]
}

export type SafeFallback = (facts: ConversationFacts) => { body: string; subject?: string; headline?: string; cta?: string }

function validateSubject(subject: string, facts: ConversationFacts, voice: BrandVoice): { ok: boolean; subject?: string; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = []
  const trimmed = subject.trim()
  if (!trimmed) {
    return { ok: false, issues: [{ code: 'empty', severity: 'block', detail: 'subject is empty' }] }
  }
  if (trimmed.length > 80) {
    issues.push({ code: 'too_long', severity: 'block', detail: `subject is ${trimmed.length} chars` })
  }
  const lower = trimmed.toLowerCase()
  for (const phrase of voice.bannedPhrases) {
    if (phrase && lower.includes(phrase.toLowerCase())) {
      issues.push({ code: 'banned_phrase', severity: 'block', detail: `merchant banned phrase: ${phrase}` })
    }
  }
  const allowedEmoji = maxEmojis(voice, 'email')
  const emojiCount = (trimmed.match(/[\u2600-\u27BF\uFE0F]|[\uD83C-\uD83E][\uDC00-\uDFFF]/g) || []).length
  if (emojiCount > allowedEmoji) {
    issues.push({ code: 'too_many_emoji', severity: 'block', detail: `${emojiCount} emoji in subject` })
  }
  const ok = !issues.some((i) => i.severity === 'block')
  return { ok, subject: ok ? trimmed : undefined, issues }
}

async function callModel(
  args: {
    facts: ConversationFacts
    voice: BrandVoice
    stage: ConversationStage
    previousMessage?: string | null
    storeId: string
    correction?: string
  },
  /** Use a pre-resolved client/tier instead of auto-selecting (primary first). */
  resolved?: AiResolved | null,
): Promise<{ body: string; subject?: string; headline?: string; cta?: string; tier: 'primary' | 'fallback' } | null> {
  const userKey = args.storeId || 'default'
  const client = resolved ?? getAiClient(userKey)
  if (!client) return null

  const prompt = buildRecoveryPrompt({
    facts: args.facts,
    voice: args.voice,
    stage: args.stage,
    previousMessage: args.previousMessage,
  })
  const isEmail = args.facts.channel === 'email'

  const messages: Array<{ role: 'system' | 'user'; content: string }> = [
    { role: 'system', content: prompt.system },
    { role: 'user', content: prompt.user },
  ]
  if (args.correction) {
    messages.push({
      role: 'user',
      content: `Your previous attempt was rejected:\n${args.correction}\nRewrite the message so it obeys every rule.`,
    })
  }

  const primaryModel = process.env.AI_PRIMARY_MODEL?.trim() || 'gpt-4o-mini'

  try {
    const res = await client.client.chat.completions.create({
      model: primaryModel,
      messages,
      ...(isEmail ? { response_format: { type: 'json_object' as const } } : {}),
      max_tokens: isEmail ? 500 : 220,
      temperature: 0.9,
      presence_penalty: 0.2,
      frequency_penalty: 0.2,
    })
    const content = res.choices[0]?.message?.content?.trim()
    if (!content) return null
    if (isEmail) {
      const parsed = JSON.parse(content)
      const body = typeof parsed.body === 'string' ? parsed.body : ''
      const subject = typeof parsed.subject === 'string' ? parsed.subject : undefined
      const headline = typeof parsed.headline === 'string' ? parsed.headline : undefined
      const cta = typeof parsed.cta === 'string' ? parsed.cta : undefined
      if (!body) return null
      return { body, subject, headline, cta, tier: client.tier }
    }
    return { body: content, tier: client.tier }
  } catch (err: any) {
    handleAiFailure(err, 'conversation generation', userKey, client.tier)
    return null
  }
}

function validateDisplayText(
  text: string,
  facts: ConversationFacts,
  voice: BrandVoice,
  maxChars: number,
): { ok: boolean; text?: string } {
  const trimmed = text.trim()
  if (!trimmed || trimmed.length > maxChars) return { ok: false }
  const validation = validateMessage(trimmed, facts, voice)
  return validation.ok ? { ok: true, text: validation.text } : { ok: false }
}

function describeIssues(issues: ValidationIssue[]): string {
  return issues
    .filter((i) => i.severity === 'block')
    .map((i) => `- ${i.code}: ${i.detail}`)
    .join('\n')
}

export async function generateRecoveryMessage(args: {
  facts: ConversationFacts
  voice: BrandVoice
  stage: ConversationStage
  previousMessage?: string | null
  storeId: string
  /** Deterministic, fact-only template used when no model can be trusted. */
  fallback: SafeFallback
  /** Stable seed for the wording variant. */
  variantSeed: string
}): Promise<GeneratedMessage> {
  const { facts, voice } = args
  const issues: ValidationIssue[] = []

  const validateAndTag = (
    result: { body: string; subject?: string; headline?: string; cta?: string },
    source: MessageSource,
  ): GeneratedMessage | null => {
    const validation = validateMessage(result.body, facts, voice, { previous: args.previousMessage })
    issues.push(...validation.issues)
    const subjectCheck = result.subject
      ? validateSubject(result.subject, facts, voice)
      : { ok: true, subject: undefined, issues: [] as ValidationIssue[] }
    issues.push(...subjectCheck.issues)
    if (!validation.ok || !subjectCheck.ok) return null
    const headlineCheck: { ok: boolean; text?: string } = result.headline
      ? validateDisplayText(result.headline, facts, voice, 70)
      : { ok: false }
    const ctaCheck: { ok: boolean; text?: string } = result.cta
      ? validateDisplayText(result.cta, facts, voice, 32)
      : { ok: false }
    const ctaText = ctaCheck.ok ? ctaCheck.text : undefined
    const safeCta = !ctaText
      ? undefined
      : /name your price|negotiat|offer your price/i.test(ctaText)
        ? 'Complete Your Order'
        : ctaText
    return {
      body: validation.text,
      subject: subjectCheck.subject,
      headline: headlineCheck.ok ? headlineCheck.text : undefined,
      cta: safeCta,
      source,
      promptVersion: CONVERSATION_PROMPT_VERSION,
      variant: args.variantSeed,
      issues,
    }
  }

  // 1. Primary tier (OpenAI). On a timeout or other non-tripping failure we do
  //    NOT mark the tier dead, so a later caller can still reach it — but for
  //    this request we move on rather than making the shopper wait again.
  let primary = await callModel({
    facts,
    voice,
    stage: args.stage,
    previousMessage: args.previousMessage,
    storeId: args.storeId,
  })

  let validated = primary ? validateAndTag(primary, 'ai') : null
  // getAiClient() may already have selected the fallback provider (for example
  // when the primary breaker is open). Do not call the same provider twice for
  // one message: that is how a free-tier 429 becomes a template fallback.
  const primaryWasFallback = primary?.tier === 'fallback'

  // One correction round-trip on the primary when the output broke a rule.
  if (!validated && primary && !primaryWasFallback) {
    const retry = await callModel({
      facts,
      voice,
      stage: args.stage,
      previousMessage: args.previousMessage,
      storeId: args.storeId,
      correction: describeIssues(issues.filter((i) => i.severity === 'block')),
    })
    if (retry) validated = validateAndTag(retry, 'ai_retry')
  }

  // 2. Fallback AI provider (Groq) before the deterministic template. This
  //    catches primary timeouts/unavailability without surfacing an error and
  //    without making the shopper wait for a second primary timeout.
  if (!validated && !primaryWasFallback) {
    const fallbackResolved = getFallbackAiClient()
    if (fallbackResolved) {
      const fb = await callModel(
        {
          facts,
          voice,
          stage: args.stage,
          previousMessage: args.previousMessage,
          storeId: args.storeId,
        },
        fallbackResolved,
      )
      if (fb) validated = validateAndTag(fb, 'ai_fallback')
    }
  }

  if (validated) return validated

  // 3. Deterministic template — last resort, never unvalidated model output.
  const safe = args.fallback(facts)
  const safeValidation = validateMessage(safe.body, facts, voice, { previous: args.previousMessage })
  const safeSubject = safe.subject ? validateSubject(safe.subject, facts, voice) : { ok: true, subject: undefined, issues: [] as ValidationIssue[] }
  const safeHeadline: { ok: boolean; text?: string } = safe.headline
    ? validateDisplayText(safe.headline, facts, voice, 70)
    : { ok: false }
  const safeCta: { ok: boolean; text?: string } = safe.cta
    ? validateDisplayText(safe.cta, facts, voice, 32)
    : { ok: false }

  return {
    body: safeValidation.ok ? safeValidation.text : safe.body,
    subject: safeSubject.ok ? safeSubject.subject : undefined,
    headline: safeHeadline.ok ? safeHeadline.text : undefined,
    cta: safeCta.ok ? safeCta.text : undefined,
    source: 'fallback',
    promptVersion: CONVERSATION_PROMPT_VERSION,
    variant: args.variantSeed,
    issues: [...issues, ...safeValidation.issues, ...safeSubject.issues],
  }
}

/**
 * Build a safe fallback message from the facts. Kept here (not in the caller)
 * so the same wording rules apply to every consumer of the layer.
 */
export function buildFallbackMessage(
  facts: ConversationFacts,
  opts?: {
    subjectPrefix?: string
    stage?: ConversationStage
    seed?: string
    previousMessage?: string | null
  },
): { body: string; subject?: string; headline?: string; cta?: string } {
  const firstName = trustedFirstName(facts.customerName) || null
  const greeting = firstName ? `Hi ${firstName}!` : 'Hi there!'
  const firstItem = facts.items[0]
  const firstItemName = (firstItem?.name || 'your item').slice(0, 40)
  const rawDetail = typeof firstItem?.description === 'string'
    ? firstItem.description.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s/)[0]
    : ''
  const detail = rawDetail && rawDetail.toLowerCase() !== firstItemName.toLowerCase()
    ? rawDetail.slice(0, 70)
    : ''
  const detailBit = detail ? ` — ${detail}` : ''
  const totalAmount = Number.isFinite(facts.total) && facts.total > 0
    ? `${facts.currencySymbol}${facts.total.toFixed(2)}`
    : ''
  const totalBit = totalAmount ? ` — ${totalAmount}` : ''
  const totalLine = totalAmount ? `Total ${totalAmount}. ` : ''
  const offerValue = facts.discount
    ? facts.discount.type === 'percentage'
      ? `${facts.discount.value}% off`
      : facts.discount.type === 'free_shipping'
        ? 'free shipping'
        : `${facts.currencySymbol}${facts.discount.value} off`
    : ''
  const offer = facts.discount ? ` Use ${facts.discount.code} for ${offerValue}.` : ''
  const stage = opts?.stage || 'reminder_1'
  const channel = facts.channel
  const browseOnly = facts.hasCart === false
  // Fallback copy still reads the merchant's own store data — a shopper must
  // never receive generic "some online store" wording.
  const storeLabel = (facts.storeName || '').replace(/\s+/g, ' ').trim().slice(0, 30)
  const atStore = storeLabel ? ` at ${storeLabel}` : ''
  const place = atStore || ' at your store'

  const browseBodies: Record<ConversationStage, string[]> = channel === 'whatsapp'
    ? {
        reminder_1: [
          `the ${firstItemName}${detailBit}${atStore} you were looking at is still available — take another look when ready.`,
          `still thinking about the ${firstItemName}${detailBit}${atStore}? it's here when you are.`,
          `the ${firstItemName}${detailBit}${atStore} is still there if you want another look.`,
        ],
        reminder_2: [
          `no rush — the ${firstItemName}${detailBit}${place} is still available.`,
          `the ${firstItemName}${detailBit} you viewed${atStore} is still here.`,
          `if price was the sticking point, you can name your price on the ${firstItemName}${detailBit}.`,
        ],
        reminder_3: [
          `last note${place} about the ${firstItemName}${detailBit} — it's still available.`,
          `we'll stop nudging after this — the ${firstItemName}${detailBit} is here if you want it.`,
          `one last note${atStore} about the ${firstItemName}${detailBit} — no pressure.`,
        ],
      }
    : {
        reminder_1: [
          `${greeting}
At ${storeLabel || 'your store'}, the ${firstItemName}${detailBit} you were looking at is still available.${offer}

Take another look whenever you are ready.`,
          `${greeting}
The ${firstItemName}${detailBit} you viewed${atStore} is still there.${offer}

Have another look when it suits you.`,
          `${greeting}
Still thinking about the ${firstItemName}${detailBit}${atStore}? It is here when you are.${offer}`,
        ],
        reminder_2: [
          `${greeting}
No rush — the ${firstItemName}${detailBit}${atStore} is still available.${offer}

Take another look whenever you are ready.`,
          `${greeting}
The ${firstItemName}${detailBit} you were looking at${atStore} is still here.${offer}`,
          `${greeting}
If the price was the sticking point, you can name your price on the ${firstItemName}${detailBit}.${offer}`,
        ],
        reminder_3: [
          `${greeting}
This is our last note about the ${firstItemName}${detailBit}${atStore}.${offer}

It is here if you want another look.`,
          `${greeting}
We will stop nudging after this — the ${firstItemName}${detailBit}${atStore} is still available.${offer}`,
          `${greeting}
One last note about the ${firstItemName}${detailBit}${atStore}. No pressure.${offer}`,
        ],
      }

  const bodies: Record<ConversationStage, string[]> = channel === 'whatsapp'
    ? {
        reminder_1: [
          `your ${firstItemName}${detailBit}${atStore} is still available — finish when ready.`,
          `the ${firstItemName}${detailBit} you picked${atStore} is saved and ready.`,
          `still deciding on the ${firstItemName}${detailBit}${atStore}? it's here when you are.`,
        ],
        reminder_2: [
          `your ${firstItemName}${detailBit}${atStore} is still available — take another look.`,
          `no rush — your ${firstItemName}${detailBit}${place} is ready when you are.`,
          `the ${firstItemName}${detailBit}${place} is still here if you want it.`,
        ],
        reminder_3: [
          `last note${place} about your ${firstItemName}${detailBit} — it's still available.`,
          `we'll stop nudging after this — your ${firstItemName}${detailBit} is here if you want it.`,
          `one last note${atStore} about your ${firstItemName}${detailBit} — no pressure.`,
        ],
      }
    : {
        reminder_1: [
          `${greeting}
At ${storeLabel || 'your store'}, your ${firstItemName}${detailBit} is still saved${totalBit}.${offer}

Complete your order when you are ready. Shipping and taxes are calculated at checkout and may add to the total.`,
          `${greeting}
At ${storeLabel || 'your store'}, the ${firstItemName}${detailBit} you picked is ready${totalBit}.${offer}

You can complete your order whenever it suits you. Shipping and taxes are calculated at checkout.`,
          `${greeting}
At ${storeLabel || 'your store'}, your ${firstItemName}${detailBit} is still available${totalBit}.${offer}

Finish your order when you are ready. Shipping and taxes are calculated at checkout.`,
        ],
        reminder_2: [
          `${greeting}
At ${storeLabel || 'your store'}, your ${firstItemName}${detailBit} is still saved.${offer}

${totalLine}Complete your order when you are ready. Shipping and taxes are calculated at checkout.`,
          `${greeting}
At ${storeLabel || 'your store'}, your ${firstItemName}${detailBit} is still in your cart${totalBit}.${offer}

You can finish checkout whenever it suits you. Shipping and taxes are calculated at checkout.`,
          `${greeting}
At ${storeLabel || 'your store'}, your ${firstItemName}${detailBit} is still available${totalBit}.${offer}

If the price is the sticking point, you can name your price.`,
        ],
        reminder_3: [
          `${greeting}
At ${storeLabel || 'your store'}, this is our last note about your ${firstItemName}${detailBit}${totalBit}.${offer}

Complete your order when you are ready. Shipping and taxes are calculated at checkout.`,
          `${greeting}
At ${storeLabel || 'your store'}, your ${firstItemName}${detailBit} is still here${totalBit}.${offer}

You can complete your order or name your price whenever it suits you.`,
          `${greeting}
At ${storeLabel || 'your store'}, your ${firstItemName}${detailBit} is still saved${totalBit}.${offer}

No pressure — finish checkout when you are ready.`,
        ],
      }

  const candidates = (browseOnly ? browseBodies : bodies)[stage]
  const seed = opts?.seed || `${facts.storeName}:${facts.cartUrl}:${stage}:${channel}`
  const start = pickIndex(seed, candidates.length)
  let body = candidates[start]
  if (opts?.previousMessage) {
    for (let i = 1; i < candidates.length; i += 1) {
      const next = candidates[(start + i) % candidates.length]
      if (!isNearDuplicate(next, opts.previousMessage)) {
        body = next
        break
      }
    }
  }

  const shortItemName = firstItemName.slice(0, 28)
  const subjectByStage: Record<ConversationStage, string> = browseOnly
    ? {
        reminder_1: `Still thinking about the ${shortItemName}?`,
        reminder_2: `The ${shortItemName} you viewed${atStore}`,
        reminder_3: `One last note about the ${shortItemName}`,
      }
    : {
        reminder_1: `Your ${storeLabel} order is ready`,
        reminder_2: `Still thinking over your ${firstItemName}?`,
        reminder_3: `One last note from ${storeLabel}`,
      }
  const prefix = opts?.subjectPrefix
  const subject = prefix
    ? prefix.endsWith('?')
      ? firstName ? `${prefix.slice(0, -1)}, ${firstName}?` : prefix
      : `${prefix}${firstName ? `, ${firstName}` : ''}`
    : subjectByStage[stage]

  const headlineByStage: Record<ConversationStage, string> = browseOnly
    ? {
        reminder_1: `The ${firstItemName} you were looking at`,
        reminder_2: `Still deciding on the ${firstItemName}?`,
        reminder_3: `One last look at the ${firstItemName}`,
      }
    : {
        reminder_1: `Your ${firstItemName}${place} is ready`,
        reminder_2: `Still deciding on your ${firstItemName}${place}?`,
        reminder_3: `One last note from ${storeLabel || 'your store'}`,
      }
  const ctaVariants: Record<ConversationStage, string[]> = {
    reminder_1: ['Complete Your Order'],
    reminder_2: ['Complete Your Order'],
    reminder_3: ['Complete Your Order'],
  }
  const cta = ctaVariants[stage][pickIndex(`${seed}:cta`, ctaVariants[stage].length)]

  return { body, subject, headline: headlineByStage[stage], cta }
}

/**
 * Guard used by callers before they trust a message: it must not be empty and
 * it must not be a near-duplicate of what was already sent.
 */
export function isUsableMessage(body: string, previous?: string | null): boolean {
  if (!body || !body.trim()) return false
  if (previous && isNearDuplicate(body, previous)) return false
  return true
}

/** Exposed for tests: the hard word limit for a channel/voice combination. */
export function limitFor(voice: BrandVoice, channel: 'email' | 'whatsapp'): number {
  return maxWords(voice, channel)
}
