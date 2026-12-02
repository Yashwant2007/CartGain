import { EmailTemplates } from '../../services/email'

const items = [{ name: 'Sneaker', price: 100, quantity: 1, image: 'https://cdn.example/s.png' }]

function render(opts?: Parameters<typeof EmailTemplates.abandoned>[8]) {
  return EmailTemplates.abandoned(
    'Priya',
    items,
    100,
    'https://cart-gain.com/r/cart_1?c=email',
    'Acme',
    '₹',
    'Your cart is still saved.',
    'https://cart-gain.com/opt-out?x=1',
    opts,
  )
}

describe('EmailTemplates.abandoned — recovery email', () => {
  it('shows the product photo captured (or resolved) for each item', () => {
    const html = render()
    expect(html).toContain('src="https://cdn.example/s.png"')
    expect(html).toContain('alt="Sneaker"')

    const noImage = EmailTemplates.abandoned('Priya', [{ name: 'Sneaker', price: 100, quantity: 1 }], 100, 'https://x', 'Acme')
    expect(noImage).not.toContain('<img src="undefined"')
  })

  it('omits unknown prices instead of showing a fake zero total', () => {
    const html = EmailTemplates.abandoned(
      'Priya',
      [{ name: 'Serum', price: 0, quantity: 1 }],
      0,
      'https://cart-gain.com/r/cart_1?c=email',
      'Acme',
      '₹',
      'Your pick is still saved.',
      'https://cart-gain.com/opt-out?x=1',
    )
    expect(html).not.toContain('₹0.00')
    expect(html).not.toContain('Subtotal')
    expect(html).toContain('Serum')
  })

  it('renders only truthful, neutral copy by default', () => {
    const html = render()
    expect(html).toContain('Your cart is still saved')
    for (const banned of ['last chance', 'selling out', 'bestseller', 'high demand', 'everyone']) {
      expect(html.toLowerCase()).not.toContain(banned)
    }
  })

  it('uses the AI headline and CTA when supplied', () => {
    const html = render({
      headline: 'Asha, your serum is still saved',
      cta: 'Finish checkout',
    })
    expect(html).toContain('Asha, your serum is still saved')
    expect(html).toContain('Finish checkout')
  })

  it('shows the offer code when a real offer exists', () => {
    const html = render({ offer: { code: 'GAINABC123', value: 10, type: 'percentage' } })
    expect(html).toContain('GAINABC123')
    expect(html).toContain('10% off')
  })

  it('does not invent an offer when none was authorised', () => {
    const html = render({ offer: null })
    expect(html).not.toContain('Your personal offer')
  })

  it('attributes the offer to the store instead of the shopper name', () => {
    const html = EmailTemplates.abandoned(
      '',
      items,
      100,
      'https://cart-gain.com/r/cart_1?c=email',
      'Acme',
      '₹',
      'Your cart is still saved.',
      'https://cart-gain.com/opt-out?x=1',
      { offer: { code: 'GAINABC123', value: 10, type: 'percentage' } },
    )
    expect(html).toContain('Your offer from Acme')
    expect(html).not.toContain('Just for')
  })

  it('sends the primary CTA to the checkout link with the code', () => {
    const html = render({
      offer: { code: 'GAINABC123', value: 10, type: 'percentage' },
      checkoutUrl: 'https://cart-gain.com/r/cart_1?c=email&to=checkout&code=GAINABC123',
    })
    expect(html).toContain('https://cart-gain.com/r/cart_1?c=email&amp;to=checkout&amp;code=GAINABC123')
  })

  it('never uses a negotiation label on the checkout button', () => {
    const html = render({
      cta: 'Name Your Price',
      checkoutUrl: 'https://cart-gain.com/r/cart_1?c=email&to=checkout',
      bargainUrl: 'https://cart-gain.com/r/cart_1?c=email&to=bargain',
    })

    expect(html).toContain('>Complete Your Order →</a>')
    expect(html).not.toContain('>Name Your Price →</a>')
    expect(html).toContain('Name Your Price →')
  })

  it('adds the "Name Your Price" CTA when a bargain link is supplied', () => {
    const html = render({
      bargainUrl: 'https://cart-gain.com/r/cart_1?c=email&to=bargain',
    })
    expect(html).toContain('Name Your Price')
    expect(html).toContain('https://cart-gain.com/r/cart_1?c=email&amp;to=bargain')
  })

  it('omits the bargain CTA when no link is supplied', () => {
    expect(render()).not.toContain('Name Your Price')
  })
})

describe('EmailTemplates.abandoned — layout', () => {
  it('uses the shared system font stack and a mobile viewport', () => {
    const html = render()
    expect(html).toContain('name="viewport" content="width=device-width, initial-scale=1.0"')
    expect(html).toContain("font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Inter', Roboto, Helvetica, Arial, sans-serif")
    expect(html).toContain('max-width: 600px')
  })

  it('reads as a note from the merchant and discloses extra checkout costs', () => {
    const html = render()
    expect(html).toContain('A note from Acme')
    expect(html).toContain('Shipping and taxes are calculated at checkout and may add to the total.')
    expect(html).toContain('Opens checkout at Acme.')
  })

  it('aligns the checkout CTA before the bargain CTA and stacks both on small screens', () => {
    const html = render({
      checkoutUrl: 'https://cart-gain.com/r/cart_1?c=email&to=checkout',
      bargainUrl: 'https://cart-gain.com/r/cart_1?c=email&to=bargain',
    })
    const checkout = html.indexOf('Complete Your Order')
    const bargain = html.indexOf('Name Your Price')
    expect(checkout).toBeGreaterThan(-1)
    expect(bargain).toBeGreaterThan(checkout)
    expect(html).toContain('@media only screen and (max-width: 480px)')
    expect(html).toContain('class="cg-cta cg-cta-primary"')
    expect(html).toContain('class="cg-cta cg-cta-secondary"')
  })

  it('renders a browse-only reminder without a cart total or cart claims', () => {
    const html = EmailTemplates.abandoned(
      'Priya',
      items,
      0,
      'https://test-store.myshopify.com/products/sneaker',
      'Acme',
      '₹',
      'Hi Priya, the Sneaker you were looking at is still available.',
      'https://cart-gain.com/opt-out?x=1',
      {
        cartContext: false,
        checkoutUrl: 'https://test-store.myshopify.com/products/sneaker',
        cta: 'Complete Your Order',
      },
    )

    expect(html).toContain('Here is the item you were looking at.')
    expect(html).toContain('The item you were looking at')
    expect(html).toContain('you asked us to remind you')
    expect(html).toContain('Opens Acme.')
    expect(html).toContain('class="cg-item-cell"')
    expect(html).not.toContain('left items in your cart')
    expect(html).not.toContain('Your cart')
    expect(html).not.toContain('₹0.00')
    expect(html).not.toContain('Subtotal')
  })
})
