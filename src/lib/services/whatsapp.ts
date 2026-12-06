import { sanitizeTemplateText } from '@/lib/whatsapp/template'
import { resolveWhatsAppAccessToken, resolveWhatsAppPhoneNumberId } from '@/lib/whatsapp/config'

export interface WhatsAppTemplateParams {
  header?: { type: 'image'; imageUrl: string } | { type: 'text'; text: string }
  body?: string[]
  footer?: string
  buttons?: Array<{ type: 'url' | 'quick_reply'; text: string; url?: string }>
}

export interface WhatsAppMessageOptions {
  to: string
  content?: string
  mediaUrl?: string
  templateName?: string
  templateParams?: WhatsAppTemplateParams
  /** Template language code approved in Meta (defaults to WHATSAPP_TEMPLATE_LANG or 'en'). */
  templateLanguage?: string
}

export interface WhatsAppSendResult {
  success: boolean
  messageId?: string
  error?: string
  /** Meta diagnostics, surfaced by the authenticated test endpoint. */
  errorCode?: number
  errorSubcode?: number
  errorDetails?: string
  traceId?: string
  /** Raw parsed Meta response - only returned to the test route. */
  providerResponse?: unknown
  /** True when the Graph request itself timed out (not a Meta rejection). */
  timedOut?: boolean
  /** The payload shape Meta accepted, when a template was sent. */
  acceptedShape?: string
}

export function whatsappSendTimeoutMs(): number {
  const raw = Number(process.env.WHATSAPP_SEND_TIMEOUT_MS || '')
  if (!Number.isFinite(raw) || raw <= 0) return 30000
  return Math.min(60000, Math.max(5000, raw))
}

/**
 * Total time the template-shape negotiation may take for ONE message. The
 * sender tries a few payload shapes until Meta accepts one, so the budget
 * keeps a single send well inside a serverless request.
 */
export function whatsappSendBudgetMs(): number {
  const raw = Number(process.env.WHATSAPP_SEND_BUDGET_MS || '')
  if (!Number.isFinite(raw) || raw <= 0) return 45000
  return Math.min(60000, Math.max(10000, raw))
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

type TemplateShape = {
  header: boolean
  button: boolean
  bodyCount: number
  named: boolean
}

function templateComponents(
  templateParams: WhatsAppTemplateParams | undefined,
  shape: TemplateShape,
  paramNames: string[],
): any[] {
  const components: any[] = []

  if (shape.header && templateParams?.header) {
    const headerParam: any = { type: 'header' }
    if (templateParams.header.type === 'image') {
      headerParam.parameters = [
        { type: 'image', image: { link: templateParams.header.imageUrl } },
      ]
    } else {
      headerParam.parameters = [
        { type: 'text', text: sanitizeTemplateText(templateParams.header.text, 60) },
      ]
    }
    components.push(headerParam)
  }

  const bodyValues = templateParams?.body || []
  const bodyCount = Math.max(0, Math.min(shape.bodyCount, bodyValues.length))
  if (bodyCount > 0) {
    components.push({
      type: 'body',
      parameters: bodyValues.slice(0, bodyCount).map((param, index) => ({
        type: 'text',
        ...(shape.named ? { parameter_name: paramNames[index] || `param${index + 1}` } : {}),
        text: sanitizeTemplateText(param),
      })),
    })
  }

  if (shape.button && templateParams?.buttons?.length) {
    templateParams.buttons.forEach((btn, idx) => {
      components.push({
        type: 'button',
        sub_type: btn.type === 'url' ? 'url' : 'quick_reply',
        index: idx,
        parameters: btn.type === 'url'
          ? [{ type: 'text', text: sanitizeTemplateText(btn.url || '', 2000) }]
          : [{ type: 'payload', payload: sanitizeTemplateText(btn.text, 256) }],
      })
    })
  }

  return components
}

function templateShapeCandidates(
  templateParams: WhatsAppTemplateParams | undefined,
  envNamed: boolean,
): Array<{ shape: TemplateShape; label: string }> {
  const bodyValues = templateParams?.body || []
  const full = bodyValues.length
  // The parameter COUNT is the most common mismatch ("Number of parameters does
  // not match the expected number of params"), so every count from the full
  // set down to none is tried, and the configured format is tried first for
  // each count.
  const counts: number[] = []
  for (let count = full; count >= 0; count--) counts.push(count)
  const formats = envNamed ? [true, false] : [false, true]
  const componentShapes: Array<{ header: boolean; button: boolean; label: string }> = [
    { header: true, button: true, label: 'header+button' },
    { header: true, button: false, label: 'header' },
    { header: false, button: true, label: 'button' },
    { header: false, button: false, label: 'body-only' },
  ]
  const candidates: Array<{ shape: TemplateShape; label: string }> = []
  for (const bodyCount of counts) {
    for (const named of formats) {
      for (const component of componentShapes) {
        candidates.push({
          shape: { header: component.header, button: component.button, bodyCount, named },
          label: `${component.label}/body=${bodyCount}/${named ? 'named' : 'positional'}`,
        })
      }
    }
  }
  return candidates
}

/** Hard ceiling on Meta calls for one template send (the budget is the other bound). */
const MAX_TEMPLATE_ATTEMPTS = 24

function isTemplateShapeError(code: number | undefined): boolean {
  return (
    code === 132000 ||
    code === 131008 ||
    code === 132012 ||
    code === 132001 ||
    code === 132018 ||
    code === 132005
  )
}

/**
 * Pick the next payload shape to try after Meta rejected one.
 *
 * Meta's error text names the mismatch ("Number of parameters does not match
 * the expected number of params", "…header…", "…button…"), so the next
 * candidate fixes exactly that: one fewer body parameter, or the header
 * dropped, or the button dropped. Without this the sender would walk the whole
 * candidate list and burn the budget before reaching the right shape.
 */
function nextTemplateCandidate(
  candidates: Array<{ shape: TemplateShape; label: string }>,
  current: { shape: TemplateShape; label: string },
  errorMessage: string,
): number {
  const currentIndex = candidates.findIndex((candidate) => candidate.label === current.label)
  if (currentIndex === -1) return currentIndex + 1
  const message = errorMessage.toLowerCase()
  const shape = current.shape

  const find = (predicate: (candidate: (typeof candidates)[number]) => boolean): number => {
    for (let i = currentIndex + 1; i < candidates.length; i++) {
      if (predicate(candidates[i])) return i
    }
    return currentIndex + 1
  }

  if (/number of parameters|expected number of params|param(?:eter)? count|too many parameters|not enough parameters/i.test(message)) {
    return find(
      (candidate) =>
        candidate.shape.named === shape.named &&
        candidate.shape.header === shape.header &&
        candidate.shape.button === shape.button &&
        candidate.shape.bodyCount < shape.bodyCount,
    )
  }
  if (/issue with the parameters|parameter_name|parameter name|parameter format/i.test(message)) {
    // The parameter NAMES do not fit this template: the same values sent
    // positionally are the next thing to try.
    return find(
      (candidate) =>
        candidate.shape.named !== shape.named &&
        candidate.shape.bodyCount === shape.bodyCount &&
        candidate.shape.header === shape.header &&
        candidate.shape.button === shape.button,
    )
  }
  if (/header|image/.test(message)) {
    return find(
      (candidate) =>
        candidate.shape.named === shape.named &&
        candidate.shape.bodyCount === shape.bodyCount &&
        candidate.shape.button === shape.button &&
        !candidate.shape.header,
    )
  }
  if (/button/.test(message)) {
    return find(
      (candidate) =>
        candidate.shape.named === shape.named &&
        candidate.shape.bodyCount === shape.bodyCount &&
        candidate.shape.header === shape.header &&
        !candidate.shape.button,
    )
  }
  return currentIndex + 1
}

export async function sendWhatsAppMessage({
  to,
  content,
  mediaUrl,
  templateName,
  templateParams,
  templateLanguage,
}: WhatsAppMessageOptions): Promise<WhatsAppSendResult> {
  // Vercel/env files often keep the quotes or a trailing newline; both make
  // the Graph call fail with a cryptic (#100)/OAuth error.
  const cleanEnv = (value: string | undefined): string =>
    (value || '').replace(/^\s*["']|["']\s*$/g, '').trim()
  const phoneNumberId = cleanEnv(resolveWhatsAppPhoneNumberId())
  const accessToken = cleanEnv(resolveWhatsAppAccessToken()).replace(/^Bearer\s+/i, '')

  if (!phoneNumberId || !accessToken) {
    console.warn('WhatsApp not configured — set WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_BUSINESS_TOKEN')
    return { success: false, error: 'WhatsApp not configured' }
  }

  try {
    const formattedTo = formatWhatsAppPhone(to)
    const body: any = {
      messaging_product: 'whatsapp',
      to: formattedTo,
    }

    if (templateName) {
      body.type = 'template'
      const paramNames = (process.env.WHATSAPP_TEMPLATE_PARAM_NAMES || 'name,body,discount')
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean)
      const envNamed =
        (process.env.WHATSAPP_TEMPLATE_PARAM_FORMAT || '').trim().toLowerCase() === 'named'
      const language = templateLanguage || process.env.WHATSAPP_TEMPLATE_LANG || 'en'

      const graphVersion = process.env.WHATSAPP_API_VERSION || 'v22.0'
      const timeoutMs = whatsappSendTimeoutMs()
      const endpoint = `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`

      const post = async (payload: any): Promise<{
        ok: boolean
        json: any
        error?: string
        timedOut?: boolean
      }> => {
        try {
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(timeoutMs),
          })
          const json = await response.json().catch(() => ({}))
          return { ok: response.ok, json }
        } catch (error: any) {
          const message = String(error?.message || error)
          const timedOut =
            error?.name === 'TimeoutError' || /aborted due to timeout|timed out/i.test(message)
          return {
            ok: false,
            json: {},
            error: timedOut
              ? `WhatsApp request timed out after ${timeoutMs}ms`
              : `WhatsApp request failed: ${message}`,
            timedOut,
          }
        }
      }

      const candidates = templateShapeCandidates(templateParams, envNamed)
      const budgetMs = whatsappSendBudgetMs()
      const startedAt = Date.now()
      let attempt: Awaited<ReturnType<typeof post>> | null = null
      let acceptedShape: string | undefined
      let lastError: string | undefined
      let attempts = 0

      let index = 0
      while (index < candidates.length) {
        if (Date.now() - startedAt > budgetMs) break
        if (attempts >= MAX_TEMPLATE_ATTEMPTS) break
        const candidate = candidates[index]
        attempts += 1
        const payload = {
          ...body,
          template: {
            name: templateName,
            language: { code: language },
            components: templateComponents(templateParams, candidate.shape, paramNames),
          },
        }
        attempt = await post(payload)
        if (attempt.ok) {
          acceptedShape = candidate.label
          break
        }
        lastError = attempt.error || attempt.json?.error?.message || 'Failed to send WhatsApp message'

        if (attempt.timedOut) {
          // One retry for a hung request, but never past the total budget.
          if (Date.now() - startedAt + timeoutMs > budgetMs) break
          attempt = await post(payload)
          if (attempt.ok) {
            acceptedShape = candidate.label
            break
          }
          lastError = attempt.error || lastError
          break
        }

        const code = attempt.json?.error?.code
        const errorMessage = String(attempt.json?.error?.message || '')

        const imageProblem =
          code === 131053 || code === 132012 || /header|image/i.test(errorMessage)
        const headerComponent = payload.template.components.find((c: any) => c.type === 'header')
        const currentImage = headerComponent?.parameters?.[0]?.image?.link
        const fallbackImage =
          process.env.WHATSAPP_TEMPLATE_HEADER_IMAGE_URL || 'https://cart-gain.com/logo.png'
        if (imageProblem && currentImage && currentImage !== fallbackImage) {
          headerComponent.parameters[0].image.link = fallbackImage
          const imageAttempt = await post(payload)
          if (imageAttempt.ok) {
            acceptedShape = `${candidate.label}/fallback-image`
            attempt = imageAttempt
            break
          }
          attempt = imageAttempt
          lastError =
            imageAttempt.error || imageAttempt.json?.error?.message || lastError
          index += 1
          continue
        }

        if (code === 132001) {
          const enPayload = {
            ...payload,
            template: { ...payload.template, language: { code: 'en_US' } },
          }
          const languageAttempt = await post(enPayload)
          if (languageAttempt.ok) {
            acceptedShape = `${candidate.label}/en_US`
            attempt = languageAttempt
            break
          }
          attempt = languageAttempt
          lastError =
            languageAttempt.error || languageAttempt.json?.error?.message || lastError
          index += 1
          continue
        }

        if (!isTemplateShapeError(code)) break
        // Meta names the mismatch in the error text ("Number of parameters does
        // not match…", "…header…", "…button…"), so jump straight to the
        // candidate that fixes THAT instead of walking the whole list.
        index = nextTemplateCandidate(candidates, candidate, errorMessage)
      }

      const data = attempt?.json || {}
      const messageId = data?.messages?.[0]?.id
      if (attempt?.ok && messageId) {
        return {
          success: true,
          messageId,
          providerResponse: data,
          acceptedShape,
        }
      }
      const errorCode = data?.error?.code
      const errorMessage =
        attempt?.error || data?.error?.message || lastError || 'Failed to send WhatsApp message'
      console.warn(
        `[WHATSAPP] template ${templateName} rejected (code=${errorCode ?? 'unknown'} attempts=${attempts} shape=${acceptedShape || 'none'}): ${errorMessage}`,
      )
      return {
        success: false,
        error: errorMessage,
        errorCode,
        errorSubcode: data?.error?.error_subcode,
        errorDetails: data?.error?.error_data?.details,
        traceId: data?.error?.fbtrace_id,
        providerResponse: data,
        timedOut: attempt?.timedOut === true,
      }
    } else if (mediaUrl) {
      body.type = 'image'
      body.image = { link: mediaUrl, caption: content || '' }
    } else {
      body.type = 'text'
      body.text = { body: content || '' }
    }

    // Graph versions are sunset on a schedule; v18 is long dead and answers
    // cryptic (#100) errors. Keep this current (override with env if needed).
    const graphVersion = process.env.WHATSAPP_API_VERSION || 'v22.0'
    const timeoutMs = whatsappSendTimeoutMs()
    const endpoint = `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`
    const post = async (payload: any): Promise<{
      ok: boolean
      json: any
      error?: string
      timedOut?: boolean
    }> => {
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs),
        })
        const json = await response.json().catch(() => ({}))
        return { ok: response.ok, json }
      } catch (error: any) {
        const message = String(error?.message || error)
        const timedOut =
          error?.name === 'TimeoutError' || /aborted due to timeout|timed out/i.test(message)
        return {
          ok: false,
          json: {},
          error: timedOut
            ? `WhatsApp request timed out after ${timeoutMs}ms`
            : `WhatsApp request failed: ${message}`,
          timedOut,
        }
      }
    }

    let attempt = await post(body)
    if (!attempt.ok && attempt.timedOut) {
      await sleep(500)
      attempt = await post(body)
    }

    const data = attempt.json
    const messageId = data?.messages?.[0]?.id
    if (attempt.ok && messageId) {
      return { success: true, messageId, providerResponse: data }
    }
    return {
      success: false,
      error: attempt.error || data?.error?.message || 'Failed to send WhatsApp message',
      errorCode: data?.error?.code,
      errorSubcode: data?.error?.error_subcode,
      errorDetails: data?.error?.error_data?.details,
      traceId: data?.error?.fbtrace_id,
      providerResponse: data,
      timedOut: attempt.timedOut === true,
    }
  } catch (error: any) {
    console.error('WhatsApp send error:', error)
    return { success: false, error: error?.message || 'Failed to send WhatsApp message' }
  }
}

/**
 * Try the small set of payload shapes we can send, and report which one Meta
 * accepts. Used to diagnose an approval/auth mismatch in one call instead of
 * guessing: a text message proves the token can send, a body-only template
 * proves the template is usable, and the button variant proves the dynamic
 * URL parameter matches.
 */
export async function runProbe(
  to: string,
  opts?: {
    templateName?: string
    accessToken?: string
    phoneNumberId?: string
    headerImageUrl?: string
  },
): Promise<Array<{ label: string; ok: boolean; code?: number; subcode?: number; message?: string; details?: string }>> {
  const cleanEnv = (value: string | undefined): string =>
    (value || '').replace(/^\s*["']|["']\s*$/g, '').trim()
  const phoneNumberId = cleanEnv(opts?.phoneNumberId || resolveWhatsAppPhoneNumberId())
  const accessToken = cleanEnv(opts?.accessToken || resolveWhatsAppAccessToken()).replace(/^Bearer\s+/i, '')
  const graphVersion = process.env.WHATSAPP_API_VERSION || 'v22.0'
  const templateName = opts?.templateName || 'cart_reminders'
  const recipient = formatWhatsAppPhone(to)

  const post = async (payload: any) => {
    try {
      const response = await fetch(
        `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(15000),
        },
      )
      const json = await response.json().catch(() => ({}))
      return { ok: response.ok, json }
    } catch (error: any) {
      return { ok: false, json: { error: { message: error?.message || 'request failed' } } }
    }
  }

  const bodyParams = [
    { type: 'text', text: 'Test' },
    { type: 'text', text: 'Your cart is saved and this is a template check from CartGain.' },
    { type: 'text', text: 'Use code SAVE10 for 10% off' },
  ]

  const imageUrl =
    opts?.headerImageUrl || process.env.WHATSAPP_TEMPLATE_HEADER_IMAGE_URL || 'https://cart-gain.com/logo.png'
  const imageHeader = {
    type: 'header',
    parameters: [{ type: 'image', image: { link: imageUrl } }],
  }
  const button = {
    type: 'button',
    sub_type: 'url',
    index: 0,
    parameters: [{ type: 'text', text: 'probe-cart-id' }],
  }
  const positional = bodyParams
  const named = [
    { type: 'text', parameter_name: 'name', text: 'Test' },
    { type: 'text', parameter_name: 'body', text: 'Your cart is saved and this is a template check from CartGain.' },
    { type: 'text', parameter_name: 'discount', text: 'Use code SAVE10 for 10% off' },
  ]

  const variants: Array<{ label: string; payload: any }> = [
    {
      label: 'text message',
      payload: { messaging_product: 'whatsapp', to: recipient, type: 'text', text: { body: 'CartGain test message.' } },
    },
    {
      label: `template ${templateName} image header + positional body (en)`,
      payload: {
        messaging_product: 'whatsapp',
        to: recipient,
        type: 'template',
        template: {
          name: templateName,
          language: { code: 'en' },
          components: [imageHeader, { type: 'body', parameters: positional }],
        },
      },
    },
    {
      label: `template ${templateName} image header + named body (en)`,
      payload: {
        messaging_product: 'whatsapp',
        to: recipient,
        type: 'template',
        template: {
          name: templateName,
          language: { code: 'en' },
          components: [imageHeader, { type: 'body', parameters: named }],
        },
      },
    },
    {
      label: `template ${templateName} image header + positional body + url button (en)`,
      payload: {
        messaging_product: 'whatsapp',
        to: recipient,
        type: 'template',
        template: {
          name: templateName,
          language: { code: 'en' },
          components: [imageHeader, { type: 'body', parameters: positional }, button],
        },
      },
    },
  ]

  const results: Array<{ label: string; ok: boolean; code?: number; subcode?: number; message?: string; details?: string }> = []
  for (const variant of variants) {
    const attempt = await post(variant.payload)
    const error = attempt.json?.error
    results.push({
      label: variant.label,
      ok: attempt.ok && Boolean(attempt.json?.messages?.[0]?.id),
      code: error?.code,
      subcode: error?.error_subcode,
      message: error?.message,
      details: error?.error_data?.details,
    })
  }
  return results
}

/**
 * Fetch the phone number's own metadata with the configured token. This proves
 * whether WHATSAPP_PHONE_NUMBER_ID belongs to the WhatsApp Business Account
 * that issued WHATSAPP_BUSINESS_TOKEN — a mismatch is the usual cause of a bare
 * (#100) OAuthException on /messages.
 */
export async function getWhatsAppAccountInfo(opts?: {
  /** Copy this from WhatsApp Manager when the token cannot enumerate businesses. */
  wabaId?: string
  /** Test a different token (e.g. the app's temporary one) without redeploying. */
  accessToken?: string
}): Promise<{
  ok: boolean
  status: number
  body: unknown
}> {
  const cleanEnv = (value: string | undefined): string =>
    (value || '').replace(/^\s*["']|["']\s*$/g, '').trim()
  const phoneNumberId = cleanEnv(resolveWhatsAppPhoneNumberId())
  const accessToken = cleanEnv(opts?.accessToken || resolveWhatsAppAccessToken()).replace(
    /^Bearer\s+/i,
    '',
  )
  const graphVersion = process.env.WHATSAPP_API_VERSION || 'v22.0'

  if (!phoneNumberId || !accessToken) {
    return { ok: false, status: 0, body: { error: 'WhatsApp env vars are missing' } }
  }

  const get = async (path: string): Promise<{ ok: boolean; status: number; body: any }> => {
    try {
      const response = await fetch(`https://graph.facebook.com/${graphVersion}/${path}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10000),
      })
      const body = await response.json().catch(() => ({}))
      return { ok: response.ok, status: response.status, body }
    } catch (error: any) {
      return { ok: false, status: 0, body: { error: error?.message || 'request failed' } }
    }
  }

  try {
    const account = await get(
      `${phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,account_mode,name_status,code_verification_status,platform_type`,
    )

    const tokenInfo = await get(`debug_token?input_token=${encodeURIComponent(accessToken)}`)
    const scopes: string[] = tokenInfo.body?.data?.scopes || []
    const tokenSummary = {
      appId: tokenInfo.body?.data?.app_id,
      type: tokenInfo.body?.data?.type,
      isValid: tokenInfo.body?.data?.is_valid,
      expiresAt: tokenInfo.body?.data?.expires_at === 0 ? 'never' : tokenInfo.body?.data?.expires_at,
      scopes,
      canSend: scopes.includes('whatsapp_business_messaging'),
      canManage: scopes.includes('whatsapp_business_management'),
    }
    // The phone-number node does not expose its WABA, so try the explicit id,
    // then walk me → businesses → owned WhatsApp accounts to match the number.
    let wabaId: string | null = opts?.wabaId ? String(opts.wabaId) : null
    const lookupErrors: string[] = []
    if (!wabaId) {
      const businessesRes = await get('me/businesses?fields=id,name')
      if (!businessesRes.ok) lookupErrors.push(`me/businesses: ${businessesRes.body?.error?.message}`)
      for (const business of businessesRes.body?.data || []) {
        const owned = await get(`${business.id}/owned_whatsapp_business_accounts?fields=id,name`)
        if (!owned.ok) lookupErrors.push(`${business.id}: ${owned.body?.error?.message}`)
        for (const waba of owned.body?.data || []) {
          const numbers = await get(`${waba.id}/phone_numbers?fields=id,display_phone_number,status`)
          if ((numbers.body?.data || []).some((n: any) => String(n.id) === phoneNumberId)) {
            wabaId = String(waba.id)
            break
          }
        }
        if (wabaId) break
      }
    }
    const subscribed = wabaId ? await get(`${wabaId}/subscribed_apps`) : null
    const wabaNumbers = wabaId
      ? await get(`${wabaId}/phone_numbers?fields=id,display_phone_number,status,platform_type`)
      : null
    const templatesRes = wabaId
      ? await get(`${wabaId}/message_templates?limit=100&fields=name,status,language,category,parameter_format,components`)
      : { ok: false, status: 0, body: null }

    return {
      ok: account.ok,
      status: account.status,
      body: {
        account: account.body,
        wabaId,
        wabaLookup: wabaId
          ? opts?.wabaId
            ? 'from the wabaId you supplied'
            : 'matched via business → owned WhatsApp accounts'
          : 'not discoverable — supply "wabaId" (WhatsApp Manager → account overview)',
        wabaLookupErrors: lookupErrors,
        wabaNumbers: wabaNumbers?.ok ? wabaNumbers.body?.data : wabaNumbers?.body,
        token: tokenSummary,
        subscribedApps: subscribed
          ? subscribed.ok
            ? subscribed.body?.data
            : subscribed.body
          : 'unknown (no wabaId)',
        templates: templatesRes.ok
          ? (templatesRes.body?.data || []).map((t: any) => {
              const body = (t.components || []).find((c: any) => c.type === 'BODY')
              const header = (t.components || []).find((c: any) => c.type === 'HEADER')
              const buttons = (t.components || []).find((c: any) => c.type === 'BUTTONS')
              const variables = Array.from(
                new Set(
                  String(body?.text || '')
                    .split(/\{\{([^}]+)\}\}/)
                    .filter((_: string, i: number) => i % 2 === 1),
                ),
              )
              return {
                name: t.name,
                status: t.status,
                language: t.language,
                category: t.category,
                parameterFormat: t.parameter_format,
                bodyText: body?.text,
                variableTokens: variables,
                headerFormat: header?.format || 'NONE',
                bodyExample: body?.example?.body_params,
                buttons: (buttons?.buttons || []).map((b: any) => ({
                  type: b.type,
                  text: b.text,
                  url: b.url,
                  example: b.example,
                })),
              }
            })
          : templatesRes.body,
      },
    }
  } catch (error: any) {
    return { ok: false, status: 0, body: { error: error?.message || 'request failed' } }
  }
}

// ─── 3 CORE WHATSAPP TEMPLATES ───
// Register these bodies in Meta Business Manager (WhatsApp Manager → Message
// templates) and keep the names/languages in sync with the env vars below.
//
// Body variable mapping (identical for all three, so one approved template can
// be swapped for another without changing code):
//   {{1}} = customer first name        (never empty — falls back to "there")
//   {{2}} = AI-written body line       (validated, single line)
//   {{3}} = offer line                 (product + price + code + one short link)
//
// IMPORTANT — components must match the APPROVED template exactly. Meta
// rejects the entire send with (#132000) when we pass a component the template
// does not declare. Therefore:
//   * body is ALWAYS sent (the 3 variables above);
//   * a header image is only sent when WHATSAPP_TEMPLATE_IMAGE_HEADER=true
//     (i.e. the approved template has an IMAGE header);
//   * a static footer is never sent as a parameter — it lives in the template;
//   * the URL button is sent when the caller passes a dynamic suffix (the short
//     code); if the approved button is static, Meta rejects it and the sender
//     retries without the button. Sending a FULL url produces a broken url.

export type WhatsAppTemplateContext = {
  /** Dynamic suffix for a url button configured as `<base>/{{1}}`. */
  buttonUrlSuffix?: string
  /** Button text — 'Buy Now' for checkout, 'Make an Offer' for bargain. */
  buttonText?: string
}

type TemplateBuilder = (
  customerName: string,
  bodyContent: string,
  offerLine: string,
  productImage?: string,
  context?: WhatsAppTemplateContext,
) => WhatsAppTemplateParams

function nonEmpty(value: string | undefined, fallback: string): string {
  const trimmed = (value ?? '').replace(/\s+/g, ' ').trim()
  return trimmed || fallback
}

function buildTemplate(
  customerName: string,
  bodyContent: string,
  offerLine: string,
  productImage: string | undefined,
  context: WhatsAppTemplateContext | undefined,
  fallbackOfferLine: string,
): WhatsAppTemplateParams {
  // The merchant's approved templates declare an IMAGE header, so sending one
  // is the default; `false` disables it for a template that has no header
  // (the sender also drops the header automatically on a 132000 mismatch).
  const wantsImageHeader = !['0', 'false', 'no'].includes(
    (process.env.WHATSAPP_TEMPLATE_IMAGE_HEADER || '').toLowerCase(),
  )
  // The approved templates declare an IMAGE header, so the parameter is
  // mandatory on every send — a cart item without a photo must fall back to a
  // brand image instead of omitting the header (Meta answers #132012).
  const headerImage =
    productImage || process.env.WHATSAPP_TEMPLATE_HEADER_IMAGE_URL || 'https://cart-gain.com/logo.png'
  const params: WhatsAppTemplateParams = {
    header: wantsImageHeader ? { type: 'image', imageUrl: headerImage } : undefined,
    body: [
      nonEmpty(customerName, 'there'),
      nonEmpty(bodyContent, 'Your items are still waiting 🛒 yours whenever you are.'),
      nonEmpty(offerLine, fallbackOfferLine),
    ],
    // No footer component: the approved template's footer is static text.
  }
  if (context?.buttonUrlSuffix) {
    params.buttons = [{
      type: 'url',
      text: context.buttonText || 'Claim Your Item',
      url: context.buttonUrlSuffix,
    }]
  }
  return params
}

export const WhatsAppTemplates: Record<string, { name: string; generateParams: TemplateBuilder }> = {
  /**
   * ── REMINDER (step 0, +1h after abandonment) ──
   * Warm, low-pressure: what they picked, one next step.
   *
   * Meta body:
   *   Hey {{1}} 👋
   *
   *   {{2}}
   *
   *   {{3}}
   *
   *   Tap below to pick up where you left off ✨
   *
   * Footer: Powered by CartGain — cart-gain.com
   * Button (static): Buy Now → https://cart-gain.com/r/{{1}}
   */
  abandoned_cart: {
    name: process.env.WHATSAPP_TEMPLATE_REMINDER || 'cart_reminders',
    generateParams: (customerName, bodyContent, offerLine, productImage, context) =>
      buildTemplate(
        customerName,
        bodyContent,
        offerLine,
        productImage,
        context,
        'Your items are waiting — grab them now! 🛒',
      ),
  },

  /**
   * ── FOLLOW-UP (step 1, +4h after abandonment) ──
   * Acknowledges the pause, repeats the offer once if there is one.
   *
   * Meta body:
   *   {{1}}, still thinking it over? 💫
   *
   *   {{2}}
   *
   *   {{3}}
   *
   *   Your cart is right here whenever you're ready 👉
   *
   * Footer: Powered by CartGain — cart-gain.com
   * Button (static): Buy Now → https://cart-gain.com/r/{{1}}
   */
  abandoned_cart_followup: {
    name: process.env.WHATSAPP_TEMPLATE_FOLLOWUP || 'cart_followup',
    generateParams: (customerName, bodyContent, offerLine, productImage, context) =>
      buildTemplate(
        customerName,
        bodyContent,
        offerLine,
        productImage,
        context,
        'Still deciding? Your cart is right here, and we are happy to talk price.',
      ),
  },

  /**
   * ── FINAL (step 2, +24h after abandonment) ──
   * Says plainly that this is the last message. No false urgency.
   *
   * Meta body:
   *   {{1}}, last note from us ✌️
   *
   *   {{2}}
   *
   *   {{3}}
   *
   *   We won't keep messaging you about this cart.
   *
   * Footer: Powered by CartGain — cart-gain.com
   * Button (static): Buy Now → https://cart-gain.com/r/{{1}}
   */
  abandoned_cart_urgent: {
    name: process.env.WHATSAPP_TEMPLATE_FINAL || 'cart_urgent',
    generateParams: (customerName, bodyContent, offerLine, productImage, context) =>
      buildTemplate(
        customerName,
        bodyContent,
        offerLine,
        productImage,
        context,
        'This is our last message about this cart — your items stay saved if you come back.',
      ),
  },
}

export function formatWhatsAppPhone(phone: string): string {
  const sanitized = phone.replace(/[^\d+]/g, '')

  if (!sanitized.startsWith('+')) {
    if (sanitized.length === 10) {
      return `+91${sanitized}`
    }
    return `+${sanitized}`
  }

  return sanitized
}

export function isValidWhatsAppPhone(phone: string): boolean {
  const sanitized = formatWhatsAppPhone(phone)
  const match = sanitized.match(/^\+(\d{1,3})(\d{7,15})$/)
  return match !== null
}
