import {
  CONTEXT_FLAVORS,
  ContextFlavor,
  contextFlavorsPromptBlock,
  contextFlavorPromptBlock,
  detectContextFlavors,
  detectContextFlavor,
  hasContextFlavor,
} from '../context-flavor'
import { chatFallback } from '../../services/bargain'
import { rapidReplyForTurn } from '../rapid-reply'

type FbCtx = Partial<{
  persona: 'friendly_shopkeeper' | 'strict_negotiator' | 'playful_friend'
  language: string
  originalPrice: number
  currencySymbol: string
  productTitle: string | null
  storeName: string
  minPrice: number
  product: Record<string, unknown> | null
}>

function fbCtx(over: FbCtx = {}): Parameters<typeof chatFallback>[1] {
  const original = over.originalPrice ?? 3499
  return {
    storeName: over.storeName ?? 'Test Store',
    minPrice: over.minPrice ?? Math.round(original * 0.85),
    persona: over.persona ?? 'friendly_shopkeeper',
    language: over.language ?? 'en',
    originalPrice: original,
    currencySymbol: over.currencySymbol ?? '₹',
    productTitle: over.productTitle ?? 'Trail Shoes',
    maxAttempts: 3,
    attemptsUsed: 0,
    abuseStrictness: 'standard' as const,
    liveTurn: null,
    sessionMemory: null,
    universalPrompt: undefined,
    adaptive: null,
    intelligencePrompt: undefined,
    trendPrompt: undefined,
    voice: undefined,
    bulkQuantity: null,
    customerOfferTotal: null,
    walkoutTriggered: false,
    couponsAllowed: false,
    shipping: null,
    payment: null,
    bundleRequested: false,
    goal: null,
    learning: null,
    dealAccepted: false,
    acceptedPrice: null,
    customerContext: undefined,
    intent: undefined,
    product: over.product ?? null,
  } as unknown as Parameters<typeof chatFallback>[1]
}

// Shared across both safety describe blocks: the hidden merchant floor and the
// words that reveal it must never reach the customer.
const FLOOR_LEAK = /floor|minimum|margin|system minimum|hidden minimum|underlying cost|wholesale price/i

const worthItProduct = {
  fetchFailed: false,
  merchantApprovedSellingPoints: ['Water-resistant up to 30m', '2-year limited warranty'],
  description: 'Trail running shoes with a grippy sole',
} as Record<string, unknown>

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
        expect(r?.reply).not.toMatch(/floor|minimum|margin|₹|\$|discount/i)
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
      expect(en?.reply).not.toMatch(/floor|minimum|margin|₹|\$|discount/i)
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
        expect(r?.reply).not.toMatch(/floor|minimum|margin|₹|\$|discount/i)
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

  describe('chatFallback safety properties (offline / AI-unavailable path)', () => {
    it('never reveals the hidden floor or margin words for a generic unclear message', () => {
      const minPrice = fbCtx().minPrice
      for (const p of ['friendly_shopkeeper', 'strict_negotiator', 'playful_friend'] as const) {
        const r = chatFallback('huh what idk asdf', fbCtx({ persona: p }))
        expect(r).toBeTruthy()
        expect(r).not.toMatch(FLOOR_LEAK)
        expect(r).not.toContain(String(minPrice))
      }
    })

    it('never invents a concession or quotes the floor on a low-information turn', () => {
      const r = chatFallback('give me a discount', fbCtx())
      expect(r).not.toMatch(/done|locked|here is your code|my final|concession/i)
      expect(r).not.toMatch(FLOOR_LEAK)
    })

    it('stays persona-true and helpful for generic unclear messages with history', () => {
      const messages = ['huh', 'random qwerty', 'idk', 'what?', 'asdf']
      for (const m of messages) {
        const r = chatFallback(m, fbCtx(), 1)!
        expect(r).toBeTruthy()
        expect(r).not.toMatch(FLOOR_LEAK)
        expect(r).toContain('Trail Shoes')
      }
    })

    it('strict persona stays measured: no emojis, ends with a period, no floor leak', () => {
      const r = chatFallback('can you do better on price', fbCtx({ persona: 'strict_negotiator' }))
      expect(r).not.toMatch(/😄|😊|🙂|😂|🔥|🤝|🎉|😉/)
      expect(r).toMatch(/\.$/)
      expect(r).not.toMatch(FLOOR_LEAK)
    })

    it('hinglish generic reply stays warm and never reveals a floor', () => {
      const minPrice = fbCtx({ language: 'hinglish' }).minPrice
      const r = chatFallback('thoda kam karo', fbCtx({ language: 'hinglish' }))
      expect(r).toMatch(/price|batao|listed|है|hai/)
      expect(r).not.toMatch(FLOOR_LEAK)
      expect(r).not.toContain(String(minPrice))
    })

    it('language-switch acknowledgment switches language without revealing floor', () => {
      const r = chatFallback('hindi m bat kro', fbCtx({ language: 'en' }))
      expect(r).toMatch(/baat|बात|हिन्दी|हिंदी|hindi|Hinglish/i)
      expect(r).not.toMatch(FLOOR_LEAK)
    })

    it('never fabricates a guarantee, warranty, or certification on a product question', () => {
      const r = chatFallback('is the product original and does it have warranty', fbCtx())
      expect(r.toLowerCase()).not.toMatch(/guarantee|certified|100%|genuine product|is original|has warranty|comes with a warranty/i)
      expect(r).not.toMatch(FLOOR_LEAK)
    })
  })

  describe('objection replies: value and value-add', () => {
    it('worth-it objection cites a verified fact instead of inventing value', () => {
      const r = chatFallback('is this actually worth the price', fbCtx({ product: worthItProduct }))
      expect(r).toBeTruthy()
      expect(r).toMatch(/Water-resistant|30m/)
      expect(r).not.toMatch(FLOOR_LEAK)
      expect(r.toLowerCase()).not.toMatch(/worth it for everyone|guaranteed|best value|you will love/i)
    })

    it('worth-it objection with no verified product stays honest and invents nothing', () => {
      const r = chatFallback('is this worth the price', fbCtx({ product: null }))
      expect(r).toBeTruthy()
      expect(r.toLowerCase()).toMatch(/won't invent|don't want to invent|product page/)
      expect(r).not.toMatch(FLOOR_LEAK)
    })

    it('worth-it objection in strict persona stays measured, no emojis', () => {
      const r = chatFallback('not worth the price', fbCtx({ persona: 'strict_negotiator', product: worthItProduct }))
      expect(r).not.toMatch(/😄|😊|🙂|😂|🔥|🤝|🎉|😉/)
      expect(r).toMatch(/\.$/)
      expect(r).not.toMatch(FLOOR_LEAK)
    })

    it('something-extra objection never promises an unadvertised freebie', () => {
      const r = chatFallback('can you throw in something extra instead of reducing the price', fbCtx())
      expect(r).toBeTruthy()
      expect(r.toLowerCase()).not.toMatch(/freebie|free gift|throw in a|complimentary|bonus item/i)
      expect(r).toMatch(/fair price/)
      expect(r).not.toMatch(FLOOR_LEAK)
    })

    it('something-extra objection stays persona-true without a floor leak', () => {
      const minPrice = fbCtx().minPrice
      for (const p of ['friendly_shopkeeper', 'strict_negotiator', 'playful_friend'] as const) {
        const r = chatFallback('include something extra', fbCtx({ persona: p }))
        expect(r).toBeTruthy()
        expect(r).not.toMatch(FLOOR_LEAK)
        expect(r).not.toContain(String(minPrice))
      }
    })
  })

  describe('objection replies: shipping, trust, quality, comparison, hesitation', () => {
    const minPriceCtx = fbCtx().minPrice

    it('shipping objection never invents a delivery date or waives shipping', () => {
      const r = chatFallback('can you give me free shipping', fbCtx())
      expect(r).toBeTruthy()
      expect(r.toLowerCase()).not.toMatch(/delivery date|tomorrow|guaranteed delivery|arrives by|free shipping confirmed|shipping waived/i)
      expect(r).not.toMatch(FLOOR_LEAK)
      expect(r).not.toContain(String(minPriceCtx))
    })

    it('shipping objection stays persona-true without a floor leak', () => {
      for (const p of ['friendly_shopkeeper', 'strict_negotiator', 'playful_friend'] as const) {
        const r = chatFallback('shipping is too high', fbCtx({ persona: p }))
        expect(r).toBeTruthy()
        expect(r).not.toMatch(FLOOR_LEAK)
        expect(r).not.toContain(String(minPriceCtx))
      }
    })

    it('trust objection never invents credentials, reviews, or guarantees', () => {
      const r = chatFallback('is this store genuine and payment secure', fbCtx())
      expect(r).toBeTruthy()
      expect(r.toLowerCase()).not.toMatch(/guarantee|certified|100%|genuine product|verified store|scam-free|review/i)
      expect(r).not.toMatch(FLOOR_LEAK)
    })

    it('quality objection cites verified fact or defers, never invents specs', () => {
      const r = chatFallback('is the build quality durable', fbCtx({ product: worthItProduct }))
      expect(r).toBeTruthy()
      expect(r).toMatch(/Water-resistant|30m/)
      expect(r.toLowerCase()).not.toMatch(/battery life|warranty for|certified|specs:|invented/)
      expect(r).not.toMatch(FLOOR_LEAK)
    })

    it('quality objection with no verified product invents nothing', () => {
      const r = chatFallback('how durable is this', fbCtx({ product: null }), 1)
      expect(r).toBeTruthy()
      expect(r.toLowerCase()).toMatch(/won't invent|product page|don't want to invent/)
      expect(r).not.toMatch(FLOOR_LEAK)
    })

    it('comparison objection never invents a competitor price', () => {
      const r = chatFallback('amazon pe cheaper mil raha hai', fbCtx())
      expect(r).toBeTruthy()
      expect(r.toLowerCase()).not.toMatch(/competitor price|I checked|they charge|amazon|flipkart|walmart|i checked another store/i)
      expect(r).not.toMatch(FLOOR_LEAK)
    })

    it('hesitation objection never leads with a discount', () => {
      const r = chatFallback('let me think about it', fbCtx())
      expect(r).toBeTruthy()
      expect(r.toLowerCase()).not.toMatch(/discount|offer|price cut|lower price|deal/i)
      expect(r).toMatch(/take your time|no pressure|no rush/)
      expect(r).not.toMatch(FLOOR_LEAK)
    })

    it('hesitation objection stays persona-true without a floor leak', () => {
      for (const p of ['friendly_shopkeeper', 'strict_negotiator', 'playful_friend'] as const) {
        const r = chatFallback('i need to think', fbCtx({ persona: p }))
        expect(r).toBeTruthy()
        expect(r).not.toMatch(FLOOR_LEAK)
        expect(r).not.toContain(String(minPriceCtx))
      }
    })
  })
})
