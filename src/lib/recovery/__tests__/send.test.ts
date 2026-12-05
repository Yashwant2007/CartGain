/**
 * @jest-environment node
 */
import { sendOptInConfirmation } from '../send'
import { sendEmail } from '@/lib/services/email'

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

beforeEach(() => {
  jest.clearAllMocks()
  emailMock.mockResolvedValue({ success: true, messageId: 'em-1' })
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
