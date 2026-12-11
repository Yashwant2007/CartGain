import fs from 'fs'
import path from 'path'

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

describe('theme editor safety', () => {
  it('never renders the live iframe source or the tracking scripts in the theme editor', () => {
    for (const rel of blocks) {
      const file = path.join(process.cwd(), rel)
      const src = fs.readFileSync(file, 'utf8')
      expect(src).toContain('cg_design_mode')
      expect(src).toMatch(/unless cg_design_mode %\}\s*data-cg-src=/)
      expect(src).toMatch(/unless cg_design_mode %\}[\s\S]*behavioral-tracker\.js/)
      expect(src).not.toContain('{% if request.design_mode %}')
      expect(src).not.toContain('{% unless request.design_mode %}')
    }
  })

  it('renders the reminder capture as a disabled preview in the theme editor', () => {
    const snippet = fs.readFileSync(
      path.join(process.cwd(), 'extensions/storefront-bargain/snippets/cg-recovery-capture.liquid'),
      'utf8',
    )
    expect(snippet).toContain('data-cg-editor="1"')
    for (const rel of blocks) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
      expect(src).toContain('editor: cg_design_mode')
    }

    const script = fs.readFileSync(
      path.join(process.cwd(), 'extensions/storefront-bargain/assets/recovery-capture.js'),
      'utf8',
    )
    expect(script).toContain("data-cg-editor")
    expect(script).toContain('editorMode')
    expect(script).toMatch(/if \(editorMode\) \{[\s\S]*?return;/)
  })
})

describe('desktop invitation docking', () => {
  it('floats the inline experience to the right edge on desktop only, leaving mobile in flow', () => {
    const css = fs.readFileSync(
      path.join(process.cwd(), 'extensions/storefront-bargain/assets/bargain.css'),
      'utf8',
    )
    // The product/cart inline card is docked to the viewport's right edge.
    expect(css).toMatch(
      /@media \(min-width: 681px\) \{\s*\.cg-bargain-inline:not\(\.cg-bargain-inline--floating\) \{[^}]*position: fixed;[^}]*right: max\(18px, env\(safe-area-inset-right, 0px\)\);[^}]*width: min\(520px, calc\(100vw - 32px\)\);/,
    )
    // The app-embed launcher already floats on its own; the guard keeps it out.
    expect(css).toContain('.cg-bargain-inline:not(.cg-bargain-inline--floating)')
    // Desktop docking must not apply below the mobile breakpoint.
    expect(css).not.toMatch(/@media \(max-width: 680px\)[^{]*\{[^}]*cg-bargain-inline:not/)
  })
})
