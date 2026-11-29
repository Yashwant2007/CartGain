import { buildRecoveryOfferLine } from '../offer-line'

describe('buildRecoveryOfferLine', () => {
  it('puts the store first, names the product, and avoids repeating the shopper name', () => {
    const line = buildRecoveryOfferLine({
      firstName: 'Priya',
      storeName: 'CartGaintest',
      productSummary: 'Snowboard',
      discountLabel: '10% off',
      code: 'GAINABC123',
    })

    expect(line.startsWith('At CartGaintest,')).toBe(true)
    expect(line).toContain('Snowboard')
    expect(line).toContain('10% off with GAINABC123')
    expect(line).not.toContain('Priya')
    expect(line).toContain('Shipping/taxes calculated at checkout.')
    expect(line).not.toContain('Still yours')
  })

  it('does not invent a discount when no code is authorised', () => {
    const line = buildRecoveryOfferLine({
      productSummary: 'Snowboard',
    })

    expect(line).toContain('your Snowboard is waiting.')
    expect(line).not.toContain('code ')
    expect(line).not.toContain('10%')
  })

  it('collapses whitespace and newlines so the template body stays one line', () => {
    const line = buildRecoveryOfferLine({
      firstName: '  Priya  ',
      productSummary: 'Snowboard\n  and bindings',
      discountLabel: '10%   off',
      code: ' GAINABC123 ',
    })

    expect(line).not.toMatch(/\s{2,}/)
    expect(line).not.toContain('\n')
    expect(line).toContain('Snowboard and bindings')
  })

  it('bounds long product names so WhatsApp does not collapse the CTA', () => {
    const line = buildRecoveryOfferLine({
      productSummary: `${'Very long product name '.repeat(40)}Snowboard`,
      discountLabel: '10% off',
      code: 'GAINABC123',
    })

    expect(line.length).toBeLessThan(220)
  })

  it('still produces a non-empty line when every descriptive field is missing', () => {
    expect(buildRecoveryOfferLine({})).toContain('your cart is waiting.')
  })

  it('includes product price and qty when provided', () => {
    const line = buildRecoveryOfferLine({
      productSummary: 'Snowboard',
      productPrice: 299,
      productQty: 2,
      currencySymbol: '₹',
      discountLabel: '10% off',
      code: 'GAINABC123',
    })

    expect(line).toContain('(₹299 × 2)')
  })

  it('uses fallback "your cart" when product summary is empty', () => {
    expect(buildRecoveryOfferLine({ productSummary: '' })).toContain('your cart is waiting.')
  })

  it('includes one direct CTA link in the offer line', () => {
    const checkout = buildRecoveryOfferLine({
      productSummary: 'Snowboard',
      linkType: 'checkout',
      linkUrl: 'https://cart-gain.com/r/abc',
    })
    const bargain = buildRecoveryOfferLine({
      productSummary: 'Snowboard',
      linkType: 'bargain',
      linkUrl: 'https://cart-gain.com/r/def',
    })

    expect(checkout).toContain('Complete your order: https://cart-gain.com/r/abc')
    expect(bargain).toContain('Name your price: https://cart-gain.com/r/def')
  })

  it('keeps checkout primary and negotiation secondary when both links exist', () => {
    const line = buildRecoveryOfferLine({
      productSummary: 'Snowboard',
      linkType: 'checkout',
      linkUrl: 'https://cart-gain.com/r/abc?c=whatsapp&to=checkout',
      bargainUrl: 'https://cart-gain.com/r/def?c=whatsapp&to=bargain',
    })

    expect(line.indexOf('Complete your order:')).toBeLessThan(line.indexOf('Name your price:'))
    expect(line).toContain('https://cart-gain.com/r/abc?c=whatsapp&to=checkout')
    expect(line).toContain('https://cart-gain.com/r/def?c=whatsapp&to=bargain')
  })

  it('omits inline links when explicitly asked', () => {
    const line = buildRecoveryOfferLine({
      productSummary: 'Snowboard',
      linkType: 'checkout',
      linkUrl: 'https://cart-gain.com/r/abc',
      includeLink: false,
    })

    expect(line).not.toContain('https://')
  })
})
