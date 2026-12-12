import { AVATAR_STATES } from '../avatar-state'
import { EXPRESSION_STATES } from '../expressions'
import { resolveShopkeeperAnimation } from '../living'
import {
  REACTION_EXPRESSION,
  REACTION_MOTION,
  REACTION_STATE,
  V2_REACTIONS,
  distinctReplyReaction,
  reactionCellKey,
  reactionForAnimation,
  reactionForShopperMessage,
  reactionForShopperReply,
  v2ReactionBackgroundSize,
  v2ReactionCell,
  v2ReactionSheet,
  type BargainReaction,
  type ReactionMotion,
} from '../reactions'

describe('bargain reactions from shopper chat', () => {
  it.each<[string, number | null, BargainReaction]>([
    ['₹50 is all I can do.', 1000, 'absurd'],
    ['Can you do ₹500?', 1000, 'lowball'],
    ['Can you do ₹800?', 1000, 'counter'],
    ['I saw it cheaper on Amazon', 1000, 'comparing'],
    ['This is such a scam.', 1000, 'rude'],
    ["You've been really helpful, thank you!", 1000, 'flattery'],
    ['Thanks a lot!', 1000, 'thanks'],
    ['Haha that is funny 😂', 1000, 'joke'],
    ['Hey there!', 1000, 'scene_greeting'],
    ['Is this the 2026 model?', 1000, 'trend'],
    ['What is it made of?', 1000, 'question'],
    ['Do you have something else?', 1000, 'scene_recommendation'],
    ['Let me think about it.', 1000, 'hesitation'],
    ['Sorry, what do you mean?', 1000, 'confused'],
    ['My budget is tight', 1000, 'budget'],
    ['Sorry, I meant ₹800.', 1000, 'scene_apology'],
    ["Forget it, I'm leaving.", 1000, 'walk_away'],
    ["I'll take it.", 1000, 'deal'],
    ['This store looks nice.', 1000, 'extras'],
  ])('maps %s to %s', (message, originalPrice, expected) => {
    expect(reactionForShopperMessage(message, originalPrice)).toBe(expected)
  })

  it('treats a complaint about the listed price as a lowball without reading it as a bid', () => {
    expect(reactionForShopperMessage('714 is too much', 1000)).toBe('lowball')
  })

  it('routes a price-less complaint to service recovery, not the floor', () => {
    expect(reactionForShopperMessage('This is way too expensive.', 1000)).toBe('scene_recovery')
  })

  it('maps the shopkeeper reply to cheerful and contextual reactions', () => {
    expect(reactionForShopperReply('Great question! Let me check that for you.')).toBe('flattery')
    expect(reactionForShopperReply("Sorry, I can't go below ₹900.")).toBe('lowball')
    expect(reactionForShopperReply('No problem, come back when you are ready.')).toBe('walk_away')
    expect(reactionForShopperReply('Done deal, I have reserved it for you.')).toBe('deal')
    expect(reactionForShopperReply('Take your time while you decide.')).toBe('hesitation')
    expect(reactionForShopperReply('You are welcome.')).toBe('thanks')
    expect(reactionForShopperReply('Here are two options.')).toBe('scene_recommendation')
  })

  it('maps the sales-scene replies to their scene poses', () => {
    expect(reactionForShopperReply('I can do ₹900 for you.')).toBe('scene_offer')
    expect(reactionForShopperReply('Welcome back — shall we continue?')).toBe('scene_welcome_back')
    expect(reactionForShopperReply('My apologies for the confusion.')).toBe('scene_apology')
    expect(reactionForShopperReply('Sorry for the inconvenience, let me make it right.')).toBe('scene_recovery')
    expect(reactionForShopperReply('Would you like to add the case too?')).toBe('scene_upsell')
    expect(reactionForShopperReply('Tap checkout to complete your order.')).toBe('scene_checkout')
  })

  it('lets the shopkeeper reply add a reaction when the shopper cue is neutral', () => {
    const ctx = {
      customerMessage: 'What is it made of?',
      aiReply: 'Great question! It is cotton.',
      originalPrice: 1000,
    }
    expect(reactionForAnimation('ai_reply', ctx)).toBe('flattery')
    expect(reactionForAnimation('counter_offer', { ...ctx, aiReply: "I can't go lower than ₹920." })).toBe('lowball')
  })

  it('has a distinct sprite cell for every reaction and keeps each avatar on their own sheets', () => {
    const positions = new Set<string>()
    for (const reaction of V2_REACTIONS) {
      const cell = v2ReactionCell(reaction.id)
      positions.add(`${cell.sheet}:${cell.position}`)
      for (const variant of ['morgan', 'riley', 'alex'] as const) {
        expect(v2ReactionSheet(variant, cell.sheet)).toContain(`${variant}-reactions-${cell.sheet}.png`)
      }
    }
    expect(positions.size).toBe(16)
  })

  it('paints the wider sales-scene sheet at its own background size', () => {
    expect(v2ReactionBackgroundSize('scene')).toBe('350% 200%')
    expect(v2ReactionBackgroundSize('a')).toBe('200% 200%')
    expect(v2ReactionBackgroundSize('b')).toBe('200% 200%')
  })

  it('gives every reaction a valid expression, body state and distinct motion hook', () => {
    const ids = V2_REACTIONS.map((reaction) => reaction.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.length).toBeGreaterThanOrEqual(18)
    const motions = new Set<ReactionMotion>()
    for (const id of ids) {
      expect(EXPRESSION_STATES).toContain(REACTION_EXPRESSION[id])
      expect(AVATAR_STATES).toContain(REACTION_STATE[id])
      expect(REACTION_MOTION[id]).toBeTruthy()
      motions.add(REACTION_MOTION[id])
    }
    expect(motions.size).toBeGreaterThanOrEqual(10)
  })

  it('follows the shoppers words across thinking and reply events but not while typing', () => {
    expect(reactionForAnimation('customer_message', { customerMessage: '₹50 is all I can do.', originalPrice: 1000 })).toBe('absurd')
    expect(reactionForAnimation('ai_thinking', { customerMessage: '₹50 is all I can do.', originalPrice: 1000 })).toBe('absurd')
    expect(reactionForAnimation('ai_reply', { customerMessage: '₹50 is all I can do.', originalPrice: 1000 })).toBe('absurd')
    expect(reactionForAnimation('customer_typing', { customerMessage: '₹50 is all I can do.', originalPrice: 1000 })).toBeNull()
  })

  it('lets a verified terminal conversation state override the chat reaction', () => {
    const animation = resolveShopkeeperAnimation('friendly_shopkeeper', 'customer_message', {
      customerMessage: 'Let me think about it.',
      conversationState: 'COMPLETED',
    })
    expect(animation.reaction).toBe('deal')
    const hesitation = resolveShopkeeperAnimation('friendly_shopkeeper', 'customer_message', {
      customerMessage: "I'll take it.",
      conversationState: 'CUSTOMER_HESITATION',
    })
    expect(hesitation.reaction).toBe('hesitation')
  })

  it('leaves the existing expression and body mapping untouched', () => {
    const animation = resolveShopkeeperAnimation('strict_shopkeeper', 'customer_message', {
      customerMessage: "Forget it, I'm leaving.",
      originalPrice: 1000,
    })
    expect(animation.reaction).toBe('walk_away')
    expect(animation.expression).toBe('declining')
    expect(animation.state).toBe('disappointed')
  })

  it('does not invent reactions for opening and error events', () => {
    expect(resolveShopkeeperAnimation('friendly_shopkeeper', 'greeting').reaction).toBeUndefined()
    expect(resolveShopkeeperAnimation('friendly_shopkeeper', 'error').reaction).toBeUndefined()
    expect(resolveShopkeeperAnimation('friendly_shopkeeper', 'deal_accepted').reaction).toBe('deal')
  })

  it('uses the scene poses for welcome-back, checkout and recommendations', () => {
    expect(resolveShopkeeperAnimation('friendly_shopkeeper', 'greeting', { welcomeBack: true }).reaction).toBe('scene_welcome_back')
    expect(resolveShopkeeperAnimation('friendly_shopkeeper', 'checkout_started').reaction).toBe('scene_checkout')
    expect(resolveShopkeeperAnimation('friendly_shopkeeper', 'recommendations_shown').reaction).toBe('scene_recommendation')
  })
})

describe('distinct reply reactions', () => {
  it('always returns a reaction, defaulting a cue-less reply to listening', () => {
    expect(distinctReplyReaction(null, null)).toBe('extras')
    expect(distinctReplyReaction(undefined, 'counter')).toBeTruthy()
  })

  it('never repeats the previous sprite cell for a weak reaction', () => {
    const first = distinctReplyReaction('counter', 'extras')
    expect(first).toBe('counter')
    const second = distinctReplyReaction('counter', first)
    expect(second).not.toBe(first)
    expect(reactionCellKey(second)).not.toBe(reactionCellKey(first))
  })

  it('passes strong event reactions through untouched, even when repeated', () => {
    expect(distinctReplyReaction('deal', 'deal')).toBe('deal')
    expect(distinctReplyReaction('lowball', 'lowball')).toBe('lowball')
    expect(distinctReplyReaction('walk_away', 'walk_away')).toBe('walk_away')
  })

  it('keeps consecutive identical replies on different sprite cells', () => {
    const reply = 'I can meet you at the middle on that price.'
    let previous: BargainReaction | null = null
    const seen: string[] = []
    for (let i = 0; i < 4; i++) {
      const animation = resolveShopkeeperAnimation('friendly_shopkeeper', 'ai_reply', {
        customerMessage: 'What can you do for me?',
        aiReply: reply,
        originalPrice: 1000,
        reaction: previous,
      })
      expect(animation.reaction).toBeTruthy()
      seen.push(reactionCellKey(animation.reaction as BargainReaction))
      previous = animation.reaction ?? null
    }
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i]).not.toBe(seen[i - 1])
    }
  })
})
