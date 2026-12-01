import {
  buildPlatformBargainLink,
  buildPlatformCheckoutLink,
  buildRecoveryLink,
  buildStoreCheckoutLink,
  isSafeDiscountCode,
  recoveryAppBase,
} from '../links'

describe('recovery links', () => {
  const original = process.env.NEXT_PUBLIC_APP_URL

  afterAll(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_APP_URL
    else process.env.NEXT_PUBLIC_APP_URL = original
  })

  it('builds a tracked clicking link per channel', () => {
    expect(
      buildRecoveryLink({ appUrl: 'https://cart-gain.com', cartId: 'cart_1', channel: 'email' })
    ).toBe('https://cart-gain.com/r/cart_1?c=email')
  })

  it('builds the bargain variant', () => {
    expect(
      buildRecoveryLink({
        appUrl: 'https://cart-gain.com/',
        cartId: 'cart_1',
        channel: 'whatsapp',
        kind: 'bargain',
      })
    ).toBe('https://cart-gain.com/r/cart_1?c=whatsapp&to=bargain')
  })

  it('carries the code on checkout links only', () => {
    expect(
      buildRecoveryLink({
        appUrl: 'https://cart-gain.com',
        cartId: 'cart_1',
        channel: 'whatsapp',
        kind: 'checkout',
        discountCode: 'GAINABC123',
      })
    ).toBe('https://cart-gain.com/r/cart_1?c=whatsapp&to=checkout&code=GAINABC123')

    expect(
      buildRecoveryLink({
        appUrl: 'https://cart-gain.com',
        cartId: 'cart_1',
        channel: 'whatsapp',
        kind: 'bargain',
        discountCode: 'GAINABC123',
      })
    ).not.toContain('code=')
  })

  it('drops an unsafe code instead of putting it in a URL', () => {
    expect(isSafeDiscountCode('GAIN_12-3')).toBe(true)
    expect(isSafeDiscountCode('bad code')).toBe(false)
    expect(isSafeDiscountCode('javascript:alert(1)')).toBe(false)

    const link = buildRecoveryLink({
      appUrl: 'https://cart-gain.com',
      cartId: 'cart_1',
      channel: 'email',
      kind: 'checkout',
      discountCode: '<script>',
    })
    expect(link).not.toContain('code=')
  })

  it('falls back to NEXT_PUBLIC_APP_URL when no app url is passed', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://cart-gain.com/'
    expect(recoveryAppBase()).toBe('https://cart-gain.com')
  })

  it('falls back to the canonical origin when no app url is configured', () => {
    delete process.env.NEXT_PUBLIC_APP_URL
    expect(recoveryAppBase()).toBe('https://cart-gain.com')
  })

  it('builds the store checkout with the discount applied', () => {
    expect(
      buildStoreCheckoutLink({
        domain: 'shop.myshopify.com',
        shopifyCartId: 'abc123',
        recoveryUrlStatus: 'AVAILABLE',
        discountCode: 'GAINABC123',
      })
    ).toBe(
      'https://shop.myshopify.com/discount/GAINABC123?redirect=%2Fcart%2Fabc123'
    )
  })

  it('builds a plain cart permalink without a code', () => {
    expect(
      buildStoreCheckoutLink({
        domain: 'https://shop.myshopify.com/',
        shopifyCartId: 'abc123',
        recoveryUrlStatus: 'AVAILABLE',
      })
    ).toBe('https://shop.myshopify.com/cart/abc123')
  })

  it('prefers a saved variant permalink over an expirable checkout token', () => {
    expect(
      buildStoreCheckoutLink({
        domain: 'shop.myshopify.com',
        shopifyCartId: 'abc123',
        recoveryUrlStatus: 'AVAILABLE',
        discountCode: 'GAINABC123',
        items: [{ variantId: 'gid://shopify/ProductVariant/12345', quantity: 2 }],
      })
    ).toBe('https://shop.myshopify.com/discount/GAINABC123?redirect=%2Fcart%2F12345%3A2')
  })

  it('does not trust a legacy cart token whose status was never recorded', () => {
    expect(
      buildStoreCheckoutLink({
        domain: 'shop.myshopify.com',
        shopifyCartId: 'cart_token_abc123',
        items: [{ variantId: 'gid://shopify/ProductVariant/12345', quantity: 2 }],
      })
    ).toBe('https://shop.myshopify.com/cart/12345:2')
  })

  it('falls back to the store root when no resumable token or items are known', () => {
    expect(
      buildStoreCheckoutLink({
        domain: 'shop.myshopify.com',
        shopifyCartId: 'cart_token_abc123',
        recoveryUrlStatus: 'ACCESS_DENIED',
      })
    ).toBe('https://shop.myshopify.com')
  })

  it('rebuilds a product permalink when the recovery URL was denied or invalid', () => {
    const items = [{ variantId: 'gid://shopify/ProductVariant/12345', quantity: 2 }]
    expect(
      buildStoreCheckoutLink({
        domain: 'shop.myshopify.com',
        shopifyCartId: 'cart_token_abc123',
        recoveryUrlStatus: 'ACCESS_DENIED',
        items,
      })
    ).toBe('https://shop.myshopify.com/cart/12345:2')

    expect(
      buildStoreCheckoutLink({
        domain: 'shop.myshopify.com',
        shopifyCartId: 'cart_token_abc123',
        recoveryUrlStatus: 'EXPIRED_OR_INVALID',
        discountCode: 'GAINABC123',
        items,
      })
    ).toBe('https://shop.myshopify.com/discount/GAINABC123?redirect=%2Fcart%2F12345%3A2')
  })

  it('builds a WooCommerce cart link with a coupon and product id', () => {
    expect(
      buildPlatformCheckoutLink({
        platform: 'woocommerce',
        domain: 'https://shop.example.com/',
        cartId: 'wc-cart-token',
        discountCode: 'GAINABC123',
        items: [{ productId: '42', variationId: '43' }],
      })
    ).toBe('https://shop.example.com/cart/?coupon_code=GAINABC123&product_id=43')
  })

  it('drops unsafe WooCommerce coupons and still links to the cart', () => {
    expect(
      buildPlatformCheckoutLink({
        platform: 'woocommerce',
        domain: 'shop.example.com',
        cartId: 'wc-cart-token',
        discountCode: '<script>',
      })
    ).toBe('https://shop.example.com/cart/')
  })

  it('delegates Shopify stores to the existing checkout link builder', () => {
    expect(
      buildPlatformCheckoutLink({
        platform: 'shopify',
        domain: 'shop.myshopify.com',
        cartId: 'abc123',
        recoveryUrlStatus: 'AVAILABLE',
        discountCode: 'GAINABC123',
      })
    ).toBe('https://shop.myshopify.com/discount/GAINABC123?redirect=%2Fcart%2Fabc123')
  })

  it('builds a branded bargain page link when a cart id is known', () => {
    expect(
      buildPlatformBargainLink({
        platform: 'shopify',
        domain: 'shop.myshopify.com',
        appUrl: 'https://cart-gain.com',
        cartId: 'cart_1',
        items: [{ variantId: 68562917032215, quantity: 1 }],
      })
    ).toBe('https://cart-gain.com/cart/cart_1?focus=bargain#bargain')
  })

  it('builds a Shopify bargain deep link from saved variants', () => {
    expect(
      buildPlatformBargainLink({
        platform: 'shopify',
        domain: 'shop.myshopify.com',
        items: [{ variantId: 68562917032215, quantity: 1 }],
      })
    ).toBe('https://shop.myshopify.com/cart/68562917032215:1?storefront=true&cg_bargain=open')
  })

  it('uses the storefront cart when Shopify saved no variants', () => {
    expect(
      buildPlatformBargainLink({
        platform: 'shopify',
        domain: 'shop.myshopify.com',
        items: [],
      })
    ).toBe('https://shop.myshopify.com/cart/?storefront=true&cg_bargain=open')
  })

  it('builds a WooCommerce bargain deep link from the saved product', () => {
    expect(
      buildPlatformBargainLink({
        platform: 'woocommerce',
        domain: 'shop.example.com',
        items: [{ productId: '42', variationId: '43' }],
      })
    ).toBe('https://shop.example.com/cart/?product_id=43&cg_bargain=open')
  })

  it('never emits a partial permalink that would drop a variant-less item', () => {
    // One line has a real variant, the other does not (a captured item whose
    // variant never resolved). A partial `/cart/12345:1` permalink would rebuild
    // only the first line and silently check out a different, cheaper subset.
    const items = [
      { variantId: 'gid://shopify/ProductVariant/12345', quantity: 1 },
      { productId: 'sonicbeat-pro-x', variantId: null, quantity: 1 },
    ]
    expect(
      buildStoreCheckoutLink({
        domain: 'shop.myshopify.com',
        shopifyCartId: 'abc123',
        recoveryUrlStatus: 'AVAILABLE',
        items,
      })
    ).toBe('https://shop.myshopify.com/cart/abc123')
  })

  it('holds the discount redirect to the full cart when the permalink is incomplete', () => {
    const items = [
      { variantId: 'gid://shopify/ProductVariant/12345', quantity: 1 },
      { productId: 'sonicbeat-pro-x', variantId: null, quantity: 1 },
    ]
    expect(
      buildStoreCheckoutLink({
        domain: 'shop.myshopify.com',
        shopifyCartId: 'abc123',
        recoveryUrlStatus: 'AVAILABLE',
        discountCode: 'GAINABC123',
        items,
      })
    ).toBe(
      'https://shop.myshopify.com/discount/GAINABC123?redirect=%2Fcart%2Fabc123'
    )
  })

  it('falls back to the store root for an incomplete permalink with no resumable token', () => {
    expect(
      buildStoreCheckoutLink({
        domain: 'shop.myshopify.com',
        shopifyCartId: 'cart_token_abc123',
        recoveryUrlStatus: 'ACCESS_DENIED',
        items: [
          { variantId: 'gid://shopify/ProductVariant/12345', quantity: 1 },
          { productId: 'sonicbeat-pro-x', variantId: null, quantity: 1 },
        ],
      })
    ).toBe('https://shop.myshopify.com')
  })

  it('rebuilds every line when all items have resolvable variants', () => {
    expect(
      buildStoreCheckoutLink({
        domain: 'shop.myshopify.com',
        shopifyCartId: 'cart_token_abc123',
        recoveryUrlStatus: 'ACCESS_DENIED',
        items: [
          { variantId: 'gid://shopify/ProductVariant/12345', quantity: 1 },
          { variantId: 'gid://shopify/ProductVariant/67890', quantity: 2 },
        ],
      })
    ).toBe('https://shop.myshopify.com/cart/12345:1,67890:2')
  })

  it('does not truncate a large cart into a partial permalink', () => {
    const items = Array.from({ length: 6 }, (_, i) => ({
      variantId: `gid://shopify/ProductVariant/${1000 + i}`,
      quantity: 1,
    }))
    expect(
      buildStoreCheckoutLink({
        domain: 'shop.myshopify.com',
        shopifyCartId: 'abc123',
        recoveryUrlStatus: 'AVAILABLE',
        items,
      })
    ).toBe('https://shop.myshopify.com/cart/abc123')
  })
})
