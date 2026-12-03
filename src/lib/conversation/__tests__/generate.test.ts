jest.mock('@/lib/ai-client', () => ({
  getAiClient: jest.fn(),
  getFallbackAiClient: jest.fn(),
  handleAiFailure: jest.fn(),
  modelForTier: jest.fn((tier: 'primary' | 'fallback') =>
    tier === 'fallback' ? 'openai/gpt-oss-120b' : 'anthropic/claude-haiku-5.5',
  ),
}))

import { getAiClient, getFallbackAiClient } from '@/lib/ai-client'
import { ConversationFacts } from '../facts'
import { DEFAULT_VOICE } from '../voice'
import { buildFallbackMessage, generateRecoveryMessage } from '../generate'
import { composeRecoveryMessage, stageForStep } from '../recovery'

const mockedGetAiClient = getAiClient as jest.Mock
const mockedGetFallbackAiClient = getFallbackAiClient as jest.Mock

function aiReturning(...contents: string[]) {
  const create = jest.fn()
  for (const content of contents) {
    create.mockResolvedValueOnce({ choices: [{ message: { content } }] })
  }
  mockedGetAiClient.mockReturnValue({ client: { chat: { completions: { create } } }, tier: 'primary' })
  return create
}

const facts: ConversationFacts = {
  storeName: 'Acme',
  currencySymbol: '₹',
  items: [{ name: 'Vitamin C Serum', price: 1200, quantity: 1 }],
  total: 1200,
  cartUrl: 'https://cart-gain.com/r/cart_1?c=email',
  customerName: 'Asha',
  channel: 'email',
}

const baseArgs = {
  facts,
  voice: DEFAULT_VOICE,
  stage: 'reminder_1' as const,
  storeId: 'store_1',
  variantSeed: 'store_1:email:0',
  fallback: (f: ConversationFacts) => buildFallbackMessage(f, { subjectPrefix: 'Still thinking it over?' }),
}

describe('stageForStep', () => {
  it('maps steps to the three reminder stages', () => {
    expect(stageForStep(0)).toBe('reminder_1')
    expect(stageForStep(1)).toBe('reminder_2')
    expect(stageForStep(2)).toBe('reminder_3')
    expect(stageForStep(9)).toBe('reminder_3')
  })

  it('only calls the real last round final when a campaign has more rounds', () => {
    expect(stageForStep(1, 5)).toBe('reminder_2')
    expect(stageForStep(3, 5)).toBe('reminder_2')
    expect(stageForStep(4, 5)).toBe('reminder_3')
    expect(stageForStep(4, 3)).toBe('reminder_3')
  })
})

describe('generateRecoveryMessage', () => {
  afterEach(() => {
    mockedGetAiClient.mockReset()
    mockedGetFallbackAiClient.mockReset()
    mockedGetFallbackAiClient.mockReturnValue(null)
  })

  it('uses a safe, fact-only template when no AI client is available', async () => {
    mockedGetAiClient.mockReturnValue(null)
    const result = await generateRecoveryMessage(baseArgs)
    expect(result.source).toBe('fallback')
    expect(result.body).toContain('Vitamin C Serum')
    expect(result.body).toContain('₹1200.00')
    expect(result.body).not.toMatch(/best ?sell|selling out|last chance|expires today/i)
    expect(result.subject).toBeTruthy()
  })

  it('returns validated model copy when the model obeys the rules', async () => {
    aiReturning(JSON.stringify({
      subject: 'Your serum is saved',
      headline: 'Asha, your serum is still saved',
      body: 'Hi Asha, your Vitamin C Serum is still saved. Whenever you are ready.',
      cta: 'Finish checkout',
    }))
    const result = await generateRecoveryMessage(baseArgs)
    expect(result.source).toBe('ai')
    expect(result.subject).toBe('Your serum is saved')
    expect(result.headline).toBe('Asha, your serum is still saved')
    expect(result.cta).toBe('Finish checkout')
    expect(result.body).toContain('Vitamin C Serum')
  })

  it('removes repeated lines from model email copy', async () => {
    aiReturning(JSON.stringify({
      subject: 'Your serum is saved',
      headline: 'Asha, your serum is still saved',
      body: 'Hi Asha, your Vitamin C Serum is still saved.\nYour Vitamin C Serum is still saved.\nCome back when ready.',
      cta: 'Finish checkout',
    }))
    const result = await generateRecoveryMessage(baseArgs)
    expect(result.source).toBe('ai')
    expect(result.body).toBe('Hi Asha, your Vitamin C Serum is still saved.\n\nCome back when ready.')
    expect(result.body.match(/still saved/g)).toHaveLength(1)
  })

  it('removes repeated lines from model WhatsApp copy', async () => {
    aiReturning('Hi Asha, your Vitamin C Serum is still saved.\nYour Vitamin C Serum is still saved.\nCome back when ready.')
    const result = await generateRecoveryMessage({ ...baseArgs, facts: { ...facts, channel: 'whatsapp' } })
    expect(result.source).toBe('ai')
    expect(result.body).toBe('Hi Asha, your Vitamin C Serum is still saved.\n\nCome back when ready.')
    expect(result.body.match(/still saved/g)).toHaveLength(1)
  })

  it('drops an invalid headline or CTA instead of rejecting good body copy', async () => {
    aiReturning(JSON.stringify({
      subject: 'Your serum is saved',
      headline: 'Last chance — selling out fast!',
      body: 'Hi Asha, your Vitamin C Serum is still saved. Whenever you are ready.',
      cta: 'Best price guaranteed',
    }))
    const result = await generateRecoveryMessage(baseArgs)
    expect(result.source).toBe('ai')
    expect(result.body).toContain('Vitamin C Serum')
    expect(result.headline).toBeUndefined()
    expect(result.cta).toBeUndefined()
  })

  it('retries once and accepts the corrected copy', async () => {
    aiReturning(
      JSON.stringify({ subject: 'Last chance!', body: 'Our bestseller is selling out fast!' }),
      JSON.stringify({ subject: 'Your cart', body: 'Hi Asha, your Vitamin C Serum is still saved.' })
    )
    const result = await generateRecoveryMessage(baseArgs)
    expect(result.source).toBe('ai_retry')
    expect(result.body).not.toMatch(/selling out/i)
  })

  it('falls back when the model keeps fabricating claims', async () => {
    aiReturning(
      JSON.stringify({ subject: 'Last chance', body: 'Our bestseller is selling out fast!' }),
      JSON.stringify({ subject: 'Hurry', body: 'Everyone is obsessed — this expires today!' })
    )
    const result = await generateRecoveryMessage(baseArgs)
    expect(result.source).toBe('fallback')
    expect(result.body).not.toMatch(/bestseller|selling out|expires today/i)
    expect(result.issues.some((i) => i.severity === 'block')).toBe(true)
  })

  it('rejects a subject with more emoji than the voice allows', async () => {
    aiReturning(
      JSON.stringify({ subject: 'Saved ✨ 🛍️ 🚚 💫', body: 'Hi Asha, your serum is saved.' }),
      JSON.stringify({ subject: 'Saved ✨ 🛍️ 🚚 💫', body: 'Hi Asha, your serum is saved.' })
    )
    const result = await generateRecoveryMessage({ ...baseArgs, voice: { ...DEFAULT_VOICE, emojiIntensity: 'subtle' } })
    // The model's subject is rejected on both attempts, so the safe fallback
    // subject is used instead.
    expect(result.source).toBe('fallback')
    expect(result.subject).not.toContain('✨')
  })

  it('keeps the fallback merchant-first with a clear conversion CTA', () => {
    const fallback = buildFallbackMessage(facts, { stage: 'reminder_1', seed: 'seed-a' })
    expect(fallback.body).toContain('Hi Asha!')
    expect(fallback.body).toContain('At Acme,')
    expect(fallback.subject).toContain('Acme')
    expect(fallback.subject).not.toContain('Asha')
    expect(fallback.headline).toContain('Acme')
    expect(fallback.cta).toBe('Complete Your Order')
    expect(fallback.body).not.toMatch(/last chance|selling out|expires today/i)
  })

  it('keeps WhatsApp fallback copy urgency-free and within one emoji', () => {
    const fallback = buildFallbackMessage({ ...facts, channel: 'whatsapp' }, { stage: 'reminder_3', seed: 'seed-a' })
    const emojiCount = (fallback.body.match(/[\u2600-\u27BF\uFE0F]|[\uD83C-\uD83E][\uDC00-\uDFFF]/g) || []).length
    expect(emojiCount).toBeLessThanOrEqual(1)
    expect(fallback.body).not.toMatch(/final reminder|last chance/i)
  })

  it('uses a concrete item detail and varies fallback copy by stage and seed', () => {
    const detailed: ConversationFacts = {
      ...facts,
      items: [{ name: 'Vitamin C Serum', price: 1200, quantity: 1, description: 'A bright daily serum with vitamin C.' }],
    }
    const first = buildFallbackMessage(detailed, { stage: 'reminder_1', seed: 'seed-a' })
    const second = buildFallbackMessage(detailed, { stage: 'reminder_2', seed: 'seed-a' })
    expect(first.body).toContain('bright daily serum')
    expect(first.body).not.toBe(second.body)
    expect(first.subject).not.toBe(second.subject)
    expect(first.headline).toContain('Vitamin C Serum')
    expect(first.cta).toBeTruthy()
  })

  it('does not repeat the previous fallback message or invent a customer name', () => {
    const unnamed: ConversationFacts = { ...facts, customerName: undefined }
    const first = buildFallbackMessage(unnamed, { stage: 'reminder_1', seed: 'seed-a' })
    const next = buildFallbackMessage(unnamed, {
      stage: 'reminder_1',
      seed: 'seed-a',
      previousMessage: first.body,
    })
    expect(first.body).toContain('Hi there!')
    expect(first.body).not.toMatch(/valued customer/i)
    expect(next.body).not.toBe(first.body)
  })

  it('mentions an authorised discount in the fallback and keeps it valid', async () => {
    mockedGetAiClient.mockReturnValue(null)
    const result = await generateRecoveryMessage({
      ...baseArgs,
      facts: { ...facts, discount: { code: 'SAVE10', value: 10, type: 'percentage' } },
    })
    expect(result.body).toContain('SAVE10')
    expect(result.issues.filter((i) => i.severity === 'block')).toHaveLength(0)
  })
})

describe('browse-only fallbacks', () => {
  const browseFacts: ConversationFacts = {
    ...facts,
    total: 0,
    hasCart: false,
    items: [{ name: 'Sneaker', price: 0, quantity: 1 }],
  }

  it.each(['reminder_1', 'reminder_2', 'reminder_3'] as const)(
    'never claims a cart exists at %s',
    (stage) => {
      const email = buildFallbackMessage(browseFacts, { stage, seed: 'seed-browse' })
      const whatsapp = buildFallbackMessage(
        { ...browseFacts, channel: 'whatsapp' },
        { stage, seed: 'seed-browse' },
      )

      for (const message of [email, whatsapp]) {
        expect(message.body.toLowerCase()).not.toMatch(/\bcart\b/)
        expect(message.headline?.toLowerCase() || '').not.toMatch(/\bcart\b/)
        expect(message.body).not.toMatch(/0\.00/)
      }
      expect(email.subject?.toLowerCase() || '').not.toMatch(/\bcart\b/)
    },
  )

  it('describes the visit as a product view, not a saved cart', () => {
    const result = buildFallbackMessage(browseFacts, { stage: 'reminder_1', seed: 'seed-browse' })
    expect(result.body.toLowerCase()).toMatch(
      /looking at|viewed|still there|still available|still thinking|here when you are/,
    )
  })
})

describe('composeRecoveryMessage', () => {
  afterEach(() => {
    mockedGetAiClient.mockReset()
  })

  it('produces a valid WhatsApp message using the same layer', async () => {
    mockedGetAiClient.mockReturnValue(null)
    const result = await composeRecoveryMessage({
      storeId: 'store_1',
      storeName: 'Acme',
      currencySymbol: '₹',
      customerName: 'Asha',
      items: [{ name: 'Vitamin C Serum', price: 1200, quantity: 1 }],
      total: 1200,
      cartUrl: 'https://cart-gain.com/r/cart_1?c=whatsapp',
      channel: 'whatsapp',
      step: 1,
      voice: DEFAULT_VOICE,
    })
    expect(result.source).toBe('fallback')
    expect(result.issues.filter((i) => i.severity === 'block')).toHaveLength(0)
    expect(result.body).toContain('Vitamin C Serum')
  })
})
