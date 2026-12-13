/**
 * @jest-environment node
 */
import { processRecoveryJourneys } from '../processRecoveryJourneys'
import prisma from '@/lib/db'
import { canSendToIdentity } from '@/lib/recovery/journeys/service'
import { sendEmail } from '@/lib/services/email'
import { sendWhatsAppMessage } from '@/lib/services/whatsapp'
import { loadStoreVoiceSettings } from '@/lib/conversation/store'
import { composeRecoveryMessage } from '@/lib/conversation/recovery'
import { buildOptOutUrl } from '@/lib/opt-out'
import { isWithinQuietHours } from '@/lib/conversation/variety'
import { resolveWhatsAppUtilityTemplateName } from '@/lib/whatsapp/config'

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    recoveryJourney: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    recoveryReminder: { findFirst: jest.fn(), create: jest.fn() },
    customerProductReminder: { findUnique: jest.fn() },
    cart: { findUnique: jest.fn() },
    customerIdentity: { findUnique: jest.fn() },
    store: { findUnique: jest.fn() },
  },
}))

jest.mock('@/lib/recovery/journeys/service', () => ({
  canSendToIdentity: jest.fn(async () => ({ ok: true })),
}))

jest.mock('@/lib/services/email', () => ({
  ...(jest.requireActual('@/lib/services/email') as any),
  sendEmail: jest.fn(),
}))
jest.mock('@/lib/services/whatsapp', () => ({
  ...(jest.requireActual('@/lib/services/whatsapp') as any),
  sendWhatsAppMessage: jest.fn(),
}))
jest.mock('@/lib/conversation/store', () => ({ loadStoreVoiceSettings: jest.fn() }))
jest.mock('@/lib/conversation/recovery', () => ({
  composeRecoveryMessage: jest.fn(async ({ channel }: any) => ({
    body: channel === 'email'
      ? 'Hi Priya! Your Sneaker is saved at Test Store. Finish it whenever you are ready.'
      : 'your Sneaker at Test Store is waiting 🛒 finish it whenever you like!',
    subject: channel === 'email' ? 'Your Sneaker is waiting ✨' : undefined,
    headline: channel === 'email' ? 'Your Sneaker is waiting 🛒' : undefined,
    cta: channel === 'email' ? 'Finish Checkout' : undefined,
    source: 'fallback',
    promptVersion: 'test',
    variant: 'test',
    issues: [],
  })),
  singleLineMessage: (value: string) => value.replace(/\s+/g, ' ').trim(),
  stripLeadingGreeting: (value: string) => value.replace(/^Hi\s+[^\s]+\s*[!,.]\s*/i, ''),
}))
jest.mock('@/lib/recovery/short-links', () => ({ getRecoveryShortLink: jest.fn(async () => null) }))
jest.mock('@/lib/opt-out', () => ({ buildOptOutUrl: jest.fn(() => 'https://cart-gain.com/opt-out?token=t') }))
jest.mock('@/lib/conversation/variety', () => ({ isWithinQuietHours: jest.fn(() => false) }))
jest.mock('@/lib/whatsapp/config', () => ({
  isWhatsAppConfigured: jest.fn(() => true),
  resolveWhatsAppPhoneNumberId: jest.fn(() => '1234567890'),
  resolveWhatsAppUtilityTemplateName: jest.fn(() => undefined),
}))

const prismaMock = prisma as any
const gateMock = canSendToIdentity as jest.Mock
const emailMock = sendEmail as jest.Mock
const whatsappMock = sendWhatsAppMessage as jest.Mock
const voiceMock = loadStoreVoiceSettings as jest.Mock
const composeMock = composeRecoveryMessage as jest.Mock
const optOutMock = buildOptOutUrl as jest.Mock
const quietMock = isWithinQuietHours as jest.Mock
const utilityTemplateMock = resolveWhatsAppUtilityTemplateName as jest.Mock

function journey(over: Record<string, any> = {}) {
  return {
    id: 'journey-1',
    storeId: 'store-1',
    cartId: null,
    customerIdentityId: 'identity-1',
    status: 'SCHEDULED',
    scheduledFor: new Date('2026-10-28T09:00:00Z'),
    createdAt: new Date(),
    priority: 0,
    metadata: {},
    store: {
      id: 'store-1',
      name: 'Test Store',
      domain: 'test-store.myshopify.com',
      isActive: true,
    },
    ...over,
  }
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_APP_URL = 'https://cart-gain.com'
  jest.clearAllMocks()
  prismaMock.recoveryJourney.findMany.mockResolvedValue([journey()])
  prismaMock.recoveryJourney.findUnique.mockResolvedValue({ id: 'journey-1', status: 'SCHEDULED' })
  prismaMock.recoveryJourney.update.mockResolvedValue({})
  prismaMock.recoveryJourney.updateMany.mockResolvedValue({ count: 1 })
  prismaMock.recoveryReminder.create.mockResolvedValue({})
  prismaMock.recoveryReminder.findFirst.mockResolvedValue(null)
  prismaMock.customerProductReminder.findUnique.mockResolvedValue(null)
  prismaMock.cart.findUnique.mockResolvedValue(null)
  prismaMock.customerIdentity.findUnique.mockResolvedValue({
    id: 'identity-1',
    email: 'buyer@example.com',
    phone: null,
    name: 'Priya Sharma',
    consentEmail: true,
    consentWhatsApp: false,
    consentSms: false,
    suppressed: false,
    optedOutAt: null,
  })
  prismaMock.store.findUnique.mockResolvedValue({
    id: 'store-1',
    name: 'Test Store',
    domain: 'test-store.myshopify.com',
    isActive: true,
  })
  gateMock.mockResolvedValue({ ok: true })
  emailMock.mockResolvedValue({ success: true, messageId: 'email-1' })
  whatsappMock.mockResolvedValue({ success: false })
  voiceMock.mockResolvedValue(null)
  optOutMock.mockReturnValue('https://cart-gain.com/opt-out?token=t')
  quietMock.mockReturnValue(false)
  utilityTemplateMock.mockReturnValue(undefined)
})

describe('processRecoveryJourneys', () => {
  it('sends a product-aware email to the storefront product with a valid opt-out link', async () => {
    prismaMock.recoveryJourney.findMany.mockResolvedValue([
      journey({
        metadata: {
          productTitle: 'Sneaker',
          productUrl: 'https://test-store.myshopify.com/products/sneaker',
          productImage: 'https://cdn.shopify.com/sneaker.jpg',
        },
      }),
    ])

    const result = await processRecoveryJourneys()

    expect(result).toEqual({ sent: 1, failed: 0, suppressed: 0, processed: 1 })
    expect(emailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'buyer@example.com',
        subject: 'Your Sneaker is waiting ✨',
        html: expect.stringContaining('https://test-store.myshopify.com/products/sneaker'),
      }),
    )
    expect(emailMock.mock.calls[0][0].html).toContain('https://cart-gain.com/opt-out?token=t')
    expect(optOutMock).toHaveBeenCalledWith('https://cart-gain.com', {
      storeId: 'store-1',
      email: 'buyer@example.com',
    })
    expect(prismaMock.recoveryReminder.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        journeyId: 'journey-1',
        channel: 'email',
        status: 'sent',
        providerId: 'email-1',
      }),
    })
    expect(prismaMock.recoveryJourney.update).toHaveBeenCalledWith({
      where: { id: 'journey-1' },
      data: expect.objectContaining({ status: 'SENT', reasonCode: null }),
    })
  })

  it('adds tracked checkout and bargain CTAs when a real cart exists', async () => {
    prismaMock.recoveryJourney.findMany.mockResolvedValue([
      journey({
        cartId: 'cart-1',
        metadata: {
          productTitle: 'Sneaker',
          productUrl: 'https://test-store.myshopify.com/products/sneaker',
          productImage: 'https://cdn.shopify.com/sneaker.jpg',
        },
      }),
    ])
    prismaMock.cart.findUnique.mockResolvedValue({
      id: 'cart-1',
      cartId: 'shopify-cart-token',
      items: [{ title: 'Sneaker', price: 100, quantity: 1, image: 'https://cdn.shopify.com/sneaker.jpg' }],
      totalValue: 100,
      currency: 'USD',
      platform: 'shopify',
      recoveryUrlStatus: 'AVAILABLE',
      isRecovered: false,
      convertedAt: null,
      platformStatus: 'abandoned',
      recoveredCart: null,
    })

    const result = await processRecoveryJourneys()

    expect(result.sent).toBe(1)
    const html = emailMock.mock.calls[0][0].html
    expect(html).toContain('https://cart-gain.com/r/cart-1?c=email&amp;to=checkout')
    expect(html).toContain('https://cart-gain.com/r/cart-1?c=email&amp;to=bargain')
    expect(html).toContain('Name Your Price')
    expect(html).toContain('>Complete Your Order →</a>')
    expect(html).toContain('src="https://cdn.shopify.com/sneaker.jpg"')
  })

  it('builds a direct bargain link and product CTA for a browse-only journey', async () => {
    prismaMock.recoveryJourney.findMany.mockResolvedValue([
      journey({
        productId: 'gid://shopify/Product/1',
        metadata: {
          productTitle: 'Sneaker',
          productUrl: 'https://test-store.myshopify.com/products/sneaker',
          productImage: 'https://cdn.shopify.com/sneaker.jpg',
          productPrice: 1499,
          variantId: 'gid://shopify/ProductVariant/2',
          currency: 'INR',
        },
      }),
    ])

    const result = await processRecoveryJourneys()

    expect(result.sent).toBe(1)
    const html = emailMock.mock.calls[0][0].html
    expect(html).toContain('/bargain/embed?mode=item')
    expect(html).toContain('price=1499')
    expect(html).toContain('currency=INR')
    expect(html).toContain('shop=test-store.myshopify.com')
    expect(html).toContain('variant=gid%3A%2F%2Fshopify%2FProductVariant%2F2')
    expect(html).toContain('>Complete Your Order →</a>')
    expect(html).toContain('asked us to remind you')
    expect(html).not.toContain('left items in your cart')
    expect(html).not.toContain('0.00')
  })

  it('renders a WooCommerce item image stored as imageUrl', async () => {
    prismaMock.recoveryJourney.findMany.mockResolvedValue([
      journey({
        cartId: 'cart-1',
        store: {
          id: 'store-1',
          name: 'Woo Store',
          domain: 'woo-test.cart-gain.com',
          isActive: true,
          platform: 'woocommerce',
        },
      }),
    ])
    prismaMock.cart.findUnique.mockResolvedValue({
      id: 'cart-1',
      cartId: 'woo-cart-token',
      items: [
        { name: 'StreetMode oversized t-shirt', price: 499, quantity: 1, imageUrl: 'https://woo.example/tee.jpg' },
      ],
      totalValue: 499,
      currency: 'INR',
      platform: 'woocommerce',
      recoveryUrlStatus: 'AVAILABLE',
      isRecovered: false,
      convertedAt: null,
      platformStatus: 'abandoned',
      recoveredCart: null,
    })

    const result = await processRecoveryJourneys()

    expect(result.sent).toBe(1)
    const html = emailMock.mock.calls[0][0].html
    expect(html).toContain('src="https://woo.example/tee.jpg"')
    expect(html).toContain('left items in your cart')
  })

  it('falls back to the storefront cart instead of a broken platform link', async () => {
    const result = await processRecoveryJourneys()

    expect(result.sent).toBe(1)
    expect(emailMock.mock.calls[0][0].html).toContain('https://test-store.myshopify.com/cart')
    expect(emailMock.mock.calls[0][0].html).not.toContain('cart-gain.com/cart/')
  })

  it('uses WhatsApp with the product image when WhatsApp consent exists', async () => {
    prismaMock.customerIdentity.findUnique.mockResolvedValue({
      id: 'identity-1',
      email: 'buyer@example.com',
      phone: '+919999999999',
      name: 'Priya',
      consentEmail: true,
      consentWhatsApp: true,
      consentSms: false,
      suppressed: false,
      optedOutAt: null,
    })
    prismaMock.cart.findUnique.mockResolvedValue({
      id: 'cart-1',
      cartId: 'shopify-cart-token',
      items: [{ title: 'Sneaker', price: 100, quantity: 1, image: 'https://cdn.shopify.com/sneaker.jpg' }],
      totalValue: 100,
      currency: 'USD',
      platform: 'shopify',
      recoveryUrlStatus: 'AVAILABLE',
      isRecovered: false,
      convertedAt: null,
      platformStatus: 'abandoned',
      recoveredCart: null,
    })
    prismaMock.recoveryJourney.findMany.mockResolvedValue([
      journey({
        cartId: 'cart-1',
        metadata: {
          productTitle: 'Sneaker',
          productUrl: 'https://test-store.myshopify.com/products/sneaker',
          productImage: 'https://cdn.shopify.com/sneaker.jpg',
        },
      }),
    ])
    whatsappMock.mockResolvedValue({ success: true, messageId: 'wamid.1' })

    const result = await processRecoveryJourneys()

    expect(result.sent).toBe(1)
    expect(whatsappMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '+919999999999',
        templateParams: expect.objectContaining({
          header: expect.objectContaining({ imageUrl: 'https://cdn.shopify.com/sneaker.jpg' }),
        }),
      }),
    )
    const whatsappBody = whatsappMock.mock.calls[0][0].templateParams.body[2] as string
    expect(whatsappBody).toContain('?c=whatsapp&to=checkout')
    expect(whatsappBody).toContain('?c=whatsapp&to=bargain')
    expect(emailMock).not.toHaveBeenCalled()
  })

  it('uses the utility template when no inbound message exists', async () => {
    utilityTemplateMock.mockReturnValue('cart_activity_utility')
    prismaMock.customerIdentity.findUnique.mockResolvedValue({
      id: 'identity-1',
      email: 'buyer@example.com',
      phone: '+919999999999',
      name: 'Priya',
      consentEmail: true,
      consentWhatsApp: true,
      consentSms: false,
      suppressed: false,
      optedOutAt: null,
      lastInboundAt: null,
    })
    whatsappMock.mockResolvedValue({ success: true, messageId: 'wamid.2' })

    await processRecoveryJourneys()

    expect(whatsappMock).toHaveBeenCalledWith(
      expect.objectContaining({ templateName: 'cart_activity_utility' }),
    )
    expect(emailMock).not.toHaveBeenCalled()
  })

  it('reschedules during quiet hours instead of sending', async () => {
    voiceMock.mockResolvedValue({ quietHoursStart: 21, quietHoursEnd: 8 })
    quietMock.mockReturnValue(true)

    const result = await processRecoveryJourneys()

    expect(result.sent).toBe(0)
    expect(emailMock).not.toHaveBeenCalled()
    expect(prismaMock.recoveryJourney.update).toHaveBeenCalledWith({
      where: { id: 'journey-1' },
      data: expect.objectContaining({ status: 'SCHEDULED' }),
    })
  })

  it('fails without sending when email consent is missing', async () => {
    gateMock.mockImplementation(async (_identity: any, channel?: string) =>
      channel === 'email' ? { ok: false, reason: 'no_email_consent' } : { ok: true },
    )

    const result = await processRecoveryJourneys()

    expect(result).toEqual({ sent: 0, failed: 1, suppressed: 0, processed: 1 })
    expect(emailMock).not.toHaveBeenCalled()
  })

  it('does not enqueue/send for a converted or purchased cart', async () => {
    prismaMock.recoveryJourney.findMany.mockResolvedValue([journey({ cartId: 'cart-1' })])
    prismaMock.cart.findUnique.mockResolvedValue({
      id: 'cart-1',
      isRecovered: false,
      convertedAt: new Date('2026-11-28T00:00:00Z'),
      platformStatus: 'purchased',
      recoveredCart: null,
    })

    const result = await processRecoveryJourneys()

    expect(result).toEqual({ sent: 0, failed: 0, suppressed: 1, processed: 1 })
    expect(emailMock).not.toHaveBeenCalled()
    expect(whatsappMock).not.toHaveBeenCalled()
    expect(prismaMock.recoveryJourney.update).toHaveBeenCalledWith({
      where: { id: 'journey-1' },
      data: expect.objectContaining({ status: 'CONVERTED', reasonCode: 'already_converted' }),
    })
  })

  it('does not enqueue/send when identity is opted out or suppressed', async () => {
    gateMock.mockResolvedValue({ ok: false, reason: 'opted_out' })

    const result = await processRecoveryJourneys()

    expect(result).toEqual({ sent: 0, failed: 0, suppressed: 1, processed: 1 })
    expect(emailMock).not.toHaveBeenCalled()
    expect(whatsappMock).not.toHaveBeenCalled()
    expect(prismaMock.recoveryJourney.update).toHaveBeenCalledWith({
      where: { id: 'journey-1' },
      data: { status: 'SUPPRESSED', reasonCode: 'opted_out' },
    })
  })

  it('skips a journey another process already claimed instead of double-sending', async () => {
    prismaMock.recoveryJourney.updateMany.mockResolvedValue({ count: 0 })

    const result = await processRecoveryJourneys()

    expect(result).toEqual({ sent: 0, failed: 0, suppressed: 1, processed: 1 })
    expect(emailMock).not.toHaveBeenCalled()
    expect(whatsappMock).not.toHaveBeenCalled()
    expect(prismaMock.recoveryReminder.create).not.toHaveBeenCalled()
  })
})
