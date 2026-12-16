/**
 * @jest-environment jsdom
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { fireEvent, render, screen } from '@testing-library/react'
import BargainWidget from '@/components/bargain/BargainWidget'
import {
  minThinkingMs,
  REQUEST_TIMEOUT_MS,
  THINKING_DELAY_MS,
  TICK_MS,
  wait,
} from '@/components/bargain/conversation-utils'

const baseProps = {
  storeId: 'test-store',
  shopifyProductId: 'gid://shopify/Product/1',
  variantId: 'gid://shopify/ProductVariant/2',
  originalPrice: 999,
  cartToken: 'test-cart-token',
  productTitle: 'Trail Runner',
  embedded: true,
  view: 'inline',
} as const

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
})

describe('shared conversation rhythm', () => {
  it('pins the timing values used by every widget', () => {
    expect(TICK_MS).toBe(50)
    expect(THINKING_DELAY_MS).toBe(0)
    expect(REQUEST_TIMEOUT_MS).toBe(12_000)
    expect(minThinkingMs('hi')).toBe(0)
    expect(minThinkingMs('a'.repeat(200))).toBe(30)
    expect(minThinkingMs('hello')).toBe(1)
    expect(typeof wait).toBe('function')
  })
})

describe('reply reveal on mobile', () => {
  const widgetPath = join(process.cwd(), 'src', 'components', 'bargain', 'BargainWidget.tsx')
  const storefrontPath = join(process.cwd(), 'src', 'components', 'bargain', 'StorefrontBargainWidget.tsx')

  it.each([
    ['embedded widget', widgetPath],
    ['storefront widget', storefrontPath],
  ])('%s reveals replies from the network response instead of a timer', (_name, file) => {
    const source = readFileSync(file, 'utf8')
    expect(source).not.toContain('thinkingReady')
    expect(source).not.toContain('thinkingTimerRef')
    expect(source).not.toContain('thinkingShownAtRef')
    expect(source).not.toContain('minThinkingMs')
    expect(source).not.toContain('THINKING_DELAY_MS')
    expect(source).toContain('setShowThinking(true)')
    expect(source).toContain('isComposing')
  })
})

describe('theme controller integration', () => {
  const assets = join(process.cwd(), 'extensions', 'storefront-bargain', 'assets')

  it('opens the drawer from the dwell CTA when only the inline card exists', () => {
    const dwell = readFileSync(join(assets, 'dwell.js'), 'utf8')
    const controller = readFileSync(join(assets, 'bargain.js'), 'utf8')
    expect(dwell).toContain("new CustomEvent('cg_open_drawer_request',{bubbles:true})")
    expect(controller).toContain('document.addEventListener("cg_open_drawer_request"')
    expect(controller).toContain('[data-cg-bargain-root]')
    expect(controller.length).toBeLessThan(10 * 1024)
  })

  it('retries recovery deep links until a late bargain root exists', () => {
    const controller = readFileSync(join(assets, 'bargain.js'), 'utf8')
    expect(controller).toContain('new URLSearchParams(location.search)')
    expect(controller).toContain('"bargain"!==e.get("focus")')
    expect(controller).toContain('e.has("cart_link_id")')
    expect(controller).toContain('window.setInterval')
    expect(controller).toContain('cgOpenURL()}),document.documentElement')
    expect(controller.length).toBeLessThan(10 * 1024)
  })

  it('restores document scroll styles exactly when the drawer closes', () => {
    const controller = readFileSync(join(assets, 'bargain.js'), 'utf8')
    expect(controller).toContain('l.html=document.documentElement.style.overflow')
    expect(controller).toContain('document.documentElement.style.overflow=l.html')
    expect(controller).toContain('window.scrollTo(0,l.y)')
  })
})

describe('accepted deal handoff', () => {
  it('follows an accepted deal to the checkout URL with the issued code', () => {
    const widget = readFileSync(join(process.cwd(), 'src', 'components', 'bargain', 'BargainWidget.tsx'), 'utf8')
    expect(widget).toContain('autoCheckoutRef')
    expect(widget).toContain('openCheckoutRef.current(purchaseUrl, true)')
    expect(widget).toContain("link.target = '_top'")
    expect(widget).toContain('href={purchaseUrl}')
  })
})

describe('BargainWidget compact chrome', () => {
  it('gives both tabs a 40px touch target and marks the private note for hiding', () => {
    const { container } = render(<BargainWidget {...baseProps} />)
    for (const name of ['Chat', 'Deal']) {
      const tab = screen.getByRole('button', { name }) as HTMLElement
      expect(parseInt(tab.style.minHeight, 10)).toBeGreaterThanOrEqual(40)
    }
    const css = Array.from(container.querySelectorAll('style'))
      .map((node) => node.textContent ?? '')
      .join('\n')
    expect(container.querySelector('.cg-private-note')).toBeTruthy()
    expect(css).toContain('.cartgain-bargain .cg-private-note { display: none }')
  })

  it('keeps a readable product strip in embedded mode and keeps the shopkeeper visible on small screens', () => {
    const { container } = render(<BargainWidget {...baseProps} />)
    const strip = container.querySelector('[data-cg-product-strip]')
    expect(strip?.textContent).toContain('Trail Runner')
    expect(strip?.textContent).toContain('999')
    const css = Array.from(container.querySelectorAll('style'))
      .map((node) => node.textContent ?? '')
      .join('\n')
    expect(css).toContain('@container cgwidget (max-width: 520px)')
    // On mobile the side rail is removed so the chat owns the full width; the
    // real desktop avatar is rendered in the header below the action buttons.
    expect(css).not.toContain('.cartgain-bargain .cg-conversation-shell > .cg-stage.cg-stage--side { display: none }')
    expect(css).not.toContain('.cartgain-bargain .cg-conversation-shell > .cg-stage.cg-stage--side { width: 150px; }')
    expect(css).toContain('.cartgain-bargain .cg-mobile-header-avatar')
    expect(css).toContain('width: 88px;')
    expect(css).toContain('height: 84px;')
    expect(css).toContain('.cartgain-bargain .cg-mobile-head-row')
    expect(css).toContain('--cg-kb-inset')
    expect(css).toContain('translateY(calc(-1 * var(--cg-kb-inset, 0px)))')
    expect(css).toContain('.cartgain-bargain.cg-keyboard-open .cg-composer-prompt')
    expect(css).toContain('.cartgain-bargain.cg-keyboard-open .cg-composer-helper')
    expect(css).toContain('.cg-product-strip { display: none }')
    expect(css).not.toContain('cg-mobile-shopkeeper')
  })

  it('centres a larger real avatar in the mobile header and lifts the panel above the keyboard', () => {
    const widget = readFileSync(join(process.cwd(), 'src', 'components', 'bargain', 'BargainWidget.tsx'), 'utf8')
    expect(widget).toContain("gridTemplateColumns: 'minmax(0,1fr) auto minmax(0,1fr)'")
    expect(widget).toContain('gap: 4')
    expect(widget).toContain('renderHeaderAvatar(84)')
    expect(widget).toContain("root.style.setProperty('--cg-kb-inset'")
    expect(widget).toContain('log.scrollTop = log.scrollHeight')
    expect(widget).toContain('dense={isCompact}')
    expect(widget).toContain("height: 'var(--cg-visible-height, 100%)'")
    expect(widget).toContain("transform: 'translateY(calc(-1 * var(--cg-kb-inset, 0px)))'")
  })

  it('keeps the conversation and composer visible without a suggestion panel', () => {
    render(<BargainWidget {...baseProps} />)
    expect(screen.getByRole('textbox', { name: /Ask about this product/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Tell me about this product' })).toBeNull()
    expect(screen.queryByRole('button', { name: /what is included/i })).toBeNull()
  })

  it('keeps the jump control in normal flow instead of overlapping the transcript', () => {
    const { container } = render(<BargainWidget {...baseProps} />)
    const html = container.innerHTML
    expect(html).not.toContain('-34px')
    const css = Array.from(container.querySelectorAll('style'))
      .map((node) => node.textContent ?? '')
      .join('\n')
    expect(css).not.toContain('margin: -34px')
  })
})
