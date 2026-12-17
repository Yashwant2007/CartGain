import type { ProductContext } from './product-context'

export type ComparisonPitchContext = {
  persona?: 'friendly_shopkeeper' | 'strict_negotiator' | 'playful_friend'
  productTitle?: string
  product?: ProductContext
  listedPrice?: string | null
  roleplay?: string | null
}

const VALUE_PATTERN =
  /\b(quality|genuine|authentic|warranty|guarantee|replacement|return|support|material|fabric|durable|lightweight|feature|benefit|fit|type|brand|vendor|shipping|delivery|includes?|included|value|worth|crafted|designed|made|finish|size|stock|available|care|wash|composition)\b/i

const CLOSE_PATTERN =
  /\b(shall i|shall we|would you like|ready to|lock|confirm|go ahead|take it|done|deal|decide|suits you|works for you|want me to|should i|can i|let me know)\b/i

// A price/budget question is a legitimate next step even though it is not a
// "shall I lock it in" close. Without this, a reply that already asks the shopper
// for a number is treated as having no close, so a second pitch + close gets
// bolted on and the shopkeeper visibly repeats itself.
const ASK_PATTERN =
  /\b(what'?s your (?:number|price|budget|offer)|name (?:a|your) price|what (?:number|price)|how much|what are you (?:looking|willing|hoping)|budget|what would you (?:pay|spend)|your offer)\b/i

function normalizeForMatch(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * True when the reply already carries the pitch we would add: either the
 * "stand behind" framing, or the verified fact itself (so a model that copied an
 * earlier reply is not grounded a second time).
 */
function replyAlreadyGrounded(reply: string, fact: string | null): boolean {
  if (/stand behind|what i can verify|verified details|won'?t invent/i.test(reply)) return true
  if (!fact) return false
  const normalizedReply = normalizeForMatch(reply)
  const normalizedFact = normalizeForMatch(fact)
  if (!normalizedReply || !normalizedFact) return false
  if (normalizedFact.length <= 60) return normalizedReply.includes(normalizedFact)
  // Long facts: match on the leading words so a paraphrase still counts without
  // requiring an exact character-for-character copy.
  const window = normalizedFact.split(' ').slice(0, 6).join(' ')
  return window.length >= 20 && normalizedReply.includes(window)
}

const DISMISSIVE_PATTERN =
  /^(?:nice try|ha+|hah|nice one|come on|you'll have to do better|that'?s not serious|not a serious offer)\b[^.!?]*[.!?]\s*/i

const ROLEPLAY_PATTERNS: { label: string; re: RegExp }[] = [
  { label: 'Dark Knight', re: /\bbatman|dark\s+knight|gotham\b/i },
  { label: 'superhero', re: /\bsuperman|man\s+of\s+steel|kryptonite\b/i },
  { label: 'space-opera', re: /\bstar\s+wars|jedi|sith|force\s+be\s+with\b/i },
  { label: 'detective', re: /\bdetective|sherlock|holmes\b/i },
  { label: 'gaming', re: /\bgta|gaming|gameplay|pubg|valorant|minecraft|fortnite\b/i },
]

export function roleplayFramingFor(message: string): string | null {
  if (typeof message !== 'string') return null
  for (const pattern of ROLEPLAY_PATTERNS) {
    if (pattern.re.test(message)) return pattern.label
  }
  return null
}

function cleanFact(value: unknown, max = 130): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '')
  if (!trimmed) return null
  return trimmed.length > max ? `${trimmed.slice(0, max).trimEnd()}…` : trimmed
}

function factList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.trim()) return [value]
  return []
}

export function verifiedProductFact(ctx: ComparisonPitchContext): string | null {
  const product = ctx.product
  if (!product || product.fetchFailed) return null
  const approved = factList(product.merchantApprovedSellingPoints).map((p) => cleanFact(p)).filter(Boolean)
  if (approved.length > 0) return approved[0] as string
  const description = cleanFact(product.description, 150)
  if (description) return description
  const identity = [cleanFact(product.vendor, 40), cleanFact(product.productType, 40)].filter(Boolean).join(' ')
  if (identity) return identity
  const tags = factList(product.tags).map((tag) => cleanFact(tag, 40)).filter(Boolean).slice(0, 3)
  if (tags.length > 0) return tags.join(', ')
  return cleanFact(product.title || ctx.productTitle, 80)
}

function pitchLine(ctx: ComparisonPitchContext): string {
  const fact = verifiedProductFact(ctx)
  return fact
    ? `I can't verify prices elsewhere, but here I can stand behind the value: ${fact}.`
    : "I can't verify prices elsewhere, but I can stand behind the price I've offered here."
}

function closeLine(ctx: ComparisonPitchContext): string {
  if (ctx.persona === 'strict_negotiator') return 'Confirm if you would like me to lock this in.'
  if (ctx.persona === 'playful_friend') return 'Shall I lock it in and get this sorted?'
  return 'Shall I lock it in for you?'
}

function splitSentences(reply: string): string[] {
  return reply.match(/[^.!?]+[.!?]?\s*/g) ?? [reply]
}

function salesPitchClose(ctx: ComparisonPitchContext): string {
  if (ctx.persona === 'strict_negotiator') return 'If that fits your need, I can review a fair offer.'
  if (ctx.persona === 'playful_friend') return 'If that sounds like your kind of thing, I can make the next step easy.'
  return 'If that fits what you were looking for, I can help you take the next step.'
}

export function buildSalesPitch(ctx: ComparisonPitchContext): string {
  const title = cleanFact(ctx.product?.title || ctx.productTitle, 80) || 'this item'
  const candidate = verifiedProductFact(ctx)
  const fact = candidate && candidate.toLowerCase() !== title.toLowerCase() ? candidate : null
  const listed = cleanFact(ctx.listedPrice, 40)
  const framing = cleanFact(ctx.roleplay, 40)
  const opener = framing ? `${framing} framing noted — ` : 'Fair question. '
  const lead = fact
    ? `${opener}For ${title}, what I can honestly stand behind is this: ${fact}.`
    : `${opener}I won't invent reasons to buy ${title}, but I can help you judge it against what matters to you.`
  const priceLine = listed ? ` It's listed at ${listed}, so you know exactly what we're working from.` : ''
  return `${lead}${priceLine} ${salesPitchClose(ctx)}`
}

/**
 * A "convince me" / "pitch me" turn must actually sell. When the model's reply
 * carries no verified value and no next step, it is grounded here with the
 * one fact the store can prove plus a single close. Nothing is invented: the
 * fact comes from the verified product context (or the catalog identity), and
 * the reply is never rewritten when it already does the job.
 */
export function strengthenProductQuestionReply(reply: string, ctx: ComparisonPitchContext): string {
  const trimmed = reply.trim()
  if (!trimmed) return reply
  const fact = verifiedProductFact(ctx)
  const grounded = replyAlreadyGrounded(trimmed, fact)
  const hasClose = CLOSE_PATTERN.test(trimmed) || ASK_PATTERN.test(trimmed)
  if (grounded) return hasClose ? reply : `${trimmed} ${closeLine(ctx)}`.trim()
  if (VALUE_PATTERN.test(trimmed) && hasClose) return reply
  return buildSalesPitch(ctx)
}

export function strengthenSalesPitchReply(reply: string, ctx: ComparisonPitchContext): string {
  const trimmed = reply.trim()
  if (!trimmed) return reply
  const fact = verifiedProductFact(ctx)
  const grounded = replyAlreadyGrounded(trimmed, fact)
  const hasValue = grounded || VALUE_PATTERN.test(trimmed)
  const hasClose = CLOSE_PATTERN.test(trimmed) || ASK_PATTERN.test(trimmed)
  if (hasValue && hasClose) return reply

  const pitch = fact
    ? `Here is what I can honestly stand behind: ${fact}.`
    : "I won't invent reasons to buy it - I can only answer from the store's verified details."

  // Already grounded: never prepend/append the same pitch again. If the reply
  // still has no next step, add only the close.
  if (grounded) {
    return hasClose ? reply : `${trimmed} ${closeLine(ctx)}`.trim()
  }

  const base = DISMISSIVE_PATTERN.test(trimmed)
    ? trimmed.replace(DISMISSIVE_PATTERN, `${pitch} `).trim()
    : trimmed
  if (CLOSE_PATTERN.test(base) || ASK_PATTERN.test(base)) {
    if (VALUE_PATTERN.test(base)) return base
    const parts = splitSentences(base)
    const index = parts.findIndex((part) => CLOSE_PATTERN.test(part) || ASK_PATTERN.test(part))
    if (index >= 0) {
      parts.splice(index, 0, `${pitch} `)
      return parts.join('').trim()
    }
  }
  return `${base} ${pitch} ${closeLine(ctx)}`.trim()
}

export function strengthenComparisonPitch(reply: string, ctx: ComparisonPitchContext): string {
  const trimmed = reply.trim()
  if (!trimmed) return reply
  const fact = verifiedProductFact(ctx)
  const grounded = replyAlreadyGrounded(trimmed, fact)
  const hasClose = CLOSE_PATTERN.test(trimmed) || ASK_PATTERN.test(trimmed)
  const dismissive = DISMISSIVE_PATTERN.test(trimmed)

  if (!dismissive && (grounded || VALUE_PATTERN.test(trimmed)) && hasClose) {
    return reply
  }

  const pitch = pitchLine(ctx)

  // Already grounded: add only a close, never a duplicate pitch.
  if (grounded && !dismissive) {
    return hasClose ? reply : `${trimmed} ${closeLine(ctx)}`.trim()
  }

  const base = dismissive ? trimmed.replace(DISMISSIVE_PATTERN, `${pitch} `).trim() : trimmed
  if (CLOSE_PATTERN.test(base) || ASK_PATTERN.test(base)) {
    if (VALUE_PATTERN.test(base) && !dismissive) return base
    const parts = splitSentences(base)
    const index = parts.findIndex((part) => CLOSE_PATTERN.test(part) || ASK_PATTERN.test(part))
    if (index >= 0) {
      parts.splice(index, 0, `${pitch} `)
      return parts.join('').trim()
    }
  }
  return `${base} ${pitch} ${closeLine(ctx)}`.trim()
}
