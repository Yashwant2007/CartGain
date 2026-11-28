const fs = require('fs')
const path = require('path')

const blocks = [
  'extensions/storefront-bargain/blocks/product-bargain.liquid',
  'extensions/storefront-bargain/blocks/cart-bargain.liquid',
  'extensions/storefront-bargain/blocks/bargain-embed.liquid',
]

describe('behavioral tracker inclusion guards', () => {
  it('includes behavioral tracker in product, cart, and app embed blocks', () => {
    for (const rel of blocks) {
      const file = path.join(process.cwd(), rel)
      const src = fs.readFileSync(file, 'utf8')
      expect(src).toContain("{{ 'behavioral-tracker.js' | asset_url }}")
      expect(src).toContain('data-cg-store-id="{{ shop.permanent_domain }}"')
      expect(src).toContain('data-cg-shop-domain="{{ shop.permanent_domain }}"')
    }
  })
})
