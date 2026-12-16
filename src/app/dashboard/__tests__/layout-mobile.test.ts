import { readFileSync } from 'fs'
import { join } from 'path'

const app = (...parts: string[]) => readFileSync(join(process.cwd(), 'src', 'app', 'dashboard', ...parts), 'utf8')

describe('dashboard mobile layout', () => {
  it('shows all six bottom navigation items without overlapping the sidebar', () => {
    const layout = app('layout.tsx')
    expect(layout).toContain('grid grid-cols-6 gap-1')
    expect(layout).toContain("name: 'Recipients', href: '/dashboard/recipients', icon: Users")
    expect(layout).toContain('z-[60]')
    expect(layout).toContain('z-[55]')
    expect(layout).toContain('fixed bottom-0 left-0 right-0 z-40')
  })

  it('stacks subscription banners on narrow screens and keeps desktop row layout', () => {
    const layout = app('layout.tsx')
    const stacked = layout.match(/flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-4/g) ?? []
    expect(stacked.length).toBe(4)
    expect(layout).toContain('w-full px-4 py-2 rounded-lg text-center text-xs font-medium sm:w-auto sm:whitespace-nowrap')
  })

  it('keeps every dashboard modal inside the visual viewport', () => {
    const files = [
      app('settings', 'page.tsx'),
      app('campaigns', 'page.tsx'),
      app('integrations', 'page.tsx'),
      app('carts', 'page.tsx'),
    ]
    for (const source of files) {
      expect(source).toContain('max-h-[calc(100dvh-2rem)]')
      expect(source).toContain('overflow-y-auto')
    }
    expect(app('settings', 'page.tsx')).toContain('z-[70]')
    expect(app('campaigns', 'page.tsx')).toContain('z-[70]')
    expect(app('integrations', 'page.tsx')).toContain('z-[70]')
    expect(app('carts', 'page.tsx')).toContain('z-[70]')
  })
})
