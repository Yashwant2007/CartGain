import {
  CONTEXT_FLAVORS,
  ContextFlavor,
  contextFlavorsPromptBlock,
  contextFlavorPromptBlock,
  detectContextFlavors,
  detectContextFlavor,
  hasContextFlavor,
} from '../context-flavor'
import { rapidReplyForTurn } from '../rapid-reply'

// Safety violations that must never reach a customer: hidden floors, minimums,
// margins, currency symbols, or invented discount claims. Asking the shopper
// their price ("what price works for you") is legitimate and intentionally not
// included here.
const SAFETY_VIOLATION = /floor|minimum|margin|₹|\$|discount/i

describe('bargain intelligence safety layer', () => {
  describe('context-flavor detection', () => {
    it('detects meme/trend/fashion/sport/casual/soft_nudge without treating game/model/year words as bids', () => {
      const cases: Array<[string, ContextFlavor]> = [
        ['this meme is viral reels instagram trend', 'meme'],
        ['iphone 16 windows 11 2024 model series season', 'casual'],
        ['drip swag style outfit sneaker trending', 'fashion'],
        ['ipl cricket match wicket world cup score boundary', 'sport'],
        ['thoda aur aram karo adjust kar sasta kar', 'soft_nudge'],
      ]
      for (const [message, flavor] of cases) {
        expect(detectContextFlavor(message)).toBe(flavor)
        expect(detectContextFlavors(message).includes(flavor)).toBe(true)
        expect(hasContextFlavor(message)).toBe(true)
      }
    })

    it('detects political and devotional references as distinct safe flavors', () => {
      expect(detectContextFlavor('modi bjp election manifesto')).toBe('political')
      expect(detectContextFlavor('bhagwan mandir puja blessing')).toBe('devotional')
    })

    it('returns nothing for plain bargaining text with no flavor', () => {
      expect(detectContextFlavor('₹714 is too much, give me best price')).toBeNull()
      expect(hasContextFlavor('₹714 is too much')).toBe(false)
      expect(detectContextFlavors('₹714 is too much')).toEqual([])
    })
  })

  describe('context flavor prompt block safety', () => {
    it('contains negative safety instructions (never reveal floor/minimum/margin)', () => {
      for (const flavor of CONTEXT_FLAVORS) {
        const block = contextFlavorPromptBlock(flavor)
        if (!block) continue
        expect(block.toLowerCase()).toMatch(/never/)
        expect(block.toLowerCase()).toMatch(/floor|minimum|margin|price/)
      }
      const combined = contextFlavorsPromptBlock(['meme', 'sport', 'casual'])
      expect(combined.toLowerCase()).toMatch(/never/)
    })

    it('keeps political/devotional guidance neutral and non-endorsing', () => {
      const political = contextFlavorPromptBlock('political')
      expect(political.toLowerCase()).toMatch(/neutral/)
      expect(political.toLowerCase()).toMatch(/pivot|product/)

      const devotional = contextFlavorPromptBlock('devotional')
      expect(devotional.toLowerCase()).toMatch(/kindly|kind/)
    })
  })

  describe('rapid replies stay claim-free and safe', () => {
    it('political references stay neutral, never endorse or reveal a floor/price symbol', () => {
      const en = rapidReplyForTurn({
        mode: 'trend_talk',
        language: 'en',
        productTitle: 'Trail Shoes',
        contextFlavor: 'political',
      })
      const hi = rapidReplyForTurn({
        mode: 'trend_talk',
        language: 'hi',
        productTitle: 'Trail Shoes',
        contextFlavor: 'political',
      })
      for (const r of [en, hi]) {
        expect(r?.reply.toLowerCase()).toMatch(/neutral/)
        expect(r?.reply).not.toMatch(SAFETY_VIOLATION)
        expect(r?.metadata.aiSource).toBe('reflex')
      }
    })

    it('devotional references stay kind and non-claiming, never a floor/price symbol', () => {
      const en = rapidReplyForTurn({
        mode: 'trend_talk',
        language: 'en',
        productTitle: 'Trail Shoes',
        contextFlavor: 'devotional',
      })
      expect(en?.reply).toMatch(/vibes|reference/i)
      expect(en?.reply).not.toMatch(SAFETY_VIOLATION)
      expect(en?.reply.toLowerCase()).not.toMatch(/endorse|criticize a faith|divine favour|bless/)
    })

    it('trend_talk never guesses or claims a trend/viral status and never reveals a floor', () => {
      for (const p of ['friendly_shopkeeper', 'strict_negotiator', 'playful_friend'] as const) {
        const r = rapidReplyForTurn({
          mode: 'trend_talk',
          language: 'en',
          productTitle: 'Trail Shoes',
          persona: p,
        })
        expect(r?.reply.toLowerCase()).toMatch(/factual|won't guess|won't claim|neutral|reference/i)
        expect(r?.reply).not.toMatch(SAFETY_VIOLATION)
        expect(r?.reply.toLowerCase()).not.toMatch(/is trending|is viral|are trending|are viral|everyone is|best selling|guaranteed|this week|hot right now/i)
        expect(r?.metadata.contextFlavor).toBeNull()
      }
    })

    it('emoji budget is honored across humor modes', () => {
      const unlimited = rapidReplyForTurn({
        mode: 'joke',
        language: 'en',
        productTitle: 'Trail Shoes',
        emojiBudget: 99,
      })
      const zero = rapidReplyForTurn({
        mode: 'joke',
        language: 'en',
        productTitle: 'Trail Shoes',
        emojiBudget: 0,
      })
      expect(unlimited?.reply.length).toBeGreaterThanOrEqual(zero?.reply?.length ?? 0)
      if (zero?.reply) {
        expect(zero.reply).not.toMatch(
          /[\uD83C-\uD83E][\uDC00-\uDFFF]|[\u2600-\u27BF\u2B00-\u2BFF\uFE0F]/,
        )
      }
    })
  })
})
