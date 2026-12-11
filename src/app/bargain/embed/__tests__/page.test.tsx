/**
 * @jest-environment node
 */
import { renderToStaticMarkup } from 'react-dom/server'
import EmbedPage from '../page'
import prisma from '@/lib/db'
import { resolveActiveStoreIdByShopDomain } from '@/lib/stores/resolve-by-domain'

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    bargainConfig: { findUnique: jest.fn() },
    store: { findUnique: jest.fn() },
  },
}))
jest.mock('@/lib/stores/resolve-by-domain', () => ({
  resolveActiveStoreIdByShopDomain: jest.fn(),
}))

const prismaMock = prisma as unknown as {
  bargainConfig: { findUnique: jest.Mock }
  store: { findUnique: jest.Mock }
}
const resolveMock = resolveActiveStoreIdByShopDomain as jest.Mock

const SEARCH = {
  shop: 'acme.myshopify.com',
  product: 'gid://shopify/Product/1',
  price: '49.99',
  currency: 'USD',
  title: 'Trail%20Boots',
}

const WOO_SEARCH = {
  platform: 'woocommerce',
  storeId: 'woo-store-1',
  productId: '42',
  variationId: '42',
  price: '99.00',
  currency: 'USD',
  title: 'Woo%20Product',
}

beforeEach(() => {
  jest.clearAllMocks()
  resolveMock.mockResolvedValue('store-1')
})

it('announces an empty frame when the merchant disabled bargaining', async () => {
  prismaMock.bargainConfig.findUnique.mockResolvedValue({ enabled: false })
  const html = renderToStaticMarkup(await EmbedPage({ searchParams: SEARCH }))
  expect(html).toContain("type:'cg_empty'")
  expect(html).toContain('background: transparent !important')
  expect(html).not.toContain('cartgain-bargain')
})

it('renders the widget when bargaining is enabled', async () => {
  prismaMock.bargainConfig.findUnique.mockResolvedValue({ enabled: true, language: 'en' })
  const html = renderToStaticMarkup(await EmbedPage({ searchParams: SEARCH }))
  expect(html).not.toContain("type:'cg_empty'")
  expect(html).toContain('cg-premium-invite')
  expect(html).toContain('Make an offer')
})

it('renders the widget for WooCommerce storefront params', async () => {
  prismaMock.store.findUnique.mockResolvedValue({
    id: 'woo-store-1',
    isActive: true,
    platform: 'woocommerce',
    currency: 'USD',
  })
  prismaMock.bargainConfig.findUnique.mockResolvedValue({ enabled: true, language: 'en' })
  const html = renderToStaticMarkup(await EmbedPage({ searchParams: WOO_SEARCH }))
  expect(prismaMock.store.findUnique).toHaveBeenCalledWith({
    where: { id: 'woo-store-1' },
    select: { id: true, isActive: true, platform: true, currency: true },
  })
  expect(html).not.toContain("type:'cg_empty'")
  expect(html).toContain('cg-premium-invite')
  expect(html).toContain('Make an offer')
})

it('renders the widget for free products (price=0)', async () => {
  prismaMock.bargainConfig.findUnique.mockResolvedValue({ enabled: true, language: 'en' })
  const html = renderToStaticMarkup(await EmbedPage({ searchParams: { ...SEARCH, price: '0' } }))
  expect(html).not.toContain("type:'cg_empty'")
  expect(html).toContain('cg-premium-invite')
})

it('announces an empty frame when no active store is found for the shop domain', async () => {
  resolveMock.mockResolvedValue(null)
  prismaMock.bargainConfig.findUnique.mockResolvedValue({ enabled: true, language: 'en' })
  const html = renderToStaticMarkup(await EmbedPage({ searchParams: SEARCH }))
  expect(html).toContain("type:'cg_empty'")
  expect(html).toContain('background: transparent !important')
})

it('announces an empty frame when price is missing', async () => {
  prismaMock.bargainConfig.findUnique.mockResolvedValue({ enabled: true, language: 'en' })
  const { price: _, ...withoutPrice } = SEARCH
  const html = renderToStaticMarkup(await EmbedPage({ searchParams: withoutPrice }))
  expect(html).toContain("type:'cg_empty'")
})

it('announces an empty frame when price is negative', async () => {
  prismaMock.bargainConfig.findUnique.mockResolvedValue({ enabled: true, language: 'en' })
  const html = renderToStaticMarkup(await EmbedPage({ searchParams: { ...SEARCH, price: '-5' } }))
  expect(html).toContain("type:'cg_empty'")
})

it('announces an empty frame when product id is missing', async () => {
  prismaMock.bargainConfig.findUnique.mockResolvedValue({ enabled: true, language: 'en' })
  const { product: _, ...withoutProduct } = SEARCH
  const html = renderToStaticMarkup(await EmbedPage({ searchParams: withoutProduct }))
  expect(html).toContain("type:'cg_empty'")
})

it('returns debug diagnostics when widget is hidden', async () => {
  resolveMock.mockResolvedValue(null)
  prismaMock.bargainConfig.findUnique.mockResolvedValue({ enabled: true, language: 'en' })
  const html = renderToStaticMarkup(await EmbedPage({ searchParams: { ...SEARCH, debug: '1' } }))
  const json = JSON.parse(html.match(/<pre id="cg-debug">([\s\S]*?)<\/pre>/)?.[1] || '{}')
  expect(json.ok).toBe(false)
  expect(json.storeFound).toBe(false)
  expect(json.reasons).toContain('no active shopify store found for this domain (store not connected or domain mismatch)')
})

it('returns debug diagnostics with ok true when everything is valid', async () => {
  prismaMock.bargainConfig.findUnique.mockResolvedValue({ enabled: true, language: 'en' })
  const html = renderToStaticMarkup(await EmbedPage({ searchParams: { ...SEARCH, debug: '1' } }))
  const json = JSON.parse(html.match(/<pre id="cg-debug">([\s\S]*?)<\/pre>/)?.[1] || '{}')
  expect(json.ok).toBe(true)
  expect(json.storeFound).toBe(true)
  expect(json.bargainEnabled).toBe(true)
  expect(json.widgetUrl).toContain('/bargain/embed')
})

it('returns debug diagnostics when bargaining is disabled', async () => {
  prismaMock.bargainConfig.findUnique.mockResolvedValue({ enabled: false, language: 'en' })
  const html = renderToStaticMarkup(await EmbedPage({ searchParams: { ...SEARCH, debug: '1' } }))
  const json = JSON.parse(html.match(/<pre id="cg-debug">([\s\S]*?)<\/pre>/)?.[1] || '{}')
  expect(json.ok).toBe(false)
  expect(json.bargainEnabled).toBe(false)
  expect(json.reasons).toContain('bargaining disabled in BargainConfig')
})
