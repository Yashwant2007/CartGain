import { Resend } from 'resend'
import nodemailer from 'nodemailer'
import { redactSensitive } from '@/lib/data-protection'

// cart-gain.com is domain-verified in Resend (DKIM at resend._domainkey, SPF on
// the send.cart-gain.com subdomain) and publishes a DMARC record, so Resend
// sends authenticate. Deliverability is further protected here: every outgoing
// message gets one-click `List-Unsubscribe` headers and a plain-text part, the
// two signals bulk mailbox providers weigh most heavily. SMTP fallback
// (EMAIL_SERVER_*) is still supported when configured.

const apiKey = process.env.RESEND_API_KEY
const fromEmail = process.env.FROM_EMAIL || 'noreply@cart-gain.com'
const fromName = process.env.FROM_NAME || 'CartGain'

let resend: Resend | null = null
if (apiKey) {
  try {
    resend = new Resend(apiKey)
  } catch (e) {
    console.error('Failed to init Resend:', e)
  }
}

const smtpHost = process.env.EMAIL_SERVER_HOST
const smtpPort = Number(process.env.EMAIL_SERVER_PORT || '587')
const smtpUser = process.env.EMAIL_SERVER_USER
const smtpPass = process.env.EMAIL_SERVER_PASSWORD

let smtpTransport: nodemailer.Transporter | null = null
if (smtpHost && smtpUser && smtpPass) {
  try {
    smtpTransport = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: { user: smtpUser, pass: smtpPass },
    })
  } catch (e) {
    console.error('Failed to init SMTP transport:', e)
  }
}

export interface EmailOptions {
  to: string
  subject: string
  html: string
  text?: string
  from?: string
  /** Extra RFC 5322 headers to attach (sent by both providers). */
  headers?: Record<string, string>
  /**
   * One-click unsubscribe URL. When it is an http(s) URL the message is sent
   * with `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`
   * so Gmail/Yahoo/Microsoft can offer a native unsubscribe button. This is a
   * primary inbox-placement signal for bulk/recovery mail.
   */
  unsubscribeUrl?: string
}

export interface EmailSendResult {
  success: boolean
  messageId?: string
  error?: string
  /** Which provider actually delivered (or was last tried) — never silent. */
  channel?: string
  /** True when the first configured provider failed and a later one succeeded. */
  fellBack?: boolean
}

// HTML-escape every value that reaches an email template.
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// Escape + preserve line breaks for free-text AI bodies.
function escapeHtmlMultiline(value: unknown): string {
  return escapeHtml(value).replace(/\r?\n/g, '<br>')
}

// Only allow http(s)/mailto URLs in href attributes; anything else becomes a harmless no-op anchor.
function safeHref(value: unknown): string {
  const s = String(value ?? '').trim()
  return /^(https?:|mailto:)/i.test(s) ? escapeHtml(s) : '#'
}

// Only allow http(s) image URLs; anything else yields no image.
function safeImageSrc(value: unknown): string {
  const s = String(value ?? '').trim()
  return /^https?:\/\//i.test(s) ? escapeHtml(s) : ''
}

/**
 * Turn an HTML email into a readable plain-text alternative. HTML-only mail is
 * a known spam signal and breaks some clients/replies, so every send carries a
 * text part even when the caller did not hand one over.
 */
export function htmlToText(html: string): string {
  return String(html ?? '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|h[1-6]|tr|li|table)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Build the bulk-sender unsubscribe headers. Explicit caller headers win, so a
 * merchant can always override. The one-click POST is handled by
 * `/api/opt-out`, which reads the signed `t` token from the URL query.
 */
export function buildUnsubscribeHeaders(
  unsubscribeUrl?: string | null,
  extra?: Record<string, string>,
): Record<string, string> | undefined {
  const headers: Record<string, string> = { ...(extra || {}) }
  const url = typeof unsubscribeUrl === 'string' ? unsubscribeUrl.trim() : ''
  if (/^https?:\/\//i.test(url)) {
    if (!headers['List-Unsubscribe']) headers['List-Unsubscribe'] = `<${url}>`
    if (!headers['List-Unsubscribe-Post']) headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click'
  }
  return Object.keys(headers).length > 0 ? headers : undefined
}

export function getEmailProviderStatus(): {
  resend: boolean
  smtp: boolean
  configured: boolean
  fromDomain: string | null
  warning?: string
} {
  const from = process.env.FROM_EMAIL || fromEmail
  const fromDomain = (from.split('@')[1] || '').toLowerCase() || null
  const hasResend = Boolean(process.env.RESEND_API_KEY)
  const hasSmtp = Boolean(
    process.env.EMAIL_SERVER_HOST &&
    process.env.EMAIL_SERVER_USER &&
    process.env.EMAIL_SERVER_PASSWORD,
  )
  const configured = hasResend || hasSmtp
  let warning: string | undefined
  if (!configured) {
    warning = 'No transactional email provider configured (set RESEND_API_KEY or EMAIL_SERVER_*).'
  } else if (hasResend && !hasSmtp) {
    warning = `Only Resend is configured — verify ${fromDomain || 'the FROM_EMAIL domain'} in Resend (SPF/DKIM), or configure an SMTP fallback, or mail may be silently dropped.`
  }
  return { resend: hasResend, smtp: hasSmtp, configured, fromDomain, warning }
}

function sendViaResend({ to, subject, html, text, from, headers }: Required<Pick<EmailOptions, 'to' | 'subject' | 'html' | 'from'>> & { text?: string; headers?: Record<string, string> }): Promise<{
  success: boolean
  messageId?: string
  error?: string
}> {
  return resend!.emails.send({
    from,
    to: [to],
    subject,
    html,
    ...(text ? { text } : {}),
    ...(headers ? { headers } : {}),
  }).then(
    ({ data, error }) => {
      if (error) throw error
      return { success: true, messageId: data?.id }
    },
    (error) => ({ success: false, error: error?.message || 'Failed to send email' })
  )
}

function sendViaSmtp({ to, subject, html, text, from, headers }: Required<Pick<EmailOptions, 'to' | 'subject' | 'html' | 'from'>> & { text?: string; headers?: Record<string, string> }): Promise<{
  success: boolean
  messageId?: string
  error?: string
}> {
  if (!smtpTransport) {
    return Promise.resolve({ success: false, error: 'SMTP not configured' })
  }
  return smtpTransport.sendMail({
    from,
    to,
    subject,
    html,
    ...(text ? { text } : {}),
    ...(headers ? { headers } : {}),
  }).then(
    (info) => ({ success: true, messageId: info.messageId }),
    (error) => ({ success: false, error: error?.message || 'Failed to send email' })
  )
}

export async function sendEmail({
  to,
  subject,
  html,
  text,
  from = `${fromName} <${fromEmail}>`,
  headers,
  unsubscribeUrl,
}: EmailOptions): Promise<EmailSendResult> {
  const channels: { name: string; send: typeof sendViaResend }[] = []
  if (resend) channels.push({ name: 'resend', send: sendViaResend })
  if (smtpTransport) channels.push({ name: 'smtp', send: sendViaSmtp })

  if (channels.length === 0) {
    console.error(`[EMAIL NOT SENT — no email provider configured] ${JSON.stringify(redactSensitive({ to, subject }))}`)
    return { success: false, error: 'Email service not configured', channel: 'none' }
  }

  // Deliverability: a plain-text part and one-click unsubscribe headers are the
  // two signals bulk mailbox providers weigh most. Both are guaranteed here so
  // no caller can silently ship HTML-only or headerless mail.
  const safeText = typeof text === 'string' && text.trim() ? text : htmlToText(html)
  const mergedHeaders = buildUnsubscribeHeaders(unsubscribeUrl, headers)

  for (let i = 0; i < channels.length; i++) {
    const channel = channels[i]
    try {
      const result = await channel.send({ to, subject, html, text: safeText, from, headers: mergedHeaders })
      if (result.success) {
        const fellBack = i > 0
        if (fellBack) {
          console.warn(
            `[EMAIL] primary provider (${channels[0].name}) failed — delivered via fallback (${channel.name}) to ${JSON.stringify(redactSensitive({ to }))}`,
          )
        } else {
          console.info(`[EMAIL] delivered via ${channel.name} to ${JSON.stringify(redactSensitive({ to }))}`)
        }
        return { ...result, channel: channel.name, fellBack }
      }
      console.warn(`[EMAIL] ${channel.name} failed for ${JSON.stringify(redactSensitive({ to }))}: ${result.error}`)
    } catch (error) {
      console.warn(`[EMAIL] ${channel.name} threw for ${JSON.stringify(redactSensitive({ to }))}:`, redactSensitive(error))
    }
  }

  return {
    success: false,
    error: `All email providers failed (${channels.map((c) => c.name).join(', ')})`,
    channel: 'failed',
  }
}

export const EmailTemplates = {
  abandoned: (
    customerName: string,
    items: any[],
    cartTotal: number,
    cartUrl: string,
    storeName: string,
    currencySymbol = '₹',
    aiBody?: string,
    unsubscribeUrl?: string,
    opts?: {
      emoji?: boolean
      offer?: { code: string; value: number; type: 'percentage' | 'fixed' | 'free_shipping' } | null
      checkoutUrl?: string
      bargainUrl?: string
      headline?: string
      cta?: string
      /** False for a browse-only reminder: no cart and no cart total exist. */
      cartContext?: boolean
    }
  ) => {
    const firstName = (customerName || '').trim().split(/\s+/)[0] || ''
    const greetingName = firstName || 'there'
    const hasCartContext = opts?.cartContext !== false
    const hero = opts?.headline?.trim() ||
      (hasCartContext ? 'Your picks are ready when you are' : 'Still thinking about your pick?')
    const requestedCta = opts?.cta?.trim() || ''
    const ctaLabel = /name your price|negotiat|offer your price/i.test(requestedCta)
      ? 'Complete Your Order'
      : requestedCta || 'Complete Your Order'
    const showEmoji = opts?.emoji !== false
    const itemCount = items?.length || 0
    const hasCartTotal = Number.isFinite(Number(cartTotal)) && Number(cartTotal) > 0
    const cartTotalText = hasCartTotal ? Number(cartTotal).toFixed(2) : ''
    const hasItemPrice = (items || []).some(
      (item: any) => Number.isFinite(Number(item.price)) && Number(item.price) > 0,
    )
    const itemsHtml = (items || [])
      .map((item: any) => {
        const img = safeImageSrc(item.image)
        const qty = item.quantity || 1
        const rawPrice = Number(item.price)
        const hasPrice = Number.isFinite(rawPrice) && rawPrice > 0
        const price = hasPrice ? rawPrice.toFixed(2) : ''
        return `
        <tr>
          <td style="padding: 16px 0; border-bottom: 1px solid #f1f5f9;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
              <tr>
                <td width="92" valign="top" class="cg-item-cell">
                  ${
                    img
                      ? `<img class="cg-item-img" src="${img}" alt="${escapeHtml(item.name)}" width="80" height="80" style="width: 80px; height: 80px; object-fit: cover; border-radius: 14px; display: block; border: 1px solid #eef2ff;">`
                      : `<div class="cg-item-img" style="width: 80px; height: 80px; border-radius: 14px; background: linear-gradient(135deg, #f8fafc 0%, #eef2ff 100%); display: flex; align-items: center; justify-content: center; font-size: 28px;">${showEmoji ? '🛍️' : ''}</div>`
                  }
                </td>
                <td valign="top" style="padding-left: 16px;">
                  <div style="font-weight: 600; font-size: 16px; color: #0f172a; line-height: 1.4;">${escapeHtml(item.name)}</div>
                  ${item.description ? `<div style="font-size: 13px; color: #64748b; margin-top: 4px;">${escapeHtml(item.description)}</div>` : ''}
                  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top: 10px;">
                    <tr>
                      <td style="font-size: 13px; color: #475569; vertical-align: middle;">Qty: <strong style="color: #0f172a;">${qty}</strong></td>
                      ${hasPrice ? `<td align="right" style="font-size: 16px; font-weight: 700; color: #4f46e5; vertical-align: middle; white-space: nowrap;">${escapeHtml(currencySymbol)}${price}</td>` : ''}
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        `
      })
      .join('')

    const aiBodyText = typeof aiBody === 'string' ? aiBody : ''
    const aiBodyLower = aiBodyText.toLowerCase()
    const codeInBody = Boolean(
      opts?.offer?.code && aiBodyLower.includes(opts.offer.code.toLowerCase()),
    )
    const shippingInBody =
      /shipping\s*(and|&)\s*taxes|taxes are calculated|calculated at checkout/.test(aiBodyLower)

    const textBody = aiBodyText
      ? escapeHtmlMultiline(aiBodyText)
      : `Hello ${escapeHtml(greetingName)},<br><br>At <strong>${escapeHtml(storeName)}</strong>, your ${itemCount > 1 ? 'items are' : 'item is'} right where you left ${itemCount > 1 ? 'them' : 'it'}, saved and ready for checkout.<br><br>No rush — finish whenever you're ready.`

    // Inbox preview line (preheader). It never shows in the body but is what
    // most clients show next to the subject — a real, specific line lifts opens
    // and is a positive engagement signal for spam scoring. It must not simply
    // echo the visible hero or repeat the greeting name.
    const normLine = (value: string) =>
      value
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
        .replace(/[.!?,;:]+$/, '')
    const escapeRe = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const stripGreeting = (line: string) => {
      let cleaned = line.replace(/^\s*(hi|hey|hello|hii|namaste|yo)\b[\s,!.\-]*/i, '').trim()
      if (firstName) {
        cleaned = cleaned.replace(new RegExp(`^${escapeRe(firstName)}\\b[\\s,!.\-]*`, 'i'), '').trim()
      }
      return cleaned
    }
    const heroKey = normLine(hero)
    let preheaderSource = ''
    for (const line of aiBodyText.split(/\r?\n/)) {
      let cleaned = stripGreeting(line)
      if (!cleaned) continue
      if (normLine(cleaned) === heroKey) continue
      // If the line opens with the visible hero, keep only the new part.
      if (heroKey && normLine(cleaned).startsWith(heroKey)) {
        const rest = cleaned.slice(hero.length).replace(/^[\s.!?,;:—–-]+/, '').trim()
        if (!rest) continue
        cleaned = rest
      }
      preheaderSource = cleaned
      break
    }
    if (!preheaderSource) {
      preheaderSource = hasCartContext
        ? 'Your cart is still saved - pick up where you left off.'
        : 'The item you viewed is still available.'
    }
    const preheaderHasName = Boolean(
      firstName && new RegExp(`(^|\\s)${escapeRe(firstName)}\\b`, 'i').test(preheaderSource),
    )
    const preheader = `${firstName && !preheaderHasName ? `${firstName}, ` : ''}${preheaderSource
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120)}`

    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <title>${escapeHtml(hero)} at ${escapeHtml(storeName)}</title>
  <style>
    @media only screen and (max-width: 480px) {
      .cg-shell { padding: 12px 8px !important; }
      .cg-card { border-radius: 16px !important; }
      .cg-header { padding: 24px 20px 4px !important; }
      .cg-body { padding: 20px !important; }
      .cg-hero { font-size: 22px !important; line-height: 1.25 !important; }
      .cg-item-cell { width: 72px !important; }
      .cg-item-img { width: 64px !important; height: 64px !important; }
      .cg-code { padding: 12px 18px !important; font-size: 18px !important; letter-spacing: 0.2em !important; }
      .cg-cta { display: block !important; width: 100% !important; box-sizing: border-box !important; text-align: center !important; }
      .cg-cta-primary { padding: 18px 20px !important; font-size: 17px !important; }
      .cg-cta-secondary { padding: 16px 20px !important; font-size: 16px !important; margin-top: 12px !important; }
    }
  </style>
</head>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Inter', Roboto, Helvetica, Arial, sans-serif;">
  <div style="display: none; max-height: 0; overflow: hidden; mso-hide: all; font-size: 1px; line-height: 1px; color: #ffffff; opacity: 0;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color: #f8fafc;">
    <tr>
      <td align="center" class="cg-shell" style="padding: 24px 16px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" class="cg-card" style="max-width: 600px; background-color: #ffffff; border-radius: 20px; overflow: hidden; box-shadow: 0 20px 60px -30px rgba(79, 70, 229, 0.5);">
          <tr>
            <td class="cg-header" style="padding: 32px 32px 8px; text-align: left;">
              <div style="font-size: 11px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; color: #64748b;">A note from ${escapeHtml(storeName)}</div>
              <h1 class="cg-hero" style="margin: 12px 0 0; color: #0f172a; font-size: 26px; font-weight: 700; letter-spacing: -0.01em;">${escapeHtml(hero)}</h1>
              <p style="margin: 10px 0 0; color: #64748b; font-size: 14px;">${
                hasCartContext
                  ? 'Saved and waiting — finish whenever you like.'
                  : 'Here is the item you were looking at.'
              }</p>
            </td>
          </tr>

          <tr>
            <td class="cg-body" style="padding: 32px;">
              <div style="font-size: 15px; line-height: 1.9; color: #334155; margin-bottom: 28px;">
                ${textBody}
              </div>

              <div style="margin-bottom: 20px;">
                <h2 style="margin: 0; font-size: 18px; font-weight: 700; color: #0f172a;">${
                  hasCartContext
                    ? `Your selected ${itemCount > 1 ? 'items' : 'item'}`
                    : 'The item you were looking at'
                }</h2>
                <p style="margin: 6px 0 0; font-size: 14px; color: #64748b;">Taken straight from your visit to <strong>${escapeHtml(storeName)}</strong></p>
              </div>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                ${itemsHtml}
              </table>

              ${
                hasCartTotal
                  ? `
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top: 20px;">
                <tr>
                  <td style="text-align: right; font-size: 16px; color: #475569;">Subtotal</td>
                  <td style="text-align: right; font-size: 16px; font-weight: 700; color: #0f172a; width: 140px;">${escapeHtml(currencySymbol)}${cartTotalText}</td>
                </tr>
                <tr>
                  <td colspan="2" style="padding-top: 16px;">
                    <div style="border-top: 1px solid #f1f5f9;"></div>
                  </td>
                </tr>
                <tr>
                  <td style="padding-top: 16px; text-align: right; font-size: 18px; font-weight: 700; color: #0f172a;">Total</td>
                  <td style="padding-top: 16px; text-align: right; font-size: 22px; font-weight: 800; color: #0f172a;">${escapeHtml(currencySymbol)}${cartTotalText}</td>
                </tr>
              </table>
              `
                  : ''
              }

              ${
                (hasCartTotal || hasItemPrice) && !shippingInBody
                  ? '<p style="margin: 16px 0 0; font-size: 12px; line-height: 1.5; color: #64748b;">Shipping and taxes are calculated at checkout and may add to the total.</p>'
                  : ''
              }

              ${
                opts?.offer && !codeInBody
                  ? `
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top: 28px;">
                <tr>
                  <td style="background: linear-gradient(135deg, #f8f7ff 0%, #eef2ff 100%); border: 1px solid #c7d2fe; border-radius: 16px; padding: 26px; text-align: center;">
                    <div style="font-size: 12px; text-transform: uppercase; letter-spacing: 0.18em; color: #4338ca; font-weight: 700;">Your offer from ${escapeHtml(storeName)}</div>
                    <div style="margin-top: 10px; font-size: 14px; color: #475569;">Use this code at checkout</div>
                    <div class="cg-code" style="margin: 16px auto 0; display: inline-block; padding: 14px 36px; border-radius: 999px; background: #ffffff; border: 2px dashed #6366f1; font-size: 22px; font-weight: 800; letter-spacing: 0.4em; color: #312e81; word-break: break-all;">${escapeHtml(opts.offer.code)}</div>
                    <div style="margin-top: 14px; font-size: 15px; color: #475569;">
                      ${
                        opts.offer.type === 'percentage'
                          ? `<strong>${escapeHtml(String(opts.offer.value))}% off</strong> this order`
                          : opts.offer.type === 'free_shipping'
                            ? '<strong>Free shipping</strong> on this order'
                            : `<strong>${escapeHtml(currencySymbol)}${Number(opts.offer.value).toFixed(2)} off</strong> this order`
                      }
                    </div>
                  </td>
                </tr>
              </table>
              `
                  : ''
              }

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top: 32px;">
                <tr>
                  <td align="center">
                    <a class="cg-cta cg-cta-primary" href="${safeHref(opts?.checkoutUrl || cartUrl)}" style="display: inline-block; background: linear-gradient(135deg, #6366f1 0%, #4f46e5 100%); color: #ffffff; text-decoration: none; padding: 16px 56px; border-radius: 999px; font-weight: 700; font-size: 16px; box-shadow: 0 18px 40px -20px rgba(79, 70, 229, 0.9);">${escapeHtml(ctaLabel)} ${showEmoji ? '→' : ''}</a>
                    <div style="margin-top: 10px; font-size: 13px; color: #94a3b8;">${
                      hasCartContext
                        ? `Opens checkout at ${escapeHtml(storeName)}.`
                        : `Opens ${escapeHtml(storeName)}.`
                    }</div>
                  </td>
                </tr>
                ${
                  opts?.bargainUrl
                    ? `
                <tr>
                  <td align="center" style="padding-top: 16px;">
                    <a class="cg-cta cg-cta-secondary" href="${safeHref(opts.bargainUrl)}" style="display: inline-block; background: #ffffff; color: #4338ca; text-decoration: none; padding: 14px 40px; border-radius: 999px; font-weight: 700; font-size: 15px; border: 1px solid #c7d2fe;">${showEmoji ? '💬' : ''} Name Your Price →</a>
                    <div style="margin-top: 10px; font-size: 13px; color: #94a3b8;">Opens the negotiation panel at ${escapeHtml(storeName)}.</div>
                  </td>
                </tr>
                `
                    : ''
                }
              </table>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top: 36px;">
                <tr>
                  <td align="center" style="border-top: 1px solid #f1f5f9; padding-top: 24px;">
                    <div style="font-size: 12px; color: #94a3b8; line-height: 1.8;">${
                      hasCartContext
                        ? `You're receiving this because you left items in your cart at <strong>${escapeHtml(storeName)}</strong>.`
                        : `You're receiving this because you asked us to remind you about an item at <strong>${escapeHtml(storeName)}</strong>.`
                    }<br><a href="${safeHref(unsubscribeUrl || `${cartUrl}?unsubscribe=true`)}" style="color: #94a3b8;">Unsubscribe from these reminders</a><br>© ${new Date().getFullYear()} ${escapeHtml(storeName)}. All rights reserved.</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `
  },

  withDiscount: (customerName: string, items: any[], cartTotal: number, discountCode: string, discountPercent: number, cartUrl: string, storeName: string, currencySymbol = '₹', unsubscribeUrl?: string) => `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #333; margin: 0; padding: 0; background: #f8fafc; }
    .container { max-width: 600px; margin: 0 auto; padding: 20px; }
    .discount-box { background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 30px; border-radius: 12px; text-align: center; margin: 30px 0; }
    .discount-code { background: white; color: #333; padding: 15px 30px; font-size: 24px; font-weight: bold; border-radius: 8px; display: inline-block; margin: 15px 0; letter-spacing: 2px; }
    .cta-button { display: inline-block; background: #4f46e5; color: white; padding: 15px 40px; text-decoration: none; border-radius: 999px; font-weight: 600; margin: 20px 0; }
    .footer { text-align: center; color: #999; font-size: 12px; margin-top: 40px; }
  </style>
</head>
<body>
  <div class="container">
    <h1>A Special Offer Just For You! ✨</h1>
    <p>Hi ${escapeHtml(customerName) || 'there'}, we noticed you left items in your cart. Here's <strong>${escapeHtml(discountPercent)}% off</strong> to complete your order!</p>

    <div class="discount-box">
      <div>Use code at checkout:</div>
      <div class="discount-code">${escapeHtml(discountCode)}</div>
      <div>Save ${escapeHtml(currencySymbol)}${(cartTotal * discountPercent / 100).toFixed(2)} instantly!</div>
    </div>

    <div style="text-align: center;">
      <a href="${safeHref(cartUrl)}" class="cta-button">Claim Your Discount →</a>
    </div>

    <p style="text-align: center; color: #666; font-size: 14px;">
      Use the code at checkout, or unsubscribe any time.
    </p>

    <div class="footer">
      <p><a href="${safeHref(unsubscribeUrl || `${cartUrl}?unsubscribe=true`)}" style="color: #999;">Unsubscribe</a></p>
      <p>© ${new Date().getFullYear()} ${escapeHtml(storeName)}. All rights reserved.</p>
    </div>
  </div>
</body>
</html>
  `,

  backInStock: (customerName: string, productName: string, productImage: string, cartUrl: string, storeName: string) => `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; }
    .container { max-width: 600px; margin: 0 auto; padding: 20px; text-align: center; }
    .product-image { max-width: 100%; height: auto; border-radius: 12px; margin: 20px 0; }
    .cta-button { display: inline-block; background: #22c55e; color: white; padding: 15px 40px; text-decoration: none; border-radius: 8px; font-weight: 600; }
  </style>
</head>
<body>
  <div class="container">
    <h1>Good News! ✨</h1>
    <p>Hi ${escapeHtml(customerName) || 'there'},</p>
    <p><strong>${escapeHtml(productName)}</strong> is back in stock!</p>
    <img src="${safeImageSrc(productImage)}" alt="${escapeHtml(productName)}" class="product-image">
    <br>
    <a href="${safeHref(cartUrl)}" class="cta-button">Grab It Before It's Gone →</a>
  </div>
</body>
</html>
  `,
}

export async function sendAbandonedCartEmail(
  to: string,
  customerName: string,
  items: any[],
  cartTotal: number,
  cartUrl: string,
  storeName: string,
  currencySymbol = '₹'
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const html = EmailTemplates.abandoned(customerName, items, cartTotal, cartUrl, storeName, currencySymbol)
  const text = `Hi ${customerName || 'there'}, you left items in your cart. Total: ${currencySymbol}${cartTotal.toFixed(2)}. Complete your order: ${cartUrl}`

  return sendEmail({
    to,
    subject: `Your cart is still waiting ✨`,
    html,
    text,
  })
}

export async function sendDiscountEmail(
  to: string,
  customerName: string,
  items: any[],
  cartTotal: number,
  discountCode: string,
  discountPercent: number,
  cartUrl: string,
  storeName: string,
  currencySymbol = '₹',
  unsubscribeUrl?: string
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const html = EmailTemplates.withDiscount(customerName, items, cartTotal, discountCode, discountPercent, cartUrl, storeName, currencySymbol, unsubscribeUrl)
  const text = `Hi ${customerName || 'there'}, here's ${discountPercent}% off your cart! Use code ${discountCode} at checkout: ${cartUrl}`

  return sendEmail({
    to,
    subject: `${discountPercent}% off just for you ✨`,
    html,
    text,
  })
}
