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
  it('floats only non-inline cards to the right edge on desktop, leaving inline and mobile in flow', () => {
    const css = fs.readFileSync(
      path.join(process.cwd(), 'extensions/storefront-bargain/assets/bargain.css'),
      'utf8',
    )
    // Non-inline cards (explicit bottom corners / legacy / app embed) dock to the
    // viewport's right edge; inline-position blocks are excluded by the selector.
    expect(css).toMatch(
      /@media \(min-width: 681px\) \{[\s\S]*?\.cg-bargain-inline:not\(\[data-cg-position="inline"\]\):not\(\.cg-bargain-inline--floating\) \{[^}]*position: fixed;[^}]*right: max\(18px, env\(safe-area-inset-right, 0px\)\);[^}]*width: min\(520px, calc\(100vw - 32px\)\);/,
    )
    // The app-embed launcher already floats on its own; the guard keeps it out.
    expect(css).toContain(':not(.cg-bargain-inline--floating)')
    // Desktop docking must not apply below the mobile breakpoint.
    expect(css).not.toMatch(/@media \(max-width: 680px\)[^{]*\{[^}]*cg-bargain-inline:not/)
  })

  it('keeps an inline-position card static in the product/cart column', () => {
    const css = fs.readFileSync(
      path.join(process.cwd(), 'extensions/storefront-bargain/assets/bargain.css'),
      'utf8',
    )
    expect(css).toMatch(
      /\.cg-bargain-inline\[data-cg-position="inline"\] \{[^}]*position: static !important;[^}]*width: min\(520px, 100%\) !important;/,
    )
  })
})

describe('inline position reaches the mount element', () => {
  it('emits data-cg-position on the inline mount div so the CSS selector matches', () => {
    for (const rel of [
      'extensions/storefront-bargain/blocks/product-bargain.liquid',
      'extensions/storefront-bargain/blocks/cart-bargain.liquid',
    ]) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
      // The position attribute must live on the same element the controller
      // mounts the iframe into; when it lived only on the outer root the CSS
      // ignored it and docked the card to the bottom-right on desktop.
      expect(src).toMatch(
        /data-cg-inline-mount data-cg-position="\{\{ block\.settings\.position \| default: 'inline' \| escape \}\}"/,
      )
    }
  })
})

describe('published experience position drives storefront placement', () => {
  it('posts the experience position from the widget instead of only the block setting', () => {
    const widget = fs.readFileSync(
      path.join(process.cwd(), 'src/components/bargain/BargainWidget.tsx'),
      'utf8',
    )
    expect(widget).toMatch(/type: 'cg_position',\s*position: experience\.position/)
    const types = fs.readFileSync(
      path.join(process.cwd(), 'src/lib/bargain/api-types.ts'),
      'utf8',
    )
    expect(types).toMatch(/type: 'cg_position'; position: 'inline' \| 'bottom-right' \| 'bottom-left'/)
  })

  it('applies the position to the inline mount in the theme controller, never the floating app embed', () => {
    const js = fs.readFileSync(
      path.join(process.cwd(), 'extensions/storefront-bargain/assets/bargain.js'),
      'utf8',
    )
    expect(js).toMatch(
      /else if\("cg_position"===t\)\{[\s\S]*?closest\("\.cg-bargain-inline"\)[\s\S]*?setAttribute\("data-cg-position"/,
    )
    expect(js).toContain('cg-bargain-inline--floating')
    // Shopify caps theme app-block JS at 10 KB.
    expect(fs.statSync(path.join(process.cwd(), 'extensions/storefront-bargain/assets/bargain.js')).size).toBeLessThan(10240)
  })

  it('docks the chosen bottom corner only on desktop, so phones keep the in-flow card', () => {
    const css = fs.readFileSync(
      path.join(process.cwd(), 'extensions/storefront-bargain/assets/bargain.css'),
      'utf8',
    )
    const mediaIdx = css.indexOf('@media (min-width: 681px)')
    const bottomLeftIdx = css.indexOf('.cg-bargain-inline[data-cg-position="bottom-left"] {')
    expect(mediaIdx).toBeGreaterThan(-1)
    // The explicit corner rules must live inside the desktop media query; a
    // global rule would float the card on phones too.
    expect(bottomLeftIdx).toBeGreaterThan(mediaIdx)
    expect(css).toMatch(
      /@media \(min-width: 681px\) \{[\s\S]*?\[data-cg-position="bottom-left"\] \{[^}]*position: fixed !important;/,
    )
  })
})
