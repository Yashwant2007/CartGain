import { isConversationState } from '../conversation-state'
import { extractPrice } from '../text'
import { classifyShopperCue } from './shopper-cues'
import type { AvatarState } from './avatar-state'
import type { ExpressionState } from './expressions'
import type { V2AvatarVariant } from './v2-shopkeepers'

export const V2_REACTIONS = [
  {
    id: 'lowball',
    label: 'Lowball',
    trigger: 'Shopper names a price below the listed price',
    example: 'Can you do ₹700?',
    response: 'That is below what I can do — let me show you the real value.',
    expression: 'skeptical',
    state: 'surprised',
    sheet: 'a',
    position: '0% 0%',
    motion: 'lean',
  },
  {
    id: 'absurd',
    label: 'Absurd offer',
    trigger: 'Shopper names a wildly unrealistic price',
    example: '₹50 is all I can do.',
    response: 'That is far below what I can do, but let me show you the value.',
    expression: 'surprised',
    state: 'surprised',
    sheet: 'a',
    position: '0% 0%',
    motion: 'pop',
  },
  {
    id: 'counter',
    label: 'Counter',
    trigger: 'Shopper makes a realistic counter-offer',
    example: 'Can you do ₹800?',
    response: 'I can work with that. Here is where we can meet.',
    expression: 'negotiating',
    state: 'negotiating',
    sheet: 'a',
    position: '100% 0%',
    motion: 'lean',
  },
  {
    id: 'comparing',
    label: 'Comparing',
    trigger: 'Shopper compares the price with another store',
    example: 'I saw it cheaper on Amazon.',
    response: 'I understand — let us look at what is included here.',
    expression: 'focused',
    state: 'calculating',
    sheet: 'a',
    position: '100% 0%',
    motion: 'tilt',
  },
  {
    id: 'rude',
    label: 'Rude',
    trigger: 'Shopper is insulting or aggressive',
    example: 'This is such a scam.',
    response: 'I want to help, but let us keep this respectful.',
    expression: 'warning',
    state: 'confused',
    sheet: 'a',
    position: '0% 100%',
    motion: 'shake',
  },
  {
    id: 'flattery',
    label: 'Flattery',
    trigger: 'Shopper compliments the shopkeeper',
    example: "You've been really helpful!",
    response: 'Thank you, that means a lot. Let me make this easy for you.',
    expression: 'impressed',
    state: 'happy',
    sheet: 'a',
    position: '100% 100%',
    motion: 'pop',
  },
  {
    id: 'thanks',
    label: 'Thank you',
    trigger: 'Shopper says thank you',
    example: 'Thanks a lot!',
    response: 'You are very welcome. Happy to help.',
    expression: 'happy',
    state: 'happy',
    sheet: 'a',
    position: '100% 100%',
    motion: 'nod',
  },
  {
    id: 'joke',
    label: 'Laughing',
    trigger: 'Shopper jokes or laughs',
    example: 'Haha that is funny 😂',
    response: 'Glad you liked that. Let us find a price you like too.',
    expression: 'amused',
    state: 'happy',
    sheet: 'a',
    position: '100% 100%',
    motion: 'bounce',
  },
  {
    id: 'greeting',
    label: 'Greeting',
    trigger: 'Shopper says hello',
    example: 'Hey there!',
    response: 'Hello! Tell me what you are looking for.',
    expression: 'happy',
    state: 'greeting',
    sheet: 'a',
    position: '100% 100%',
    motion: 'wave',
  },
  {
    id: 'trend',
    label: 'Trend talk',
    trigger: 'Shopper makes casual pop-culture or trend small talk',
    example: 'Is this the 2026 model?',
    response: 'Good question. Let us stick to the details that matter for this item.',
    expression: 'curious',
    state: 'recommending',
    sheet: 'b',
    position: '100% 100%',
    motion: 'tilt',
  },
  {
    id: 'question',
    label: 'Question',
    trigger: 'Shopper asks about the product or price',
    example: 'What is it made of?',
    response: 'Happy to help. Here is what you need to know.',
    expression: 'curious',
    state: 'recommending',
    sheet: 'b',
    position: '100% 100%',
    motion: 'lean',
  },
  {
    id: 'recommendation',
    label: 'Showing options',
    trigger: 'Shopper asks for alternatives or suggestions',
    example: 'Do you have something else?',
    response: 'Let me show you a few verified options.',
    expression: 'encouraging',
    state: 'recommending',
    sheet: 'b',
    position: '100% 100%',
    motion: 'present',
  },
  {
    id: 'hesitation',
    label: 'Hesitation',
    trigger: 'Shopper is thinking it over or unsure',
    example: 'Let me think about it.',
    response: 'Take your time. I can explain the details while you decide.',
    expression: 'uncertain',
    state: 'confused',
    sheet: 'b',
    position: '0% 0%',
    motion: 'settle',
  },
  {
    id: 'confused',
    label: 'Confused',
    trigger: 'Shopper says they do not understand',
    example: "Sorry, what do you mean?",
    response: 'No problem — let me explain that more simply.',
    expression: 'uncertain',
    state: 'confused',
    sheet: 'b',
    position: '0% 0%',
    motion: 'tilt',
  },
  {
    id: 'budget',
    label: 'Budget',
    trigger: 'Shopper explains a budget constraint',
    example: 'My budget is tight.',
    response: 'I understand. Let me see what is possible within that.',
    expression: 'concerned',
    state: 'confused',
    sheet: 'b',
    position: '0% 0%',
    motion: 'settle',
  },
  {
    id: 'apology',
    label: 'Apology',
    trigger: 'Shopper apologises or corrects themselves',
    example: 'Sorry, I meant ₹800.',
    response: 'No worries at all. Let us continue.',
    expression: 'relieved',
    state: 'happy',
    sheet: 'a',
    position: '100% 100%',
    motion: 'nod',
  },
  {
    id: 'walk_away',
    label: 'Walk-away',
    trigger: 'Shopper says they are leaving or not interested',
    example: "Forget it, I'm leaving.",
    response: 'No problem at all — the offer stays here if you return.',
    expression: 'disappointed',
    state: 'disappointed',
    sheet: 'b',
    position: '100% 0%',
    motion: 'recede',
  },
  {
    id: 'deal',
    label: 'Deal',
    trigger: 'Shopper accepts the price or opens checkout',
    example: "I'll take it.",
    response: 'Deal — let me lock that price for you.',
    expression: 'celebrating',
    state: 'celebrating',
    sheet: 'b',
    position: '0% 100%',
    motion: 'celebrate',
  },
  {
    id: 'extras',
    label: 'Listening',
    trigger: 'Every other grounded chat message',
    example: 'I am just browsing right now.',
    response: 'Take a look. I am here if you want a deal.',
    expression: 'listening',
    state: 'recommending',
    sheet: 'b',
    position: '100% 100%',
    motion: 'listen',
  },
  // ── Sales-scene sheet (4×2): higher-context poses that back the storefront
  //    journey. The sheet is 1344×768 (336×384 cells), so it is painted at
  //    `350% 200%` and centred per column; a square avatar box keeps the art's
  //    true aspect without cropping.
  {
    id: 'scene_greeting',
    label: 'Greeting',
    trigger: 'Shopper opens the conversation',
    example: 'Hey there!',
    response: 'Hello! Tell me what you are looking for.',
    expression: 'happy',
    state: 'greeting',
    sheet: 'scene',
    position: '-2.5% 0%',
    motion: 'wave',
  },
  {
    id: 'scene_offer',
    label: 'Presenting the offer',
    trigger: 'The shopkeeper puts a price, discount or bundle on the table',
    example: 'I can do ₹900 for you.',
    response: 'Here is where we can meet.',
    expression: 'negotiating',
    state: 'negotiating',
    sheet: 'scene',
    position: '32.5% 0%',
    motion: 'present',
  },
  {
    id: 'scene_recommendation',
    label: 'Personalised recommendation',
    trigger: 'The shopkeeper recommends a verified alternative or matching item',
    example: 'Do you have something else?',
    response: 'Let me show you a few verified options.',
    expression: 'encouraging',
    state: 'recommending',
    sheet: 'scene',
    position: '67.5% 0%',
    motion: 'present',
  },
  {
    id: 'scene_checkout',
    label: 'Checkout assistance',
    trigger: 'The shopper moves to checkout or asks how to buy',
    example: 'How do I check out?',
    response: 'Let me walk you through it.',
    expression: 'impressed',
    state: 'guiding_to_checkout',
    sheet: 'scene',
    position: '102.5% 0%',
    motion: 'nod',
  },
  {
    id: 'scene_welcome_back',
    label: 'Welcome back',
    trigger: 'A returning shopper reopens the conversation',
    example: 'I am back.',
    response: 'Welcome back — shall we pick up where we left off?',
    expression: 'happy',
    state: 'greeting',
    sheet: 'scene',
    position: '-2.5% 100%',
    motion: 'wave',
  },
  {
    id: 'scene_upsell',
    label: 'Upsell moment',
    trigger: 'The shopkeeper suggests an add-on, bundle or upgrade',
    example: 'Should I add the case too?',
    response: 'It pairs well with what you picked.',
    expression: 'excited',
    state: 'recommending',
    sheet: 'scene',
    position: '32.5% 100%',
    motion: 'pop',
  },
  {
    id: 'scene_apology',
    label: 'Apology',
    trigger: 'The shopkeeper apologises for a mistake or confusion',
    example: 'Sorry about that!',
    response: 'My apologies — let me make it right.',
    expression: 'relieved',
    state: 'happy',
    sheet: 'scene',
    position: '67.5% 100%',
    motion: 'nod',
  },
  {
    id: 'scene_recovery',
    label: 'Service recovery',
    trigger: 'The shopkeeper resolves a bad experience without touching the price',
    example: 'This is really frustrating.',
    response: 'I understand — let me make this right for you.',
    expression: 'concerned',
    state: 'confused',
    sheet: 'scene',
    position: '102.5% 100%',
    motion: 'settle',
  },
] as const

export type BargainReaction = (typeof V2_REACTIONS)[number]['id']
export type ReactionSheet = 'a' | 'b' | 'scene'
export type ReactionMotion =
  | 'listen' | 'settle' | 'pop' | 'shake' | 'nod' | 'bounce'
  | 'wave' | 'tilt' | 'lean' | 'present' | 'recede' | 'celebrate'

type ReactionDefinition = (typeof V2_REACTIONS)[number]
const REACTION_BY_ID = Object.fromEntries(V2_REACTIONS.map((reaction) => [reaction.id, reaction])) as Record<BargainReaction, ReactionDefinition>

export const REACTION_EXPRESSION: Record<BargainReaction, ExpressionState> = Object.fromEntries(
  V2_REACTIONS.map((reaction) => [reaction.id, reaction.expression]),
) as Record<BargainReaction, ExpressionState>

export const REACTION_STATE: Record<BargainReaction, AvatarState> = Object.fromEntries(
  V2_REACTIONS.map((reaction) => [reaction.id, reaction.state]),
) as Record<BargainReaction, AvatarState>

export const REACTION_MOTION: Record<BargainReaction, ReactionMotion> = Object.fromEntries(
  V2_REACTIONS.map((reaction) => [reaction.id, reaction.motion]),
) as Record<BargainReaction, ReactionMotion>

const SHEET_BY_VARIANT: Record<V2AvatarVariant, Record<ReactionSheet, string>> = {
  morgan: {
    a: '/assets/shopkeepers/v2/reactions/morgan-reactions-a.png',
    b: '/assets/shopkeepers/v2/reactions/morgan-reactions-b.png',
    scene: '/assets/shopkeepers/v2/reactions/morgan-reactions-scene.png',
  },
  riley: {
    a: '/assets/shopkeepers/v2/reactions/riley-reactions-a.png',
    b: '/assets/shopkeepers/v2/reactions/riley-reactions-b.png',
    scene: '/assets/shopkeepers/v2/reactions/riley-reactions-scene.png',
  },
  alex: {
    a: '/assets/shopkeepers/v2/reactions/alex-reactions-a.png',
    b: '/assets/shopkeepers/v2/reactions/alex-reactions-b.png',
    scene: '/assets/shopkeepers/v2/reactions/alex-reactions-scene.png',
  },
}

/**
 * The background-size each sheet must be painted at to land on one cell.
 * The `a`/`b` reaction sheets are 2×2 squares; the sales-scene sheet is 4×2
 * (336×384 cells), so it is blown up to `350% 200%` — that keeps every cell's
 * true aspect inside a square art box and just letterboxes the sides.
 */
export function v2ReactionBackgroundSize(sheet: ReactionSheet): string {
  return sheet === 'scene' ? '350% 200%' : '200% 200%'
}

export function isBargainReaction(value: unknown): value is BargainReaction {
  return typeof value === 'string' && (V2_REACTIONS as readonly { id: string }[]).some((r) => r.id === value)
}

export function v2ReactionSheet(variant: V2AvatarVariant, sheet: ReactionSheet): string {
  return SHEET_BY_VARIANT[variant][sheet]
}

export function v2ReactionCell(reaction: BargainReaction): { sheet: ReactionSheet; position: string } {
  const cell = REACTION_BY_ID[reaction]
  return { sheet: cell?.sheet ?? 'b', position: cell?.position ?? '100% 100%' }
}

/** The sprite cell a reaction paints. Two reactions with the same key look identical. */
export function reactionCellKey(reaction: BargainReaction): string {
  const { sheet, position } = v2ReactionCell(reaction)
  return `${sheet}:${position}`
}

/** Strong reactions are tied to a real event and must never be swapped for variety. */
const STRONG_REACTION_IDS: ReadonlySet<BargainReaction> = new Set<BargainReaction>([
  'rude',
  'walk_away',
  'deal',
  'absurd',
  'lowball',
])

/**
 * Safe, non-terminal reactions ordered so consecutive picks land on different
 * sprite cells. Used only to keep two replies from showing the same face.
 */
const DISTINCT_ROTATION: readonly BargainReaction[] = [
  'counter',
  'question',
  'hesitation',
  'recommendation',
  'flattery',
  'thanks',
  'extras',
]

/**
 * Guarantee a reply always gets a reaction and never repeats the previous
 * reply's sprite cell. Presentation only: the cell table is not remapped, and
 * strong event reactions pass through untouched.
 */
export function distinctReplyReaction(
  primary: BargainReaction | null | undefined,
  previous: BargainReaction | null | undefined,
): BargainReaction {
  const next = primary ?? 'extras'
  if (STRONG_REACTION_IDS.has(next)) return next
  if (!previous) return next
  const previousKey = reactionCellKey(previous)
  if (reactionCellKey(next) !== previousKey) return next
  for (const alt of DISTINCT_ROTATION) {
    if (!STRONG_REACTION_IDS.has(alt) && reactionCellKey(alt) !== previousKey) return alt
  }
  return next
}

/**
 * Pick the visual reaction from the shopper's own words. This is presentation
 * only: it never changes the reply, the counter-offer or the floor.
 */
export function reactionForShopperMessage(
  message: string,
  originalPrice?: number | null,
): BargainReaction {
  const text = message.trim()
  if (!text) return 'extras'

  const cue = classifyShopperCue(text, originalPrice)
  if (cue === 'insult') return 'rude'
  if (cue === 'walkout') return 'walk_away'
  if (cue === 'purchase_ready') return 'deal'
  if (cue === 'greeting') return 'scene_greeting'
  if (cue === 'gratitude') return 'thanks'
  if (cue === 'flattery') return 'flattery'
  if (cue === 'joke') return 'joke'
  if (cue === 'trend') return 'trend'
  if (cue === 'recommendation') return 'scene_recommendation'
  if (cue === 'apology') return 'scene_apology'
  if (cue === 'confusion') return 'confused'
  if (cue === 'mash' || cue === 'hesitation') return 'hesitation'
  if (cue === 'budget') return 'budget'
  if (cue === 'question') return 'question'

  const offer = extractPrice(text)
  const ratio = offer != null && originalPrice != null && Number.isFinite(originalPrice) && originalPrice > 0
    ? offer / originalPrice
    : null
  if ((cue === 'lowball' || cue === 'complaint') && ratio != null && ratio <= 0.25) return 'absurd'
  // A complaint that names no number at all is a service-recovery moment, not a
  // bid; a complaint about a real price ("714 is too much") still reads lowball.
  if (cue === 'complaint' && ratio == null && !/\d/.test(text)) return 'scene_recovery'
  if (cue === 'lowball' || cue === 'complaint') return 'lowball'
  if (cue === 'comparison') return 'comparing'
  if (cue === 'counter') return 'counter'

  return 'extras'
}

const REPLY_DEAL_RE = /\b(deal|agreed|accepted|locked in|locked|confirmed|congratulations|congrats|great choice|done deal|enjoy it)\b/i
const REPLY_THANKS_RE = /\b(you(?:'re| are) welcome|thank you|thanks a lot|appreciate it|my pleasure)\b/i
const REPLY_JOKE_RE = /\b(haha|hehe|lol|lmao|joking|kidding|funny|hilarious|made you smile)\b/i
const REPLY_RECOMMEND_RE = /\b(here are|let me show|options|alternatives|recommend|suggest|other one)\b/i
const REPLY_CHEER_RE = /\b(great|glad|happy|delighted|awesome|wonderful|excellent|thank|thanks|appreciate|love|perfect|nice|well done)\b/i
const REPLY_HESITATE_RE = /\b(maybe|not sure|take your time|think it over|hmm|while you decide)\b/i
const REPLY_DECLINE_RE = /\b(no problem|no worries|come back|change your mind|goodbye|totally understand|i understand)\b/i
const REPLY_FIRM_RE = /\b(can'?t|cannot|won'?t|not possible|impossible|below (?:what|my|that)|out of (?:my )?range|best i can do)\b/i
const REPLY_OFFER_RE = /\b(counter|price|offer|meet|middle|discount|final)\b|[₹$]\s*\d|\brs\.?\s*\d|\b(?:can do|i can do|let'?s do|how about|what about)\b/i
const REPLY_RECOVERY_RE = /\b(inconvenience|make it right|make this right|fix (?:this|that)|sort (?:this|it) out|put this right)\b/i
const REPLY_APOLOGY_RE = /\b(sorry|apologies|apologize|apologise|my bad|that was my mistake)\b/i
const REPLY_UPSELL_RE = /\b(bundle|add[- ]?on|add (?:the|this|that|another|a|an|it)\b|also get|pair it|pairs well|upgrade|accessor|throw in|extra)\b/i
const REPLY_CHECKOUT_RE = /\b(checkout|check out|complete your order|secure it|place your order|your cart|add to cart)\b/i
const REPLY_WELCOME_BACK_RE = /\b(welcome back|good to see you again|nice to see you again)\b/i

export function reactionForShopperReply(reply: string | null | undefined): BargainReaction | null {
  const text = reply?.trim()
  if (!text) return null
  if (REPLY_DEAL_RE.test(text)) return 'deal'
  // A firm price refusal ("sorry, I can't go below…") is still a lowball, so
  // the firm check runs before the apologetic/service-recovery checks.
  if (REPLY_FIRM_RE.test(text)) return 'lowball'
  if (REPLY_RECOVERY_RE.test(text)) return 'scene_recovery'
  if (REPLY_WELCOME_BACK_RE.test(text)) return 'scene_welcome_back'
  if (REPLY_APOLOGY_RE.test(text)) return 'scene_apology'
  if (REPLY_CHECKOUT_RE.test(text)) return 'scene_checkout'
  if (REPLY_UPSELL_RE.test(text)) return 'scene_upsell'
  if (REPLY_DECLINE_RE.test(text)) return 'walk_away'
  if (REPLY_THANKS_RE.test(text)) return 'thanks'
  if (REPLY_JOKE_RE.test(text)) return 'joke'
  if (REPLY_RECOMMEND_RE.test(text)) return 'scene_recommendation'
  if (REPLY_OFFER_RE.test(text)) return 'scene_offer'
  if (REPLY_CHEER_RE.test(text)) return 'flattery'
  if (REPLY_HESITATE_RE.test(text)) return 'hesitation'
  if (/\?/.test(text)) return 'question'
  return null
}

const STRONG_CUSTOMER_REACTIONS: ReadonlySet<BargainReaction> = new Set<BargainReaction>([
  'rude',
  'walk_away',
  'deal',
  'absurd',
  'lowball',
])

export interface ReactionAnimationContext {
  customerMessage?: string | null
  aiReply?: string | null
  originalPrice?: number | null
  decision?: string | null
  ended?: string | null
  conversationState?: string | null
  /** True when the shopper is resuming an existing conversation. */
  welcomeBack?: boolean
}

/** Keep the face attached to the shopper's words across the whole turn. */
export function reactionForAnimation(
  event: string,
  ctx: ReactionAnimationContext = {},
): BargainReaction | null {
  if (isConversationState(ctx.conversationState)) {
    if (ctx.conversationState === 'COMPLETED') return 'deal'
    if (['REJECTED', 'EXPIRED', 'CANCELLED'].includes(ctx.conversationState)) return 'walk_away'
    if (['CUSTOMER_HESITATION', 'HUMAN_SUPPORT_REQUIRED'].includes(ctx.conversationState)) return 'hesitation'
  }

  const fromMessage = ctx.customerMessage
    ? reactionForShopperMessage(ctx.customerMessage, ctx.originalPrice)
    : null
  const fromReply = event === 'ai_reply' || event === 'counter_offer'
    ? reactionForShopperReply(ctx.aiReply)
    : null

  if (event === 'deal_accepted' || ctx.ended === 'accepted') return 'deal'
  if (event === 'checkout_started') return 'scene_checkout'
  if (event === 'deal_rejected' || ctx.ended === 'rejected' || ctx.ended === 'abandoned') {
    return 'walk_away'
  }
  if (event === 'greeting' && ctx.welcomeBack) return 'scene_welcome_back'
  if (event !== 'customer_typing' && fromMessage && STRONG_CUSTOMER_REACTIONS.has(fromMessage)) return fromMessage
  if (event === 'recommendations_shown') return 'scene_recommendation'
  if (fromReply) return fromReply
  if (fromMessage && event !== 'customer_typing') return fromMessage
  if (event === 'counter_offer') return 'scene_offer'

  return null
}
