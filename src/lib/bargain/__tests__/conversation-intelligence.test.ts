import { analyzeIntent, shopperIntentToPromptBlock } from '../intent'
import { extractPrice, classifyNonOfferNumber, normalizeCustomerText } from '../text'

describe('Conversation intelligence — intent detection', () => {
  it('classifies a normal greeting', () => {
    const a = analyzeIntent('hi')
    expect(a.intent).toBe('GREETING')
    expect(shopperIntentToPromptBlock(a)).toMatch(/greet/i)
  })

  it('classifies Hinglish greeting', () => {
    expect(analyzeIntent('namaste').intent).toBe('GREETING')
    expect(analyzeIntent('namaskar').intent).toBe('GREETING')
  })

  it('classifies an introduction', () => {
    const a = analyzeIntent('my name is Priya')
    expect(a.intent).toBe('INTRODUCTION')
  })

  it('classifies a goodbye', () => {
    // "bye" matches the existing walkout regex; softer farewells are GOODBYE
    expect(analyzeIntent('bye').intent).toBe('WALKOUT')
    expect(analyzeIntent('see you later').intent).toBe('GOODBYE')
    expect(analyzeIntent('take care').intent).toBe('GOODBYE')
  })

  it('classifies acknowledgement / thanks', () => {
    const a = analyzeIntent('thanks')
    expect(a.intent).toBe('ACKNOWLEDGEMENT')
    expect(analyzeIntent('thank you').intent).toBe('ACKNOWLEDGEMENT')
  })

  it('classifies a joke / Batman message', () => {
    const a = analyzeIntent("I think I am Batman")
    expect(a.intent).toBe('JOKE_HUMOUR')
    expect(a.objection).toBeNull()
    expect(a.offersPriceSignal).toBe(false)
  })

  it('classifies haha/lol as joke humour', () => {
    expect(analyzeIntent('haha').intent).toBe('JOKE_HUMOUR')
    expect(analyzeIntent('lol that was funny').intent).toBe('JOKE_HUMOUR')
  })

  it('classifies an emotional message', () => {
    const a = analyzeIntent('i am feeling really sad today')
    expect(a.intent).toBe('EMOTIONAL_MESSAGE')
    expect(analyzeIntent('i feel anxious about this').intent).toBe('EMOTIONAL_MESSAGE')
  })

  it('classifies a personal story', () => {
    const a = analyzeIntent('my mum is not well and i am on a tight budget')
    expect(a.intent).toBe('PERSONAL_STORY')
  })

  it('classifies casual conversation', () => {
    const a = analyzeIntent('how are you')
    expect(a.intent).toBe('CASUAL_CONVERSATION')
    expect(analyzeIntent("what's up").intent).toBe('CASUAL_CONVERSATION')
  })

  it('classifies an unrelated question', () => {
    const a = analyzeIntent('what is the weather like today')
    expect(a.intent).toBe('UNRELATED_QUESTION')
    expect(analyzeIntent('who won the cricket match').intent).toBe('UNRELATED_QUESTION')
  })

  it('classifies a service complaint', () => {
    const a = analyzeIntent('this is terrible service')
    expect(a.intent).toBe('COMPLAINT')
    expect(analyzeIntent('worst experience ever').intent).toBe('COMPLAINT')
  })

  it('does not classify a price complaint as a service complaint', () => {
    const a = analyzeIntent('714 is too much for this')
    expect(a.intent).toBe('PRICE_ONLY')
    expect(a.priceComplaint).toBe(true)
  })

  it('classifies "can you do something less" as price request', () => {
    const a = analyzeIntent('can you do something less')
    expect(a.intent).toBe('PRICE_ONLY')
  })

  it('still records offersPriceSignal for real bids', () => {
    const a = analyzeIntent("i'll pay 450")
    expect(a.offersPriceSignal).toBe(true)
  })

  it('classifies purchase readiness', () => {
    expect(analyzeIntent("ok i'll take it").intent).toBe('PURCHASE_READY')
    expect(analyzeIntent('let us lock the deal').intent).toBe('PURCHASE_READY')
  })
})

describe('Conversation intelligence — no forced price steering', () => {
  it('does not treat a greeting as a price signal', () => {
    const a = analyzeIntent('hello')
    expect(a.offersPriceSignal).toBe(false)
    expect(a.priceComplaint).toBe(false)
  })

  it('does not treat a joke as a price signal', () => {
    const a = analyzeIntent("I think I am Batman")
    expect(a.offersPriceSignal).toBe(false)
    expect(a.priceComplaint).toBe(false)
  })

  it('does not treat an emotional message as a price signal', () => {
    const a = analyzeIntent('i am having a tough day')
    expect(a.offersPriceSignal).toBe(false)
    expect(a.priceComplaint).toBe(false)
  })

  it('does not treat a personal story as a price signal', () => {
    const a = analyzeIntent('my son has his birthday next week')
    expect(a.offersPriceSignal).toBe(false)
    expect(a.priceComplaint).toBe(false)
  })
})

describe('Conversation intelligence — non-offer numbers are not bids', () => {
  it('does not read game/model/version numbers as offers', () => {
    expect(extractPrice('i have to buy gta 6')).toBeNull()
    expect(extractPrice('iphone 16')).toBeNull()
    expect(extractPrice('windows 11')).toBeNull()
    expect(extractPrice('2024 model')).toBeNull()
    expect(extractPrice('flat 12 street 5')).toBeNull()
  })

  it('does not read ages or quantities as offers', () => {
    expect(extractPrice('i am 25')).toBeNull()
    expect(extractPrice('i need 2 items')).toBeNull()
    expect(extractPrice('my order #1234')).toBeNull()
  })

  it('classifies casual number context correctly', () => {
    expect(classifyNonOfferNumber('broo this is too much i have to buy gta 6')).toBe('casual')
    expect(classifyNonOfferNumber('my order #1234')).toBe('identifier')
    expect(classifyNonOfferNumber('i need 2 items')).toBe('quantity')
    expect(classifyNonOfferNumber('call me at 5')).toBe('contact')
  })

  it('still reads a real bid with currency as an offer', () => {
    expect(extractPrice('₹450')).toBe(450)
    expect(extractPrice("i'll pay 450 rupees")).toBe(450)
  })

  it('treats a quoted price reference as not-a-bid, so it is not parsed as an offer', () => {
    expect(extractPrice('Which exact size/variant are you quoting ₹3499 for?')).toBeNull()
    expect(classifyNonOfferNumber('Which exact size/variant are you quoting ₹3499 for?')).toBe('reference')
  })
})

describe('Conversation intelligence — prompt block guidance', () => {
  it('gives greeting-specific prompt guidance', () => {
    const block = shopperIntentToPromptBlock(analyzeIntent('hello'))
    expect(block).toMatch(/greet/i)
  })

  it('gives joke-specific prompt guidance', () => {
    const block = shopperIntentToPromptBlock(analyzeIntent("I think I am Batman"))
    expect(block).toMatch(/joke|humour|playful/i)
  })

  it('gives emotional-message prompt guidance', () => {
    const block = shopperIntentToPromptBlock(analyzeIntent('i am feeling sad'))
    expect(block).toMatch(/emotion|feel|validate/i)
  })

  it('gives personal-story prompt guidance', () => {
    const block = shopperIntentToPromptBlock(analyzeIntent('my mum is unwell'))
    expect(block).toMatch(/personal|story|them/i)
  })
})
