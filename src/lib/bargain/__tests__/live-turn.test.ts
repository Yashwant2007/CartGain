import { analyzeSocialSignals } from '../behavior'
import { analyzeIntent } from '../intent'
import { analyzeLiveTurn, shouldForceCompactPrompt, voiceAdjustedLiveTurn } from '../live-turn'
import { resolveVoice } from '@/lib/conversation/voice'

describe('live turn analysis', () => {
  it('reads keyboard mash as random low-information noise, not a bid', () => {
    const turn = analyzeLiveTurn({ message: 'asdfghjkl' })
    expect(turn.mode).toBe('random')
    expect(turn.compact).toBe(true)
    expect(turn.noPrice).toBe(true)
  })

  it('reads jokes and hesitation without opening a price', () => {
    const joke = analyzeLiveTurn({ message: 'haha that is funny' })
    expect(joke.mode).toBe('joke')
    expect(joke.humorAllowed).toBe(true)
    expect(joke.noPrice).toBe(true)

    const signals = analyzeSocialSignals({ currentMessage: "I'm not sure" })
    const hesitation = analyzeLiveTurn({ message: "I'm not sure", signals })
    expect(hesitation.mode).toBe('hesitation')
    expect(hesitation.compact).toBe(true)
    expect(hesitation.noPrice).toBe(true)
  })

  it('lets merchant voice cap emoji and disable humor without changing the mode', () => {
    const playful = analyzeLiveTurn({ message: 'haha nice one' })
    const adjusted = voiceAdjustedLiveTurn(playful, resolveVoice({ persona: 'minimal' }))
    expect(adjusted.mode).toBe(playful.mode)
    expect(adjusted.emojiBudget).toBe(0)
    expect(adjusted.humorAllowed).toBe(false)
  })

  it('keeps a price complaint human when it also carries casual trend context', () => {
    const turn = analyzeLiveTurn({
      message: 'broo this is too much i have to buy gta 6 i am saving money pls understand',
      intent: 'PRICE_ONLY',
    })
    expect(turn.mode).toBe('price')
    expect(turn.noPrice).toBe(false)
    expect(turn.humorAllowed).toBe(true)
    expect(turn.prompt).toContain('casual context')
    expect(turn.prompt).toContain('never echo them as offers')
  })

  it('reads trend chatter without treating a title number as a bid', () => {
    const turn = analyzeLiveTurn({ message: 'anyone else hyped for gta 6?' })
    expect(turn.mode).toBe('trend_talk')
    expect(turn.compact).toBe(true)
    expect(turn.noPrice).toBe(true)
    expect(turn.prompt).toContain('Never claim what is trending')
  })

  it('routes catalog questions to a non-compact discovery mode', () => {
    for (const message of [
      'or ese products dikhao',
      'mujhe ek watch bhi chahiye vo h kya tumhare pas',
      'do you have watch in your store?',
    ]) {
      const turn = analyzeLiveTurn({ message })
      expect(turn.mode).toBe('discovery')
      expect(turn.compact).toBe(false)
      expect(turn.noPrice).toBe(true)
      expect(turn.prompt).toContain('Never ask for a phone number')
    }
  })

  it('keeps attribute questions out of discovery mode', () => {
    const turn = analyzeLiveTurn({ message: 'do you have this in stock?', intent: 'PRODUCT_QUESTION' })
    expect(turn.mode).toBe('question')
  })

  it('reads a general product question as a question, not a price turn', () => {
    const message = 'tell me about this product'
    const turn = analyzeLiveTurn({ message, intent: analyzeIntent(message).intent })
    expect(turn.mode).toBe('question')
    expect(turn.noPrice).toBe(false)
    expect(turn.prompt).toContain('verified product facts')
  })

  it('keeps an explicit bid ahead of a product question in the same message', () => {
    const turn = analyzeLiveTurn({
      message: 'tell me about this product, can you do 700?',
      intent: 'PRODUCT_QUESTION',
      customerOffer: 700,
    })
    expect(turn.mode).toBe('price')
    expect(turn.noPrice).toBe(false)
  })

  it('reads role-play framing as playful, never as hesitation', () => {
    const signals = analyzeSocialSignals({ currentMessage: 'i think i am batman' })
    const turn = analyzeLiveTurn({ message: 'i think i am batman', signals })
    expect(turn.mode).toBe('playful')
    expect(turn.humorAllowed).toBe(true)
    expect(turn.mode).not.toBe('hesitation')
  })

  it('keeps a real question about a fictional product a product question', () => {
    const turn = analyzeLiveTurn({ message: 'is the batman hoodie in stock?', intent: 'PRODUCT_QUESTION' })
    expect(turn.mode).toBe('question')
  })

  it('maps the deterministic conversational intents to their own modes', () => {
    expect(analyzeLiveTurn({ message: 'hello there', intent: 'GREETING' }).mode).toBe('greeting')
    expect(analyzeLiveTurn({ message: 'haha that is funny', intent: 'JOKE_HUMOUR' }).mode).toBe('playful')
    expect(analyzeLiveTurn({ message: 'how are you', intent: 'CASUAL_CONVERSATION' }).mode).toBe('small_talk')
    expect(analyzeLiveTurn({ message: 'wh is the president', intent: 'UNRELATED_QUESTION' }).mode).toBe('off_topic')
    expect(analyzeLiveTurn({ message: 'thanks a lot', intent: 'ACKNOWLEDGEMENT' }).mode).toBe('flattery')
    expect(analyzeLiveTurn({ message: 'delivery was a mess', intent: 'COMPLAINT' }).mode).toBe('frustrated')
    expect(analyzeLiveTurn({ message: 'i had a rough day', intent: 'EMOTIONAL_MESSAGE' }).mode).toBe('ordinary')
  })

  it('keeps a real price signal ahead of the conversational classifier', () => {
    const turn = analyzeLiveTurn({ message: 'hi, can you do 700?', intent: 'PRICE_ONLY', customerOffer: 700 })
    expect(turn.mode).toBe('price')
    expect(turn.noPrice).toBe(false)
  })

  it('only forces the compact prompt for degenerate turns', () => {
    for (const mode of ['nonsense', 'random', 'emoji_only', 'probe', 'insult'] as const) {
      expect(shouldForceCompactPrompt(mode)).toBe(true)
    }
    for (const mode of ['ordinary', 'greeting', 'small_talk', 'hesitation', 'playful', 'joke', 'flattery', 'off_topic', 'trend_talk', 'price', 'question', 'discovery'] as const) {
      expect(shouldForceCompactPrompt(mode)).toBe(false)
    }
    expect(shouldForceCompactPrompt(null)).toBe(false)
  })
})
