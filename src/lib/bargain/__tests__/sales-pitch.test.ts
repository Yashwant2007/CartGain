import { buildSalesPitch, strengthenComparisonPitch, strengthenProductQuestionReply, strengthenSalesPitchReply } from '../sales-pitch'
import type { ProductContext } from '../product-context'

function product(over: Partial<ProductContext> = {}): ProductContext {
  return {
    productId: 'p1',
    variantId: null,
    title: 'Trail Sneaker',
    vendor: 'Acme',
    productType: 'Footwear',
    tags: ['lightweight'],
    description: 'Built for daily commutes.',
    descriptionSource: 'SHOPIFY',
    variants: [],
    selectedVariant: null,
    price: 999,
    compareAtPrice: null,
    currency: 'INR',
    available: true,
    inventoryStatus: 'in_stock',
    imageUrl: null,
    productUrl: null,
    activePromotions: [],
    merchantApprovedSellingPoints: ['reinforced stitching and a 2-year replacement'],
    merchantDisallowedClaims: [],
    merchantFaq: [],
    lastSyncedAt: '',
    dataVersion: '1',
    fetchFailed: false,
    ...over,
  } as ProductContext
}

describe('buildSalesPitch', () => {
  it('leads with verified value and does not ask the shopper to name a price', () => {
    const out = buildSalesPitch({
      persona: 'strict_negotiator',
      product: product(),
      productTitle: 'Trail Sneaker',
      listedPrice: '₹999.00',
    })

    expect(out).toContain('reinforced stitching and a 2-year replacement')
    expect(out).toContain('₹999.00')
    expect(out).not.toMatch(/what price|share (?:the|your) price|name a price/i)
  })

  it('stays honest when no verified product facts exist', () => {
    const out = buildSalesPitch({
      persona: 'friendly_shopkeeper',
      product: product({ fetchFailed: true, merchantApprovedSellingPoints: [], description: '' }),
      productTitle: 'Trail Sneaker',
    })

    expect(out).toMatch(/won't guess specs or reviews|only confirm verified store details|won't invent reasons/i)
    expect(out).not.toMatch(/best|guarantee|bestseller|selling out/i)
  })

  it('answers a specific product question with relevant verified facts', () => {
    const p = product({
      title: 'SonicBeat Pro X',
      description: 'Premium-looking wireless headphones with Bluetooth 5.3, foldable design, 30-hour battery, aluminum finish.',
      merchantApprovedSellingPoints: [],
    })
    const out = buildSalesPitch({
      persona: 'strict_negotiator',
      product: p,
      productTitle: 'SonicBeat Pro X',
      listedPrice: '₹2999.00',
      customerMessage: 'Is it portable?',
      turnKey: 'port1',
    })

    expect(out.toLowerCase()).toMatch(/foldable|portable|aluminum|premium|quality|finish/)
    expect(out).toMatch(/SonicBeat Pro X/)
    expect(out).not.toMatch(/what price|share (?:the|your) price|name a price/i)
  })

  it('gives a different answer for a general product question than a portability question', () => {
    const p = product({
      title: 'SonicBeat Pro X',
      description: 'Premium-looking wireless headphones with Bluetooth 5.3, foldable design, 30-hour battery, aluminum finish.',
      merchantApprovedSellingPoints: [],
    })
    const general = buildSalesPitch({
      persona: 'friendly_shopkeeper',
      product: p,
      productTitle: 'SonicBeat Pro X',
      customerMessage: 'Tell me about this product',
      turnKey: 'q-general',
    })
    const specific = buildSalesPitch({
      persona: 'friendly_shopkeeper',
      product: p,
      productTitle: 'SonicBeat Pro X',
      customerMessage: 'Is it portable? And high quality?',
      turnKey: 'q-portable',
    })

    expect(general).not.toBe(specific)
    expect(general).toMatch(/SonicBeat Pro X/)
    expect(specific.toLowerCase()).toMatch(/foldable|portable|aluminum|premium|quality|finish/)
  })

  it('includes the verified material and available sizes/colours in the pitch', () => {
    const p = product({
      title: 'Flared Zenims™',
      description: 'The look of denim, minus the stiffness. Soft, breathable Zenim™ with built-in stretch.',
      merchantApprovedSellingPoints: ['Zenim™ fabric', 'Flare silhouette', 'High-rise fit', '5 pockets'],
      variants: [
        { variantId: 'v1', title: 'S / Indigo', price: 1499, compareAtPrice: null, available: true, inventoryQuantity: 10, attributes: ['S', 'Indigo'] },
        { variantId: 'v2', title: 'M / Black', price: 1499, compareAtPrice: null, available: true, inventoryQuantity: 5, attributes: ['M', 'Black'] },
      ],
      selectedVariant: {
        variantId: 'v1', title: 'S / Indigo', price: 1499, compareAtPrice: null, available: true, inventoryQuantity: 10, attributes: ['S', 'Indigo'],
      },
      price: 1499,
      currency: 'INR',
    })
    const out = buildSalesPitch({
      persona: 'friendly_shopkeeper',
      product: p,
      productTitle: 'Flared Zenims™',
      customerMessage: 'Tell me about this product',
      turnKey: 'q1',
    })

    expect(out).toContain('Zenim')
    expect(out).toMatch(/S|Indigo|M|Black/)
    expect(out).not.toMatch(/best|guarantee|bestseller|selling out|what price|name a price/i)
  })

  it('never dumps the raw description, vendor/shop name, Default Title or bundle wall', () => {
    const p = product({
      title: 'Off White Silk Woven Banarasi Saree',
      vendor: 'test6cg',
      productType: 'Default Title',
      description: 'Saree Fabric Silk Colour Off White Work Woven Length 6.30 Mtr Saree 5.50 Mtr + blouse 0.80 Mtr Blouse Fabric Silk Colour Off White Work Woven Length 0.80 Mtr',
      merchantApprovedSellingPoints: [],
      price: 1899,
      currency: 'INR',
    })
    const out = buildSalesPitch({
      persona: 'strict_negotiator',
      product: p,
      productTitle: 'Off White Silk Woven Banarasi Saree',
      listedPrice: '₹1899.00',
      customerMessage: "the product is good let's do for 1500",
    })

    expect(out.length).toBeLessThanOrEqual(200)
    expect(out).not.toMatch(/test6cg|Saree Fabric|Length 6\.30|Default Title|Available in:|Material:|Buying more than one|bundle/i)
    expect(out.toLowerCase()).toMatch(/silk/)
    expect(out).toMatch(/₹1899\.00/)
    expect(out).not.toMatch(/₹\d+\.\d+.*₹\d+\.\d+/)
  })

  it('falls back gracefully when there are no verified variants or material', () => {
    const p = product({ title: 'Mystery Item', variants: [], selectedVariant: null, merchantApprovedSellingPoints: [], description: '' })
    const out = buildSalesPitch({
      persona: 'friendly_shopkeeper',
      product: p,
      productTitle: 'Mystery Item',
    })

    expect(out).toMatch(/Mystery Item/)
    expect(out).not.toMatch(/Material:|Available in:/i)
  })

  it('answers what the shopper asked first instead of dumping every fact', () => {
    const p = product({
      title: 'Flared Zenims™',
      description: 'The look of denim, minus the stiffness. Soft, breathable Zenim™ with built-in stretch.',
      merchantApprovedSellingPoints: ['Zenim™ fabric', 'Flare silhouette', 'High-rise fit', '5 pockets'],
      price: 1499,
      currency: 'INR',
    })
    const out = buildSalesPitch({
      persona: 'friendly_shopkeeper',
      product: p,
      productTitle: 'Flared Zenims™',
      customerMessage: 'Is the material comfortable?',
      turnKey: 'mat1',
    })

    // Lead answers the material question first.
    expect(out.toLowerCase()).toMatch(/zenim|comfort|soft|stretch/)
    // Title is not repeated as a dump.
    expect(out.split('Flared Zenims™').length).toBeLessThan(3)
    // No catalogue-style wall: no price-asking, no invented claims.
    expect(out).not.toMatch(/what(?:'s| is) your number|name a price|guarantee|bestseller|selling out/i)
  })

  it('keeps the pitch concise with one extra verified point and a close', () => {
    const p = product({
      title: 'SonicBeat Pro X',
      description: 'Premium-looking wireless headphones with Bluetooth 5.3, foldable design, 30-hour battery, aluminum finish.',
      merchantApprovedSellingPoints: ['foldable design and 30-hour battery'],
      price: 2999,
      currency: 'INR',
    })
    const out = buildSalesPitch({
      persona: 'strict_negotiator',
      product: p,
      productTitle: 'SonicBeat Pro X',
      listedPrice: '₹2999.00',
      customerMessage: 'Is it portable?',
      turnKey: 'port1',
    })

    expect(out.toLowerCase()).toMatch(/foldable|portable|30-hour|battery|aluminum/)
    expect(out).toMatch(/SonicBeat Pro X/)
    expect(out).toMatch(/Listed at ₹2999\.00/)
    expect(out.length).toBeLessThanOrEqual(200)
  })

  it('stays short and clean for every product regardless of catalog noise', () => {
    const p = product({
      title: 'Very Long Product Title With Every Spec Keyword Stuffed In It Beyond Reason',
      vendor: 'noisy-shop-name',
      productType: 'Default Title',
      description: 'A'.repeat(600),
      merchantApprovedSellingPoints: [],
      price: 4999,
      currency: 'INR',
    })
    const out = buildSalesPitch({
      persona: 'friendly_shopkeeper',
      product: p,
      productTitle: p.title,
      listedPrice: '₹4999.00',
      customerMessage: 'tell me about this',
    })

    expect(out.length).toBeLessThanOrEqual(200)
    expect(out).not.toMatch(/noisy-shop-name|Default Title|AAAAAAAAAAAAAAAAAAAA/)
    expect(out).toMatch(/Shall I lock it in/i)
  })
})

describe('strengthenComparisonPitch', () => {
  it('replaces the dismissive opener with a verified value pitch and a close', () => {
    const reply = "Nice try, but I can't go that low. How about I bring it down to ₹782.02 for you? 🙏"
    const out = strengthenComparisonPitch(reply, {
      persona: 'playful_friend',
      product: product(),
    })

    expect(out).not.toMatch(/Nice try|can't go that low/i)
    expect(out).toContain('₹782.02')
    expect(out).toContain('reinforced stitching and a 2-year replacement')
    expect(out).toMatch(/Shall I lock it in/i)
  })

  it('keeps a reply that already pitches verified value and closes', () => {
    const reply =
      "I can't verify their number, but the replacement and genuine build make this worth it. Shall I lock it in for you?"
    expect(
      strengthenComparisonPitch(reply, { persona: 'friendly_shopkeeper', product: product() }),
    ).toBe(reply)
  })

  it('still closes honestly when no verified product facts exist', () => {
    const out = strengthenComparisonPitch('I can only do ₹782.02 here.', {
      persona: 'strict_negotiator',
      product: product({ fetchFailed: true, merchantApprovedSellingPoints: [] }),
    })

    expect(out).toContain("I can't verify prices elsewhere")
    expect(out).toMatch(/Confirm if you would like me to lock this in/i)
  })
})

describe('strengthenProductQuestionReply', () => {
  it('replaces a price-deflection reply with verified product information', () => {
    const out = strengthenProductQuestionReply(
      "Nice try 😄 The price that matters is the one we can actually make work. What's your number?",
      { persona: 'playful_friend', product: product(), productTitle: 'Trail Sneaker' },
    )

    expect(out).toContain('Trail Sneaker')
    expect(out).toContain('reinforced stitching and a 2-year replacement')
    expect(out).not.toMatch(/what(?:'s| is) your number/i)
  })

  it('leaves a grounded product answer untouched', () => {
    const reply = 'For Trail Sneaker, what I can honestly stand behind is this: reinforced stitching and a 2-year replacement. Shall I lock it in and get this sorted?'
    expect(strengthenProductQuestionReply(reply, {
      persona: 'playful_friend',
      product: product(),
      productTitle: 'Trail Sneaker',
    })).toBe(reply)
  })
})

describe('strengthenSalesPitchReply', () => {
  it('grounds a reply that carries no value and no next step', () => {
    const out = strengthenSalesPitchReply('Sure, it is a great product.', {
      persona: 'friendly_shopkeeper',
      product: product(),
    })

    expect(out).toContain('reinforced stitching and a 2-year replacement')
    expect(out).toMatch(/Shall I lock it in for you/i)
  })

  it('leaves a reply that already sells and closes untouched', () => {
    const reply =
      'The reinforced stitching and 2-year replacement make it worth it. Shall I lock it in for you?'
    expect(strengthenSalesPitchReply(reply, { persona: 'friendly_shopkeeper', product: product() })).toBe(reply)
  })

  it('never invents a reason when no verified facts exist', () => {
    const out = strengthenSalesPitchReply('It is nice.', {
      persona: 'strict_negotiator',
      product: product({ fetchFailed: true, merchantApprovedSellingPoints: [], description: '' }),
    })

    expect(out).toMatch(/won't invent reasons/i)
    expect(out).not.toMatch(/bestseller|guarantee|limited stock/i)
  })

  it('keeps a dismissive opener from carrying the whole reply', () => {
    const out = strengthenSalesPitchReply('Nice try, but I am not going lower.', {
      persona: 'playful_friend',
      product: product(),
    })

    expect(out).toContain('reinforced stitching and a 2-year replacement')
    expect(out).toMatch(/Shall I lock it in and get this sorted/i)
  })

  it('never duplicates a pitch that is already in the reply', () => {
    const reply =
      'Here is what I can honestly stand behind: reinforced stitching and a 2-year replacement. What\'s your number?'
    const out = strengthenSalesPitchReply(reply, {
      persona: 'playful_friend',
      product: product(),
    })

    expect(out).toBe(reply)
    expect(out.match(/stand behind/gi)?.length).toBe(1)
  })

  it('treats a budget question as a close and grounds only once', () => {
    const out = strengthenSalesPitchReply('What number are you comfortable with?', {
      persona: 'friendly_shopkeeper',
      product: product(),
    })

    expect(out.match(/reinforced stitching and a 2-year replacement/gi)?.length).toBe(1)
    expect(out).toMatch(/What number are you comfortable with\?/i)
  })

  it('is idempotent when run twice on the same reply', () => {
    const once = strengthenSalesPitchReply('Sure, it is a great product.', {
      persona: 'friendly_shopkeeper',
      product: product(),
    })
    const twice = strengthenSalesPitchReply(once, {
      persona: 'friendly_shopkeeper',
      product: product(),
    })

    expect(twice).toBe(once)
  })

  it('answers variant/price questions with verified variants instead of a bid', () => {
    const p = product({
      title: 'Flared Zenims™',
      variants: [
        { variantId: 'v1', title: 'S / Indigo', price: 1499, compareAtPrice: null, available: true, inventoryQuantity: 10, attributes: ['S', 'Indigo'] },
        { variantId: 'v2', title: 'M / Black', price: 1499, compareAtPrice: null, available: true, inventoryQuantity: 5, attributes: ['M', 'Black'] },
      ],
      selectedVariant: {
        variantId: 'v1', title: 'S / Indigo', price: 1499, compareAtPrice: null, available: true, inventoryQuantity: 10, attributes: ['S', 'Indigo'],
      },
      price: 1499,
      currency: 'INR',
    })
    const out = strengthenProductQuestionReply('What sizes are available and what does each size cost?', {
      persona: 'friendly_shopkeeper',
      product: p,
      productTitle: 'Flared Zenims™',
      customerMessage: 'What sizes are available and what does each size cost?',
    })

    expect(out).toContain('S / Indigo: ₹1,499.00')
    expect(out).toContain('M / Black: ₹1,499.00')
    expect(out).not.toMatch(/what(?:'s| is) your number|name a price/i)
  })

  it('does not intercept a real offer as a variant question', () => {
    const p = product({
      title: 'Flared Zenims™',
      variants: [
        { variantId: 'v1', title: 'S / Indigo', price: 1499, compareAtPrice: null, available: true, inventoryQuantity: 10, attributes: ['S', 'Indigo'] },
      ],
      price: 1499,
      currency: 'INR',
    })
    const out = strengthenSalesPitchReply('I will take size S for ₹1200.', {
      persona: 'friendly_shopkeeper',
      product: p,
      productTitle: 'Flared Zenims™',
      customerMessage: 'I will take size S for ₹1200.',
    })

    expect(out).not.toContain('S / Indigo: ₹1499.00 (available)')
  })

  it('refuses to invent variants when none are verified', () => {
    const out = strengthenProductQuestionReply('What sizes are available and what does each size cost?', {
      persona: 'strict_negotiator',
      product: product({ variants: [], selectedVariant: null }),
      productTitle: 'Mystery Item',
      customerMessage: 'What sizes are available and what does each size cost?',
    })

    expect(out).not.toContain('S /')
    expect(out).not.toContain('M /')
  })
})
