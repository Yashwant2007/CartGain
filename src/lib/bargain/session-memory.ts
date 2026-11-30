import type { CustomerEmotion, SocialSignals } from './behavior'
import type { IntentAnalysis } from './intent'
import type { LiveTurnAnalysis } from './live-turn'

export type CustomerPersonality =
  | 'aggressive_bargainer'
  | 'friendly_shopper'
  | 'silent_negotiator'
  | 'budget_conscious'
  | 'funny_customer'
  | 'skeptical_buyer'
  | 'indecisive_shopper'
  | 'comparison_shopper'
  | 'unknown'

export interface SessionMemory {
  name: string | null
  need: string | null
  budget: number | null
  objection: string | null
  emotion: CustomerEmotion
  tone: 'brief' | 'warm' | 'playful' | 'calm' | 'detailed'
  offerTrend: 'new' | 'rising' | 'flat' | 'falling' | null
  seriousness: 'serious' | 'casual' | 'time_waster' | null
  offTopicCount: number
  concessionCount: number
  pattern: string
  nextMove: string
  recentAiReplies: string[]
  customerPersonality: CustomerPersonality
  offerHistory: Array<{ price: number; direction: 'customer' | 'merchant'; accepted: boolean }>
  resolvedObjections: string[]
  turnCount: number
}

export interface SessionMemoryInput {
  intent?: IntentAnalysis | null
  signals?: SocialSignals | null
  liveTurn?: LiveTurnAnalysis | null
  customerOfferTrend?: 'new' | 'rising' | 'flat' | 'falling' | null
  seriousness?: 'serious' | 'casual' | 'time_waster' | null
  offTopicCount?: number
  concessionCount?: number
  currencySymbol?: string
  prior?: SessionMemory | null
  recentAiReplies?: string[]
  customerPersonality?: CustomerPersonality
  offerHistory?: Array<{ price: number; direction: 'customer' | 'merchant'; accepted: boolean }>
  resolvedObjections?: string[]
  turnCount?: number
  customerMessage?: string
}

const RANDOM_MODES = new Set(['nonsense', 'emoji_only', 'off_topic', 'probe', 'insult', 'joke'])

function safeNeed(value: string | null | undefined): string | null {
  if (!value) return null
  const cleaned = value
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\uD800-\uDBFF\uDC00-\uDFFF]/g, ' ')
    .replace(/[^\w\s/\-\u00C0-\uFFFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
  return cleaned || null
}

function toneFor(signals?: SocialSignals | null): SessionMemory['tone'] {
  if (!signals) return 'warm'
  if (signals.emotion === 'frustrated') return 'calm'
  if (signals.emotion === 'playful' || signals.emotion === 'excited') return 'playful'
  if (signals.terse) return 'brief'
  if (signals.verbose) return 'detailed'
  return 'warm'
}

function patternFor(input: SessionMemoryInput): string {
  if (input.liveTurn && RANDOM_MODES.has(input.liveTurn.mode)) {
    return 'They are testing or drifting off-topic; warmth plus a calm redirect works better than pressure.'
  }
  if ((input.offTopicCount ?? 0) >= 2) {
    return 'They have drifted repeatedly; keep the frame short and bring them back once.'
  }
  if (input.customerOfferTrend === 'rising') {
    return 'Their number moved toward you. Reward the movement, but make the give and get explicit.'
  }
  if (input.customerOfferTrend === 'flat' || input.customerOfferTrend === 'falling') {
    return 'They repeated or lowered their number. Hold, change the wording, and ask what would make it work.'
  }
  if ((input.concessionCount ?? 0) >= 2) {
    return 'You have already moved more than once. Stop making silent concessions and ask for a real decision.'
  }
  if (input.seriousness === 'time_waster') {
    return 'Signals suggest low buying intent. Stay polite, keep answers short, and do not spend margin here.'
  }
  return 'No strong pattern yet. Diagnose one thing that matters, then take one clear next step.'
}

export function detectCustomerPersonality(input: SessionMemoryInput): CustomerPersonality {
  const msg = (input.customerMessage ?? '').toLowerCase()
  const signals = input.signals
  const intent = input.intent
  const prior = input.prior

  // Aggressive bargainer: very low offers, direct demands, ALL CAPS
  if (signals?.directDemand && (signals?.capsEmphasis || (input.intent?.budget != null && input.intent.budget < 0.5))) {
    return 'aggressive_bargainer'
  }
  // Funny customer: humor, jokes, emoji, memes
  if ((signals?.emotion as string) === 'playful' || /😂|🤣|lol|haha|funny|joke|meme|sarcasm/i.test(msg)) {
    return 'funny_customer'
  }
  // Silent negotiator: very short messages
  if (signals?.terse && (msg.split(/\s+/).length <= 3)) {
    return 'silent_negotiator'
  }
  // Budget conscious: mentions budget, spending limit, can only afford
  if (intent?.intent === 'BUDGET_CONSTRAINT' || /budget|afford|only have|can't spend|limit/i.test(msg)) {
    return 'budget_conscious'
  }
  // Skeptical buyer: questions quality, authenticity, trust
  if (intent?.objection === 'QUALITY' || intent?.objection === 'TRUST' || /fake|real|authentic|quality|genuine|scam/i.test(msg)) {
    return 'skeptical_buyer'
  }
  // Comparison shopper: compares with competitors
  if (intent?.objection === 'COMPARISON' || intent?.intent === 'COMPARISON' || /amazon|flipkart|competitor|cheaper elsewhere|other (store|site|shop)/i.test(msg)) {
    return 'comparison_shopper'
  }
  // Indecisive shopper: hesitation, needs reassurance
  if (intent?.intent === 'PURCHASE_HESITATION' || signals?.emotion === 'hesitant' || /not sure|maybe|thinking|decide/i.test(msg)) {
    return 'indecisive_shopper'
  }
  // Friendly shopper: polite, warm, conversational
  if (signals?.polite || signals?.greeted || signals?.emotion === 'excited' || signals?.emotion === 'playful') {
    return 'friendly_shopper'
  }
  return prior?.customerPersonality ?? 'unknown'
}

function nextMoveFor(input: SessionMemoryInput): string {
  const intent = input.intent
  if (input.liveTurn?.mode === 'insult') {
    return 'Set a professional boundary and pause negotiation until the tone resets. Do not quote or move any price.'
  }
  if (input.liveTurn?.mode === 'probe' || input.liveTurn?.mode === 'nonsense' || input.liveTurn?.mode === 'emoji_only') {
    return 'Ask one clarifying question. Do not quote, move or imply any price.'
  }
  if (input.signals?.reasking || input.liveTurn?.mode === 'reask') {
    return 'Answer the repeated point directly with fresh wording, then ask one decisive question.'
  }
  if (input.customerOfferTrend === 'rising') {
    return 'Make one real, bounded step and label what you need in return.'
  }
  if (input.customerOfferTrend === 'flat' || input.customerOfferTrend === 'falling') {
    return 'Hold the current position, name the repeated pattern lightly, and ask one diagnostic question.'
  }
  if (intent?.objection && intent.objection !== 'PRICE') {
    return 'Resolve the stated non-price concern with verified facts before discussing any number.'
  }
  if (input.signals?.emotion === 'frustrated') {
    return 'Acknowledge the frustration first, then solve one concrete thing.'
  }
  if (input.signals?.emotion === 'hesitant' || intent?.intent === 'PURCHASE_HESITATION') {
    return 'Reduce one verified risk and ask what they need to feel comfortable.'
  }
  if (intent?.intent === 'PURCHASE_READY') {
    return 'Close calmly with the already-issued price and checkout path only.'
  }
  return 'Ask one focused question that reveals need, budget or commitment before moving.'
}

export function buildSessionMemory(input: SessionMemoryInput): SessionMemory {
  const prior = input.prior ?? null
  const name = input.signals?.name ?? prior?.name ?? null
  const need = safeNeed(input.intent?.need) ?? prior?.need ?? null
  const budget = input.intent?.budget ?? prior?.budget ?? null
  const objection = input.intent?.objection ?? prior?.objection ?? null
  const emotion = input.signals?.emotion ?? prior?.emotion ?? 'neutral'
  const tone = input.signals ? toneFor(input.signals) : prior?.tone ?? 'warm'
  const offerTrend = input.customerOfferTrend ?? prior?.offerTrend ?? null
  const seriousness = input.seriousness ?? prior?.seriousness ?? null
  const offTopicCount = Math.max(0, Math.round(input.offTopicCount ?? prior?.offTopicCount ?? 0))
  const concessionCount = Math.max(0, Math.round(input.concessionCount ?? prior?.concessionCount ?? 0))
  const recentAiReplies = Array.isArray(input.recentAiReplies)
    ? input.recentAiReplies
    : Array.isArray(prior?.recentAiReplies)
      ? prior.recentAiReplies
      : []
  const customerPersonality = input.customerPersonality ?? detectCustomerPersonality(input) ?? prior?.customerPersonality ?? 'unknown'
  const offerHistory = Array.isArray(input.offerHistory)
    ? input.offerHistory
    : Array.isArray(prior?.offerHistory)
      ? prior.offerHistory
      : []
  const resolvedObjections = Array.isArray(input.resolvedObjections)
    ? input.resolvedObjections
    : Array.isArray(prior?.resolvedObjections)
      ? prior.resolvedObjections
      : []
  const turnCount = Math.max(0, Math.round(input.turnCount ?? (prior?.turnCount ?? 0) + 1))
  const resolvedInput: SessionMemoryInput = {
    ...input,
    seriousness,
    customerOfferTrend: offerTrend,
    offTopicCount,
    concessionCount,
  }
  return {
    name,
    need,
    budget,
    objection,
    emotion,
    tone,
    offerTrend,
    seriousness,
    offTopicCount,
    concessionCount,
    pattern: patternFor(resolvedInput),
    nextMove: nextMoveFor(resolvedInput),
    recentAiReplies: readRecentAiReplies(recentAiReplies),
    customerPersonality,
    offerHistory: offerHistory.slice(-10),
    resolvedObjections: Array.from(new Set(resolvedObjections)).slice(-10),
    turnCount,
  }
}

const TONES = new Set<SessionMemory['tone']>(['brief', 'warm', 'playful', 'calm', 'detailed'])
const PERSONALITIES = new Set<CustomerPersonality>([
  'aggressive_bargainer', 'friendly_shopper', 'silent_negotiator', 'budget_conscious',
  'funny_customer', 'skeptical_buyer', 'indecisive_shopper', 'comparison_shopper', 'unknown',
])
const EMOTIONS = new Set<CustomerEmotion>(['neutral', 'playful', 'frustrated', 'hesitant', 'excited', 'skeptical', 'apologetic'])
const TRENDS = new Set<NonNullable<SessionMemory['offerTrend']>>(['new', 'rising', 'flat', 'falling'])
const SERIOUSNESS = new Set<NonNullable<SessionMemory['seriousness']>>(['serious', 'casual', 'time_waster'])

function boundedMemoryText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const cleaned = value.replace(/\s+/g, ' ').trim().slice(0, max)
  return cleaned || null
}

export function normalizeReplyForMemory(value: string): string {
  return value
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[₹$€£¥]\s*\d[\d,]*(?:\.\d+)?/g, ' <price> ')
    .replace(/\b\d[\d,]*(?:\.\d+)?\s*(?:%|percent|rs\.?|inr|usd|eur|gbp)\b/g, ' <price> ')
    .replace(/\b\d[\d,]*(?:\.\d+)?\b/g, ' <num> ')
    .replace(/[^\w\s<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220)
}

export function rememberRecentAiReply(memory: SessionMemory | null | undefined, reply: string, limit = 6): SessionMemory | null {
  if (!memory) return null
  const normalized = normalizeReplyForMemory(reply)
  if (!normalized) return memory
  const existing = Array.isArray(memory.recentAiReplies) ? memory.recentAiReplies : []
  const next = [...existing.filter((entry) => entry !== normalized), normalized].slice(-Math.max(1, Math.min(12, limit)))
  if (next.length === existing.length && next.every((entry, index) => entry === existing[index])) return memory
  return { ...memory, recentAiReplies: next }
}

function readRecentAiReplies(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const deduped: string[] = []
  for (const entry of value) {
    const normalized = normalizeReplyForMemory(typeof entry === 'string' ? entry : '')
    if (!normalized || deduped.includes(normalized)) continue
    deduped.push(normalized)
    if (deduped.length >= 6) break
  }
  return deduped
}

export function readSessionMemory(value: unknown): SessionMemory | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (typeof record.pattern !== 'string' || typeof record.nextMove !== 'string') return null
  const tone = TONES.has(record.tone as SessionMemory['tone']) ? record.tone as SessionMemory['tone'] : 'warm'
  const emotion = EMOTIONS.has(record.emotion as CustomerEmotion) ? record.emotion as CustomerEmotion : 'neutral'
  const offerTrend = TRENDS.has(record.offerTrend as NonNullable<SessionMemory['offerTrend']>)
    ? record.offerTrend as NonNullable<SessionMemory['offerTrend']>
    : null
  const seriousness = SERIOUSNESS.has(record.seriousness as NonNullable<SessionMemory['seriousness']>)
    ? record.seriousness as NonNullable<SessionMemory['seriousness']>
    : null
  const customerPersonality = PERSONALITIES.has(record.customerPersonality as CustomerPersonality)
    ? record.customerPersonality as CustomerPersonality
    : 'unknown'
  const offerHistory = Array.isArray(record.offerHistory)
    ? record.offerHistory.filter((e: unknown) => e && typeof e === 'object').slice(-10) as SessionMemory['offerHistory']
    : []
  const resolvedObjections = Array.isArray(record.resolvedObjections)
    ? record.resolvedObjections.filter((e: unknown) => typeof e === 'string').slice(-10) as string[]
    : []
  const turnCount = typeof record.turnCount === 'number' && Number.isFinite(record.turnCount)
    ? Math.max(0, Math.round(record.turnCount))
    : 0
  return {
    name: boundedMemoryText(record.name, 80),
    need: boundedMemoryText(record.need, 60),
    budget: typeof record.budget === 'number' && Number.isFinite(record.budget) ? record.budget : null,
    objection: boundedMemoryText(record.objection, 60),
    emotion,
    tone,
    offerTrend,
    seriousness,
    offTopicCount: typeof record.offTopicCount === 'number' && Number.isFinite(record.offTopicCount)
      ? Math.max(0, Math.round(record.offTopicCount))
      : 0,
    concessionCount: typeof record.concessionCount === 'number' && Number.isFinite(record.concessionCount)
      ? Math.max(0, Math.round(record.concessionCount))
      : 0,
    pattern: record.pattern.slice(0, 240),
    nextMove: record.nextMove.slice(0, 240),
    recentAiReplies: readRecentAiReplies(record.recentAiReplies),
    customerPersonality,
    offerHistory,
    resolvedObjections,
    turnCount,
  }
}

export function readSessionMemoryFromMessages(
  messages: Array<{ role?: unknown; metadata?: unknown }> | null | undefined,
): SessionMemory | null {
  if (!Array.isArray(messages)) return null
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (!message || message.role !== 'ai') continue
    const memory = readSessionMemory(
      message.metadata && typeof message.metadata === 'object' && !Array.isArray(message.metadata)
        ? (message.metadata as Record<string, unknown>).sessionMemory
        : null,
    )
    if (memory) return memory
  }
  return null
}

export function countSessionMemorySignals(
  messages: Array<{ role?: unknown; metadata?: unknown }> | null | undefined,
  currentLiveTurnMode?: string | null,
): { offTopicCount: number; concessionCount: number } {
  let offTopicCount = 0
  let concessionCount = 0
  if (Array.isArray(messages)) {
    for (const message of messages) {
      if (!message || message.role !== 'ai') continue
      if (!message.metadata || typeof message.metadata !== 'object' || Array.isArray(message.metadata)) continue
      const metadata = message.metadata as Record<string, unknown>
      const mode = metadata.liveTurnMode
      if ((typeof mode === 'string' && RANDOM_MODES.has(mode)) || mode === 'probe' || mode === 'nonsense') offTopicCount++
      if (metadata.decision === 'counter') concessionCount++
    }
  }
  if (currentLiveTurnMode && (RANDOM_MODES.has(currentLiveTurnMode) || currentLiveTurnMode === 'probe' || currentLiveTurnMode === 'nonsense')) {
    offTopicCount++
  }
  return { offTopicCount, concessionCount }
}

export function semanticReplySimilarity(a: string, b: string): number {
  const na = normalizeReplyForMemory(a)
  const nb = normalizeReplyForMemory(b)
  if (!na || !nb) return 0
  const wordsA = new Set(na.split(/\s+/).filter((w) => w.length > 2))
  const wordsB = new Set(nb.split(/\s+/).filter((w) => w.length > 2))
  if (wordsA.size === 0 || wordsB.size === 0) return 0
  let intersection = 0
  for (const w of Array.from(wordsA)) {
    if (wordsB.has(w)) intersection++
  }
  const union = new Set(Array.from(wordsA).concat(Array.from(wordsB))).size
  return union > 0 ? intersection / union : 0
}
export function sessionMemoryPromptBlock(memory?: SessionMemory | null, currencySymbol = ''): string {
  if (!memory) return ''
  const known: string[] = []
  if (memory.name) known.push(`their name is ${memory.name}`)
  if (memory.need) known.push(`they care about ${memory.need}`)
  if (memory.budget != null) known.push(`they indicated around ${currencySymbol}${memory.budget}`)
  if (memory.objection) known.push(`their current concern is ${memory.objection.toLowerCase()}`)
  const knownLine = known.length > 0
    ? `What you already know: ${known.join('; ')}. Use it naturally ONCE if relevant; never repeat it mechanically.`
    : 'Do not assume facts the shopper has not shared.'
  const recent = Array.isArray(memory.recentAiReplies) ? memory.recentAiReplies.slice(-4) : []
  const antiRepeat = recent.length > 0
    ? `Avoid reusing these recent reply shapes/facts: ${recent.map((entry) => `"${entry.slice(0, 90)}"`).join(' | ')}.`
    : 'Keep the reply fresh; do not repeat your previous message.'
  const personalityLine = memory.customerPersonality && memory.customerPersonality !== 'unknown'
    ? `Customer personality: ${memory.customerPersonality.replace(/_/g, ' ')}. Adapt tone accordingly — be warm with friendly shoppers, concise with silent negotiators, value-focused with skeptical buyers, patient with indecisive ones.`
    : ''
  const offerLine = memory.offerHistory && memory.offerHistory.length > 0
    ? `Offer history (last ${memory.offerHistory.length}): ${memory.offerHistory.slice(-4).map((o) => `${o.direction === 'customer' ? 'shopper bid' : 'merchant offer'} ${currencySymbol}${o.price}${o.accepted ? ' (accepted)' : ''}`).join(', ')}. Do not re-offer a rejected number.`
    : ''
  const resolvedLine = memory.resolvedObjections && memory.resolvedObjections.length > 0
    ? `Already resolved concerns (do NOT re-litigate): ${memory.resolvedObjections.join(', ')}.`
    : ''
  const turnLine = memory.turnCount > 1
    ? `This is turn ${memory.turnCount}. Advance the conversation — do not restart greetings or re-explain settled points.`
    : ''
  return [
    'SESSION MEMORY (deterministic, from this conversation only — never mention this list):',
    knownLine,
    `Pattern: ${memory.pattern}`,
    `Next move: ${memory.nextMove}`,
    `Style: ${memory.tone} tone; match it without pretending to feel it.`,
    personalityLine,
    offerLine,
    resolvedLine,
    turnLine,
    antiRepeat,
  ].filter(Boolean).join('\n')
}
