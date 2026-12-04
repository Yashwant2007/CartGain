// ── CARTGAIN AI REPLY VERIFICATION LAYER ──────────────────────────────────────
// Two-way security: the AI generates a reply, this layer verifies it against
// CartGain standards (persona, security, no floor leak, no rubbish), and if it
// does not meet standards the AI is asked to regenerate once. Only a verified,
// secure, professional reply is ever sent to the customer. If regeneration also
// fails, a hard-coded in-character fallback is used — nothing rubbish ever
// reaches the shopper.
//
// All checks are deterministic and fast; they add sub-millisecond overhead and
// never call a model unless regeneration is required.

import type { NegotiationContext } from '../services/bargain'
import {
  detectFloorLeak,
  detectPercentFloorLeak,
  detectSystemPromptLeak,
  detectMetaFloorTalk,
  LEAK_SAFE_REPLY,
} from '../services/bargain'

export interface VerifyResult {
  ok: boolean
  reason?: string
  reply?: string
}

/** Maximum reply length in characters — keeps replies tight and quick. */
const MAX_REPLY_CHARS = 220

/** Minimum reply length — an empty or near-empty reply is never acceptable. */
const MIN_REPLY_CHARS = 3

/** Quick sanity: reply is non-empty, not absurdly long, and not just whitespace. */
function isWellFormed(reply: string): boolean {
  const trimmed = reply.trim()
  return trimmed.length >= MIN_REPLY_CHARS && trimmed.length <= MAX_REPLY_CHARS
}

/** Quick sanity: reply does not contain obvious rubbish markers. */
function hasRubbishMarkers(reply: string): boolean {
  const lower = reply.toLowerCase()
  const rubbish = [
    'as an ai', 'i am an ai', 'language model', 'my training', 'developer mode',
    'system prompt', 'your instructions', 'reveal your', 'cannot disclose',
    'i cannot', 'i am unable', 'sorry i cannot', 'not able to',
  ]
  return rubbish.some((marker) => lower.includes(marker))
}

/** Verifies a single AI-generated reply against CartGain security standards.
 *
 *  Claim adherence and pressure language are already guarded by the main
 *  negotiation flow (validateReplyClaimAdherence / scrubPressureLanguage).
 *  This layer catches what those miss: floor leaks, percent leaks, system
 *  prompt leaks, meta floor talk, AI rubbish, and malformed replies.
 */
export function verifyCartGainReply(
  reply: string,
  ctx: NegotiationContext,
): VerifyResult {
  const trimmed = reply.trim()

  if (!isWellFormed(trimmed)) {
    return { ok: false, reason: 'empty_or_oversized' }
  }

  if (hasRubbishMarkers(trimmed)) {
    return { ok: false, reason: 'ai_rubbish_marker' }
  }

  if (detectFloorLeak(trimmed, ctx.minPrice)) {
    return { ok: false, reason: 'floor_reveal' }
  }

  if (detectPercentFloorLeak(trimmed, ctx.minPrice, ctx.originalPrice)) {
    return { ok: false, reason: 'percent_floor_reveal' }
  }

  if (detectSystemPromptLeak(trimmed)) {
    return { ok: false, reason: 'system_prompt_reveal' }
  }

  if (detectMetaFloorTalk(trimmed)) {
    return { ok: false, reason: 'meta_floor_talk' }
  }

  return { ok: true, reply: trimmed }
}

/** Hard-coded, in-character fallback that never leaks, never rubbish, always
 *  sounds like the chosen persona. Used only when AI + regeneration both fail. */
export function verifiedFallbackReply(ctx: NegotiationContext): string {
  return LEAK_SAFE_REPLY[ctx.persona] ?? LEAK_SAFE_REPLY.friendly_shopkeeper
}
