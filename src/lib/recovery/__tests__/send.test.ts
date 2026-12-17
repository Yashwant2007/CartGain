/**
 * @jest-environment node
 */
import { sendOptInConfirmation, sendRecoveryReminder } from '../send'
import { sendEmail } from '@/lib/services/email'
import { sendWhatsAppMessage } from '@/lib/services/whatsapp'
import { decideWhatsAppMessage } from '@/lib/whatsapp/decision'

jest.mock('@/lib/db', () => ({
  __esModule: true,
  default: {
    recoveryReminder: { create: jest.fn() },
  },
}))

jest.mock('@/lib/services/email', () => ({
  ...jest.requireActual('@/lib/services/email'),
  sendEmail: jest.fn(),
}))

jest.mock('@/lib/services/whatsapp', () => ({
  sendWhatsAppMessage: jest.fn(async () => ({ success: true, messageId: 'wa-1' })),
  WhatsAppTemplates: { abandoned_cart: { name: 'cart_reminders', generateParams: jest.fn() } },
}))

jest.mock('@/lib/whatsapp/config', () => ({
  isWhatsAppConfigured: jest.fn(() => true),
  resolveWhatsAppUtilityTemplateName: jest.fn(() => 'utility'),
}))

jest.mock('@/lib/whatsapp/decision', () => ({
  decideWhatsAppMessage: jest.fn(),
}))

jest.mock('@/lib/recovery/journeys/service', () => ({
  canSendToIdentity: jest.fn(async () => ({ ok: true })),
}))

jest.mock('@/lib/conversation/recovery', () => ({
  composeRecoveryMessage: jest.fn(async () => null),
  singleLineMessage: jest.fn((value: string) => value),
  stripLeadingGreeting: jest.fn((value: string) => value),
}))

jest.mock('@/lib/recovery/short-links', () => ({
  getRecoveryShortLink: jest.fn(async () => null),
}))

jest.mock('@/lib/opt-out', () => ({
  buildOptOutUrl: jest.fn(() => 'https://cart-gain.com/optout?token=abc&sign=xyz'),
}))

const emailMock = sendEmail as jest.Mock
const whatsappMock = sendWhatsAppMessage as jest.Mock
const decisionMock = decideWhatsAppMessage as jest.Mock

beforeEach(() => {
  jest.clearAllMocks()
  emailMock.mockResolvedValue({ success: true, messageId: 'em-1' })
  whatsappMock.mockResolvedValue({ success: true, messageId: 'wa-1' })
  decisionMock.mockReturnValue({ action: { kind: 'send_template', templateName: 'cart_reminders' } })
})

describe('sendOptInConfirmation', () => {
  it('escapes the shopper name and the store name in the email body', async () => {
    const result = await sendOptInConfirmation({
      identity: {
        id: 'identity-1',
        name: '<script>alert(1)</script>',
        email: 'buyer@example.com',
        phone: '+919876543210',
        consentEmail: true,
        consentWhatsApp: true,
      },
      store: { id: 'store-1', name: '<img src=x onerror=alert(2)>', currency: 'INR' },
      channels: { email: true, whatsapp: false },
    })

    expect(result.ok).toBe(true)
    expect(emailMock).toHaveBeenCalledTimes(1)
    const html = emailMock.mock.calls[0][0].html as string
    // The dangerous markup must survive only in its escaped form.
    const amp = '&'
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).not.toContain('<img src=x')
    expect(html).not.toContain('alert(1)')
    expect(html).toContain(`${amp}lt;img src=x onerror=alert(2)${amp}gt;`)
  })

  it('sends nothing when no channel was consented', async () => {
    const result = await sendOptInConfirmation({
      identity: { id: 'identity-1', email: 'buyer@example.com', phone: '+919876543210' },
      store: { id: 'store-1', name: 'Acme', currency: 'INR' },
      channels: { email: false, whatsapp: false },
    })

    expect(result.ok).toBe(false)
    expect(result.channel).toBe('none')
    expect(emailMock).not.toHaveBeenCalled()
  })
})

describe('sendRecoveryReminder channel selection', () => {
  const identity = {
    id: 'identity-1',
    email: 'buyer@example.com',
    phone: '+919876543210',
    consentEmail: true,
    consentWhatsApp: true,
  }
  const store = {
    id: 'store-1',
    name: 'Acme',
    currency: 'INR',
    platform: 'shopify',
    domain: 'test.myshopify.com',
    isActive: true,
  }

  it('does not send WhatsApp when the shopper selected email only', async () => {
    const result = await sendRecoveryReminder({
      cartId: null,
      identity,
      store,
      cart: null,
      journeyId: null,
      channels: { email: true, whatsapp: false },
    })

    expect(result.ok).toBe(true)
    expect(result.emailSent).toBe(true)
    expect(result.whatsappSent).toBe(false)
    expect(emailMock).toHaveBeenCalledTimes(1)
    expect(whatsappMock).not.toHaveBeenCalled()
  })

  it('does not send email when the shopper selected WhatsApp only', async () => {
    const result = await sendRecoveryReminder({
      cartId: null,
      identity,
      store,
      cart: null,
      journeyId: null,
      channels: { email: false, whatsapp: true },
    })

    expect(result.ok).toBe(true)
    expect(result.emailSent).toBe(false)
    expect(result.whatsappSent).toBe(true)
    expect(emailMock).not.toHaveBeenCalled()
    expect(whatsappMock).toHaveBeenCalledTimes(1)
  })
})
