import { formatMoney } from './i18n'
import type { ProductContext } from './product-context'

export type ComparisonPitchContext = {
  persona?: 'friendly_shopkeeper' | 'strict_negotiator' | 'playful_friend'
  productTitle?: string
  product?: ProductContext
  listedPrice?: string | null
  currency?: string | null
  roleplay?: string | null
  customerMessage?: string | null
  turnKey?: string | number | null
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

function shortFact(value: unknown, max = 72): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '')
  if (!trimmed) return null
  if (trimmed.length <= max) return trimmed
  const slice = trimmed.slice(0, max)
  const lastSpace = slice.lastIndexOf(' ')
  return (lastSpace > max * 0.6 ? slice.slice(0, lastSpace) : slice).trimEnd()
}

function isPlaceholder(value: string | null): boolean {
  return !value || /^(default|default title|untitled|n\/a|none|other)$/i.test(value.trim())
}

/** Pull one clean, short, human-readable phrase from a verified description that
 *  actually answers the shopper's question. Never dumps the raw spec string and
 *  never truncates mid-word. */
function shortFocusedDescriptionFact(description: unknown, focus: QuestionFocus): string | null {
  if (typeof description !== 'string' || !description.trim()) return null
  const clauses = description
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+|,\s*|\s+[-–]\s+/)
    .map((c) => shortFact(c, 72))
    .filter((c): c is string =>
      c !== null &&
      c.length >= 12 &&
      /\s/.test(c) &&
      !/(.)\1{4,}/.test(c) &&
      new Set(c.toLowerCase().replace(/\s/g, '')).size >= 5,
    )
  if (clauses.length === 0) return null
  const matched = clauses.filter((c) => factMatchesFocus(c, focus))
  const pool = matched.length > 0 ? matched : clauses
  return pool[0] ?? null
}

function factList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.trim()) return [value]
  return []
}

export function verifiedProductFact(ctx: ComparisonPitchContext): string | null {
  const product = ctx.product
  if (!product || product.fetchFailed) return null
  const approved = factList(product.merchantApprovedSellingPoints)
    .map((p) => shortFact(p))
    .filter((p): p is string => Boolean(p))
  if (approved.length > 0) return approved[0] as string
  const material = materialPhrase(
    [product.description, ...factList(product.merchantApprovedSellingPoints)].join(' '),
  )
  const type = shortFact(product.productType, 40)
  if (material && type && !isPlaceholder(type)) {
    return `${material.toLowerCase()} ${type.toLowerCase()}`
  }
  if (material) return material.toLowerCase()
  const focused = shortFocusedDescriptionFact(product.description, questionFocus(ctx.customerMessage))
  if (focused) return focused
  if (type && !isPlaceholder(type)) return type.toLowerCase()
  const tags = factList(product.tags)
    .map((tag) => shortFact(tag, 30))
    .filter((tag): tag is string => !isPlaceholder(tag))
    .slice(0, 2)
  if (tags.length > 0) return tags.join(', ')
  return shortFact(product.title || ctx.productTitle, 60)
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

type QuestionFocus = 'quality' | 'portable' | 'use' | 'material' | 'delivery' | 'size' | 'warranty' | 'general'

function questionFocus(message: string | null | undefined): QuestionFocus {
  const t = (message || '').toLowerCase()
  if (/\b(portable|travel|carry|compact|lightweight|light weight)\b/.test(t)) return 'portable'
  if (/\b(quality|durable|durability|premium|high quality|good quality|solid|sturdy|reliable)\b/.test(t)) return 'quality'
  if (/\b(material|fabric|made of|composition|leather|cotton|metal|wood)\b/.test(t)) return 'material'
  if (/\b(ship|shipping|deliver|delivery|dispatch|arrive)\b/.test(t)) return 'delivery'
  if (/\b(size|fit|dimension|length|width|height)\b/.test(t)) return 'size'
  if (/\b(warranty|guarantee|return|refund|replace)\b/.test(t)) return 'warranty'
  if (/\b(use|work|works|does it|can it|suitable|good for|best for)\b/.test(t)) return 'use'
  return 'general'
}

function factMatchesFocus(fact: string, focus: QuestionFocus): boolean {
  const t = fact.toLowerCase()
  if (focus === 'portable') return /\b(portable|travel|carry|compact|lightweight|light weight|fold|wireless)\b/.test(t)
  if (focus === 'quality') return /\b(quality|premium|durable|solid|sturdy|reliable|crafted|genuine|authentic|finish|built)\b/.test(t)
  if (focus === 'material') return /\b(material|fabric|made|composition|leather|cotton|metal|wood|steel|silk)\b/.test(t)
  if (focus === 'delivery') return /\b(ship|deliver|dispatch|arrival)\b/.test(t)
  if (focus === 'size') return /\b(size|fit|dimension|length|width|height|mm|cm|inch)\b/.test(t)
  if (focus === 'warranty') return /\b(warranty|guarantee|return|refund|replace|support)\b/.test(t)
  if (focus === 'use') return /\b(use|works|compatible|designed|ideal|suitable|for)\b/.test(t)
  return true
}

function stableHash(input: string): number {
  let h = 0
  for (let i = 0; i < input.length; i++) h = (h * 31 + input.charCodeAt(i)) | 0
  return Math.abs(h)
}

function pickVariant<T>(items: T[], seed: string): T {
  return items[stableHash(seed) % items.length]
}

// ── Clean product knowledge for the salesperson pitch ────────────────────────
// Everything here is derived only from the verified ProductContext: title,
// price, description, the merchant's approved selling points, and the variant
// attributes (size / colour / material options). Nothing is invented.

const MATERIAL_KEYWORDS = [
  'zenim','denim','cotton','linen','wool','polyester','silk','leather','suede',
  'chambray','twill','jersey','knit','rayon','viscose','spandex','elastane',
]

function materialPhrase(text: string): string | null {
  const t = text.toLowerCase()
  const found: string[] = []
  for (const kw of MATERIAL_KEYWORDS) {
    if (t.includes(kw) && !found.includes(kw)) found.push(kw)
  }
  if (found.length === 0) return null
  return found.slice(0, 2).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' & ')
}

const VARIANT_ASK_RE = /\b(?:sizes?|variants?|options?|colou?rs?|variant\s+names?)\b/i
const VARIANT_PRICE_ASK_RE = /\b(?:prices?|costs?|rates?|how\s+much|quote|quoting|quoted|listed|list|available|which|what)\b/i

export function asksVariantPrices(message: string | null | undefined): boolean {
  const t = (message || '').toLowerCase()
  return VARIANT_ASK_RE.test(t) && VARIANT_PRICE_ASK_RE.test(t)
}

export function variantPriceLines(ctx: ComparisonPitchContext): string[] {
  const product = ctx.product
  if (!product || product.fetchFailed || product.variants.length === 0) return []
  const currency = ctx.currency || product.currency
  const shown = product.variants.slice(0, 8)
  const lines = shown.map((variant) => {
    const title = cleanFact(variant.title, 50) || 'Default'
    const price = variant.price > 0 ? formatMoney(variant.price, currency) : 'price not listed'
    return `- ${title}: ${price}${variant.available === false ? ' (unavailable)' : ''}`
  })
  if (product.variants.length > shown.length) {
    lines.push(`- ...and ${product.variants.length - shown.length} more listed variants; tell me which one you mean.`)
  }
  return lines
}

function variantOverrideReply(ctx: ComparisonPitchContext): string | null {
  return asksVariantPrices(ctx.customerMessage) ? verifiedVariantPriceReply(ctx) : null
}

export function verifiedVariantPriceReply(ctx: ComparisonPitchContext): string | null {
  if (!asksVariantPrices(ctx.customerMessage)) return null
  const lines = variantPriceLines(ctx)
  if (lines.length === 0) {
    return "I can't verify a variant list here, so I won't guess prices. Tell me the exact size or variant you mean and I'll check the store's verified listing."
  }
  const product = ctx.product!
  const currency = ctx.currency || product.currency
  const seed = `${ctx.turnKey ?? ''}|${ctx.customerMessage ?? ''}|${ctx.persona ?? ''}`
  const lead = pickVariant([
    `Here are the verified listings for ${cleanFact(product.title || ctx.productTitle, 60) || 'this item'}:`,
    `From the store's live listing, here is what I can verify for ${cleanFact(product.title || ctx.productTitle, 60) || 'this item'}:`,
    `I can list the real variants and prices I have for ${cleanFact(product.title || ctx.productTitle, 60) || 'this item'}:`,
  ], seed)
  const selected = product.selectedVariant
    ? `You are asking about ${cleanFact(product.selectedVariant.title, 50) || 'the selected variant'} at ${product.selectedVariant.price > 0 ? formatMoney(product.selectedVariant.price, currency) : 'the listed price'}; I can work from that exact variant.`
    : ''
  const close = ctx.persona === 'strict_negotiator'
    ? 'Tell me which variant you want and I will quote from that listing.'
    : ctx.persona === 'playful_friend'
      ? 'Pick your size and I will work from that exact listing - no guessing.'
      : 'Tell me which size you want and I can work from that exact listing.'
  return [lead, ...lines, selected, close].filter(Boolean).join('\n')
}

function focusClose(ctx: ComparisonPitchContext, focus: QuestionFocus): string {
  if (focus === 'portable' || focus === 'quality' || focus === 'material' || focus === 'size' || focus === 'use') {
    if (ctx.persona === 'strict_negotiator') return 'Tell me how you plan to use it and I can confirm the fit.'
    if (ctx.persona === 'playful_friend') return "Tell me how you'll use it and I'll match the right detail."
    return "Tell me how you'll use it and I can confirm the best fit."
  }
  return closeLine(ctx)
}

/** Maximum characters for any auto-generated product pitch. Keeps every reply
 *  short, readable and understandable regardless of how messy catalog data is. */
const MAX_PITCH_CHARS = 200

export function buildSalesPitch(ctx: ComparisonPitchContext): string {
  // Explicit variant/price questions get the honest structured listing.
  const variantReply = variantOverrideReply(ctx)
  if (variantReply) return variantReply

  const focus = questionFocus(ctx.customerMessage)
  const fact = verifiedProductFact(ctx)
  const title = shortFact(ctx.product?.title || ctx.productTitle, 48)
  const listed = cleanFact(ctx.listedPrice, 30)
  const framing = cleanFact(ctx.roleplay, 30)

  // One clean, short fact sentence — never a raw description dump, shop/vendor
  // name, "Default Title", or a stacked list of catalogue attributes.
  const answerPart = fact
    ? fact.replace(/\.$/, '')
    : "I can only confirm verified store details for this item, and I won't guess specs or reviews"

  const prefix = !isPlaceholder(title) ? `${title}: ` : ''
  const priceLine = listed ? ` Listed at ${listed}.` : ''
  const frameLine = framing ? ` ${framing} framing noted.` : ''
  const close = focusClose(ctx, focus)

  let reply = `${prefix}${answerPart}.${priceLine}${frameLine} ${close}`.trim()
  if (reply.length > MAX_PITCH_CHARS) {
    reply = `${prefix}${answerPart.slice(0, 60).trimEnd().replace(/[.,;:\s]+$/, '')}.${frameLine} ${close}`
  }
  return reply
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
  const variantReply = variantOverrideReply(ctx)
  if (variantReply) return variantReply
  const fact = verifiedProductFact(ctx)
  const grounded = replyAlreadyGrounded(trimmed, fact)
  const hasClose = CLOSE_PATTERN.test(trimmed) || ASK_PATTERN.test(trimmed)
  if (grounded) return hasClose ? reply : `${trimmed}\n${focusClose(ctx, questionFocus(ctx.customerMessage))}`.trim()
  if (VALUE_PATTERN.test(trimmed) && hasClose) return reply
  return buildSalesPitch(ctx)
}

export function strengthenSalesPitchReply(reply: string, ctx: ComparisonPitchContext): string {
  const trimmed = reply.trim()
  if (!trimmed) return reply
  const variantReply = variantOverrideReply(ctx)
  if (variantReply) return variantReply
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
