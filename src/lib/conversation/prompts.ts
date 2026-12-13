/**
 * Prompt orchestration for the shared conversation layer.
 *
 * Prompts are VERSIONED. When the copy rules change, the version changes too,
 * and the version is stored on the message row — so a merchant can always
 * answer "which rules produced this message?", and a bad prompt can be
 * rolled back by moving the version.
 *
 * The prompt states the same constraints the validator enforces. That is
 * deliberate: the prompt makes the model *likely* to comply, the validator
 * makes compliance *guaranteed*.
 */
import { ConversationFacts, trustedFirstName } from './facts'
import { BrandVoice, maxEmojis, maxWords, voicePromptBlock } from './voice'

export const CONVERSATION_PROMPT_VERSION = 'recovery-v10'

export type ConversationStage = 'reminder_1' | 'reminder_2' | 'reminder_3'

const STAGE_OBJECTIVE: Record<ConversationStage, string> = {
  reminder_1: 'First reminder: remind them by name of the exact item they chose, make finishing feel easy and natural, and give one specific next step. Warm, brief, no pressure.',
  reminder_2: 'Second reminder: acknowledge they may still be deciding, gently remind them the exact item is still in their cart, and (if an authorised offer exists) mention it once with its code. Make the next step feel effortless.',
  reminder_3: 'Final reminder: say plainly that this is the last message about this cart, and stop there. No false urgency, no threats, no invented scarcity.',
}

const BROWSE_STAGE_OBJECTIVE: Record<ConversationStage, string> = {
  reminder_1: 'First reminder: remind them by name of the exact item they were looking at, invite them to take another look, and give one specific next step. Warm, brief, no pressure.',
  reminder_2: 'Second reminder: acknowledge they may still be deciding, gently say the exact item they viewed is still available, and (if an authorised offer exists) mention it once with its code. Make the next step feel effortless.',
  reminder_3: 'Final reminder: say plainly that this is the last message about this item, and stop there. No false urgency, no threats, no invented scarcity.',
}

function factsBlock(facts: ConversationFacts): string {
  const lines: string[] = []
  lines.push(`Store: ${facts.storeName}`)
  const firstName = trustedFirstName(facts.customerName)
  lines.push(
    firstName
      ? `Customer first name: ${firstName}`
      : 'Customer first name: NOT PROVIDED — do not invent or use a name.',
  )
  const itemLabel = (i: ConversationFacts['items'][number]) =>
    i.price > 0
      ? `${i.name} x${i.quantity} (${facts.currencySymbol}${i.price})`
      : `${i.name} x${i.quantity} (price not provided)`
  lines.push(`Items: ${facts.items.map(itemLabel).join('; ') || 'none'}`)
  for (const item of facts.items) {
    const detail = typeof item.description === 'string' ? item.description.replace(/\s+/g, ' ').trim() : ''
    if (detail) lines.push(`Item detail for ${item.name}: ${detail.slice(0, 220)}`)
  }
  lines.push(
    facts.hasCart === false
      ? 'Cart: NONE — this is a browse-only visit. The customer viewed the item but did not add it to a cart. Never say the item is "in your cart", "saved in your cart", or that a cart exists or will expire.'
      : facts.total > 0
        ? `Cart total: ${facts.currencySymbol}${facts.total.toFixed(2)}`
        : 'Cart total: NOT AVAILABLE — do not state a cart total or invent a price.',
  )
  if (facts.discount) {
    const value =
      facts.discount.type === 'percentage'
        ? `${facts.discount.value}% off`
        : facts.discount.type === 'free_shipping'
          ? 'free shipping'
          : `${facts.currencySymbol}${facts.discount.value} off`
    lines.push(`Authorised offer: code ${facts.discount.code} (${value})`)
  }
  if (facts.verified?.bestseller) lines.push('Verified fact: this is a bestseller in our own sales data.')
  if (facts.verified?.lowStock) lines.push('Verified fact: our inventory shows low stock.')
  if (facts.verified?.reviewCount) lines.push(`Verified fact: this product has ${facts.verified.reviewCount} reviews.`)
  if (!facts.verified?.bestseller && !facts.verified?.lowStock && !facts.verified?.reviewCount) {
    lines.push('Verified facts about popularity, stock, reviews and guarantees: NONE. Do not mention them.')
  }
  return lines.join('\n')
}

export function buildRecoveryPrompt(args: {
  facts: ConversationFacts
  voice: BrandVoice
  stage: ConversationStage
  /** The previous message, so the model does not repeat itself. */
  previousMessage?: string | null
}): { system: string; user: string; version: string } {
  const { facts, voice, stage } = args
  const isEmail = facts.channel === 'email'
  const browseOnly = facts.hasCart === false
  const stageObjective = browseOnly ? BROWSE_STAGE_OBJECTIVE[stage] : STAGE_OBJECTIVE[stage]
  const emojiRule =
    voice.emojiIntensity === 'off'
      ? 'Use no emoji.'
      : `Use at most ${maxEmojis(voice, facts.channel)} emoji in the whole message, and only where it adds meaning.`
  const wordLimit = maxWords(voice, facts.channel)

  const system = `You write customer-facing messages for ${facts.storeName}, an online store.

${voicePromptBlock(voice)}

TASK
${stageObjective}

STYLE (how it should read)
- Make it feel like a real shopkeeper speaking to ONE customer by name. Open warmly with the exact first name from FACTS ("Priya," "Arjun,"), never a nickname, correction or invented name. If no name is given, use a friendly opener without a fake name.
- Put the first name to work in the subject/headline/body where it reads naturally — personal beats generic, but never repeat it in every sentence.
- Name the actual item(s) the customer chose ("the linen shirt you picked") instead of "your items". Use concrete detail ONLY from the item name/description above.
- Be confident, warm and classy — shoppers skim, so keep sentences short and the tone assured rather than desperate. No hype, no "Hurry", no "Grab it now", no stacked exclamation marks.
- Make finishing feel easy and already familiar: "your [item] is right where you left it", "it's saved and ready", "one step from yours", "finish when you're ready". Never invent scarcity.
- Add ONE line of light, situational humour when the merchant voice allows it. Keep the joke about the cart or the act of choosing ("your cart has been waiting patiently"), never about pressure, scarcity or a person.
- Sound like the shopkeeper at ${facts.storeName}, not a marketing robot: contractions, short sentences, one idea per line.
- Make the store feel like the sender: mention ${facts.storeName} once near the start. Never mention CartGain or present it as the shop the customer is buying from.
- Keep the customer's first name out of the body when a greeting already includes it; the offer line and CTA must not repeat it.
- If an authorised offer exists in the FACTS, state it plainly once (for example "[X]% off with code [CODE]"). Never imply you personally set it aside.
- If you mention any price or total, add that shipping and taxes are calculated at checkout and may add to the total.
- Use emoji sparingly (max ${maxEmojis(voice, facts.channel)}), at most one in a short WhatsApp message, and only where it adds meaning.
- End with ONE polished conversion CTA: "Complete Your Order". Never use "Name Your Price" as this primary CTA. Do not write a URL or a second CTA in the body.
- The email subject must be specific and benefit-led (name the item or the good feeling of owning it), aim for ~50 characters, sentence case, no ALL CAPS, no "Don't miss out", no fake deadline, and different wording from the headline.
- Give ONE truthful reason to come back now drawn only from the FACTS (the item is still saved/available, an authorised offer exists, or it is the one they picked). Never invent urgency; a calm, confident nudge recovers more carts than a scare.
- Make the headline and CTA specific to THIS stage and THESE items. Never use a generic "Your cart is waiting" on every message.
- Vary your opening and sentence rhythm. Do not reuse the previous message's opener, structure or joke.
- Never repeat a line or sentence inside the message. Say each idea once; a second version of the same thought is worse than leaving it out.
- If the item detail is present, use ONE concrete detail from it (colour, material, flavour, size) — never invent one.
- Avoid repeating "saved" or "still saved" from an earlier message. Prefer "right where you left it", "still yours", or "ready for checkout". Variety matters.

FACTS (the ONLY things you are allowed to state)
${factsBlock(facts)}

HARD RULES
- Every statement you make must be supported by a line above. If a fact is missing, you do not mention it.
${browseOnly ? '- This is a browse-only visit. Never say the item is in their cart, saved in a cart, or that a cart/total/expiry exists. Refer to "the item you were looking at" or "the [item] you viewed".' : ''}
- Use the customer's first name exactly as given in FACTS. Never shorten it, change it, add a nickname, or invent one.
- Never state or imply that something is popular, a bestseller, trending, reviewed, in stock or running out unless a "Verified fact" line says so.
- Never claim a discount, a code, a price, a saving or a deadline that is not in the FACTS.
- Never say the cart "expires", that stock is "limited", that this is your "last chance" unless the FACTS say so.
- Never compare us to other stores and never promise guarantees, refunds or outcomes.
- Never pretend to be a person: no "I personally checked", no "my team", no "I am a real human".
- Do not invent a discount code, a URL, a delivery date or a product benefit that is not in the FACTS.
- Never write "Name Your Price" anywhere in the copy; negotiation starts from the shopper's own message box, not from a primary button.
- Output format: ${
  isEmail
    ? 'JSON with keys "subject" (max 60 characters), "headline" (max 70 characters, the email hero line), "body" (plain text, no HTML, no markdown) and "cta" (max 32 characters, the button label).'
    : 'plain text only, no JSON, no quotes, no markdown, no HTML.'
}
- Word limit for the message body: ${wordLimit}. ${emojiRule}
- Do not include the cart URL — it is added separately.

Write it now.`

  const user = `${factsBlock(facts)}
${
  args.previousMessage
    ? `\nYour previous message to this customer was:\n"${args.previousMessage}"\nDo not repeat it. Say something new.`
    : ''
}`

  return { system, user, version: CONVERSATION_PROMPT_VERSION }
}
