/**
 * @jest-environment node
 */
import { NextRequest } from 'next/server'
import prisma from '@/lib/db'
import { GET } from '../route'

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    cart: { findUnique: jest.fn() },
    recoveryShortLink: { findUnique: jest.fn() },
    message: { findFirst: jest.fn(), update: jest.fn() },
    analytics: { upsert: jest.fn() },
  },
}))

const prismaMock = prisma as any

function request(url: string) {
  return new NextRequest(url)
}

function context(id: string) {
  return { params: { id } }
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_APP_URL = 'https://cart-gain.com'
  jest.clearAllMocks()
  prismaMock.recoveryShortLink.findUnique.mockResolvedValue(null)
  prismaMock.message.findFirst.mockResolvedValue(null)
})

describe('recovery redirect', () => {
  it('sends an unknown cart link to the app instead of a 404 cart page', async () => {
    prismaMock.cart.findUnique.mockResolvedValue(null)

    const response = await GET(request('https://cart-gain.com/r/missing?c=email&to=checkout'), context('missing'))

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('https://cart-gain.com/')
  })

  it('uses a saved variant permalink for checkout instead of an expirable token', async () => {
    prismaMock.cart.findUnique.mockResolvedValue({
      id: 'cart_1',
      cartId: 'stale_cart_token',
      recoveryUrlStatus: 'AVAILABLE',
      items: [{ variantId: 'gid://shopify/ProductVariant/12345', quantity: 2 }],
      store: { domain: 'shop.myshopify.com', platform: 'shopify' },
    })

    const response = await GET(request('https://cart-gain.com/r/cart_1?c=email&to=checkout&code=GAINABC123'), context('cart_1'))

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(
      'https://shop.myshopify.com/discount/GAINABC123?redirect=%2Fcart%2F12345%3A2'
    )
  })
})
