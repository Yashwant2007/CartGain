import { waitUntil } from '@vercel/functions'
import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { bargainOfferSchema, validateOrThrow, handleValidationError } from '@/lib/validation/bargain'
import { negotiateStep, ruleBasedDecision, chatFallback, buildOpeningMessage, buildCustomerContext, classifySeriousness, computeMinPrice, retentionOffer, quotedFloor, type NegotiationContext } from '@/lib/services/bargain'
import { resolveCustomerMemory, customerMemoryPromptBlock, purchasedProductIdSet, type CustomerMemoryProfile } from '@/lib/bargain/customer-memory'
import { checkSimpleRateLimit, clientIp } from '@/lib/rate-limit'
import { detectWalkout, normalizeCustomerText } from '@/lib/bargain/text'
import { parseStructuredOffer } from '@/lib/bargain/offer-structure'
import { analyzeSocialSignals } from '@/lib/bargain/behavior'
import { analyzeLiveTurn, shouldForceCompactPrompt, voiceAdjustedLiveTurn } from '@/lib/bargain/live-turn'
import { loadStoreVoice } from '@/lib/conversation/store'
import { adaptiveContextForTurn } from '@/lib/bargain/learning/behavior-context'
import { rapidReplyForTurn } from '@/lib/bargain/rapid-reply'
import { buildSessionMemory, countSessionMemorySignals, normalizeReplyForMemory, readSessionMemoryFromMessages, rememberRecentAiReply } from '@/lib/bargain/session-memory'
import { assertSessionOwnership, verifySessionToken } from '@/lib/bargain/session-bind'
import { cartContextPromptBlock, publicCartContext } from '@/lib/bargain/cart-context'
import { computeCartOffer, formatCartOfferSummary, parseCartOfferRequest, type CartOffer } from '@/lib/bargain/cart-offer'
import { resolveVerifiedCartContext } from '@/lib/bargain/cart-context-server'
import { uiText, currencySymbolFor, formatMoney } from '@/lib/bargain/i18n'
import { detectLanguage, detectLanguageRequest } from '@/lib/bargain/language'
import { logDataAccess } from '@/lib/data-protection'
import { clampOfferToSafety } from '@/lib/bargain/engine'
import { isOverListOffer, overListOfferReply } from '@/lib/bargain/over-list-offer'
import { bargainCampaignStatus, detectCouponMention, detectMultiProductRequest } from '@/lib/bargain/policy'
import { normalizeShippingConfig, computeShipping, shippingUpsellLine, round2 } from '@/lib/bargain/shipping'
import { normalizePaymentConfig, detectPaymentIntent, prepaidSaving } from '@/lib/bargain/payment'
import { applyRulePreferences } from '@/lib/bargain/rule-preferences'
import { buildBundle, validateBundleOffer, allocateDiscount, bundleReply, type BundleItem } from '@/lib/bargain/bundle'
import { buildBulkQuote, settleBulkOffer, bulkOfferReply } from '@/lib/bargain/bulk'
import { walkoutOutcome } from '@/lib/bargain/negotiation-state'
import { buildGoalContextForNegotiation, publicGoalView } from '@/lib/bargain/goals'
import { analyzeIntent, extractNeed, hasRecommendationStopRequest, isAddOnOrDifferentProductRequest, type ValueBudgetChoice } from '@/lib/bargain/intent'
import { buildUniversalConversationState, composeUniversalDeterministicReply } from '@/lib/bargain/universal-intelligence'
import { adaptNegotiationResult, sanitizeEngineResponseForCustomer } from '@/lib/bargain/engine-contract'
import { applicationTerminationBody } from '@/lib/bargain/application-termination'
import {
  buildBargainIntelligence,
  conversationStateFromMetadata,
  publicIntelligenceView,
  type BargainIntelligenceState,
} from '@/lib/bargain/intelligence'
import { assessCustomerClaims } from '@/lib/bargain/claims'
import { isAbuseStrictness, isNegotiationStyle } from '@/lib/bargain/merchant-modes'
import { enginePersonaFor } from '@/lib/bargain/experience/personality'
import { publishedPersonality } from '@/lib/bargain/experience/config'
import { buildProductContext } from '@/lib/bargain/product-fetcher'
import { getBargainTrendPrompt, sanitizeTrendConfig } from '@/lib/bargain/trend'
import {
  searchRecommendations,
  recommendationReason,
  decideRecommendation,
  allowsRecommendations,
  readRecommendationHistory,
  recommendationShownMetadata,
  recommendationStoppedMetadata,
  withRecommendationShown,
  type RecommendationCard,
  type RecommendationReason,
  type RecommendationContext,
  type RecommendationDecision,
} from '@/lib/bargain/recommendations'
import { fetchShopifyProducts } from '@/lib/shopify'
import { toNumericId } from '@/lib/shopify-line-items'
import { issueRetentionDiscount, buildBargainClaimUrl, generateBargainCode, type IssuedBargainCode } from '@/lib/bargain/purchase'
import { createQuote } from '@/lib/bargain/quote'
import { track } from '@/lib/analytics/track'
import { resolveSessionLearning, recordLearningEvent, loadLearningConfig, loadStoreLearningInsight } from '@/lib/bargain/learning/service'
import { isFeatureEnabled } from '@/lib/feature-flags'
import { bargainRequestMetrics } from '@/lib/bargain/request-metrics'
import type { BargainDecision, BargainOfferSuccess, BargainValueClarification } from '@/lib/bargain/api-types'
import {
  bargainPlatformFor,
  buildWooCommerceCheckoutUrl,
  createOrReuseWooCommerceCoupon,
  findBargainProductOverride,
  listWooCommerceRecommendationProducts,
} from '@/lib/woocommerce/bargain-adapter'

export const dynamic = 'force-dynamic'

// An explicit "hindi m bat kro" / "marathi m bat kro" instruction wins over the
// merchant default; otherwise respect a configured language, then auto-mirror.
function detectedLang(sessionOrConfig: string | null | undefined, customerMessage: string): string {
  return detectLanguageRequest(customerMessage) ?? (sessionOrConfig && sessionOrConfig !== 'auto' ? sessionOrConfig : detectLanguage(customerMessage) ?? 'auto')
}

function publicEngineResponseFor(
  decision: string,
  reply: string,
  counterOffer: number | null | undefined,
  conversationState: string | null | undefined,
  hints: Record<string, unknown> = {},
) {
  return sanitizeEngineResponseForCustomer(adaptNegotiationResult({
    reply,
    decision,
    counterOffer: counterOffer ?? undefined,
    tactic: typeof hints.tactic === 'string' ? hints.tactic : undefined,
    metadata: { ...hints, conversationState },
  }))
}

function earlyEngineResponse(
  intelligence: BargainIntelligenceState,
  decision: string,
  reply: string,
  counterOffer: number | null | undefined,
  hints: Record<string, unknown> = {},
) {
  return publicEngineResponseFor(decision, reply, counterOffer, intelligence.state.current, hints)
}

function valueClarificationFromMeta(meta: unknown): BargainValueClarification | null {
  if (!meta || typeof meta !== 'object') return null
  const raw = (meta as Record<string, unknown>).valueClarification
  if (!raw || typeof raw !== 'object') return null
  const candidate = raw as Record<string, unknown>
  const choice = candidate.choice
  if (choice !== 'unclear' && choice !== 'value' && choice !== 'budget') return null
  return {
    needed: candidate.needed === true,
    choice: choice as ValueBudgetChoice,
    ...(candidate.resolved === true || candidate.resolved === false ? { resolved: candidate.resolved } : {}),
  }
}

function pendingValueClarificationFromMessages(messages: unknown): boolean {
  if (!Array.isArray(messages)) return false
  const lastAi = [...messages].reverse().find((message: any) => message?.role === 'ai')
  const meta = lastAi?.metadata
  if (!meta || typeof meta !== 'object') return false
  return (meta as Record<string, unknown>).tactic === 'value_budget_clarification'
    && valueClarificationFromMeta(meta)?.needed === true
}

function finalQuoteFor(session: any, minPrice: number): number {
  const floor = quotedFloor({ minPrice, originalPrice: session.originalPrice })
  const cap = Math.max(floor, session.originalPrice - Math.max(1, session.originalPrice * 0.01))
  const lastAi = [...(Array.isArray(session.messages) ? session.messages : [])].reverse()
    .find((m: any) => m.role === 'ai' && m.offeredPrice != null)
  const offered = lastAi?.offeredPrice ?? session.currentOffer
  if (offered == null) return Math.round(cap * 100) / 100
  return Math.round(Math.min(cap, Math.max(floor, offered)) * 100) / 100
}

async function issueRetentionForPlatform(
  platform: string,
  sessionId: string,
  price: number,
): Promise<IssuedBargainCode | null> {
  if (platform !== 'woocommerce') return issueRetentionDiscount(sessionId, price).catch(() => null)

  try {
    const session = await prisma.bargainSession.findUnique({
      where: { id: sessionId },
      include: { store: true },
    })
    if (!session?.store) return null

    if (session.discountCode && session.finalPrice != null) {
      const purchaseUrl = session.purchaseUrl ?? buildWooCommerceCheckoutUrl({
        domain: session.store.domain,
        code: session.discountCode,
        productId: session.shopifyProductId,
        variantId: session.variantId,
      })
      if (!session.purchaseUrl) {
        await prisma.bargainSession.update({ where: { id: session.id }, data: { purchaseUrl } }).catch(() => {})
      }
      return { code: session.discountCode, finalPrice: session.finalPrice, purchaseUrl }
    }

    const { minPrice } = await computeMinPrice({
      storeId: session.storeId,
      shopifyProductId: session.shopifyProductId,
      originalPrice: session.originalPrice,
      bulkQuantity: session.bulkQuantity ?? undefined,
      platform: 'woocommerce',
      platformProductId: session.shopifyProductId,
    })
    const safePrice = Math.round(Math.min(session.originalPrice, Math.max(minPrice, price)) * 100) / 100
    if (safePrice >= session.originalPrice) return null

    const code = generateBargainCode()
    const discountPercent = Math.round(((session.originalPrice - safePrice) / session.originalPrice) * 10_000) / 100
    const coupon = await createOrReuseWooCommerceCoupon({
      store: session.store,
      code,
      value: discountPercent,
      type: 'percentage',
      minimumSubtotal: safePrice,
      productIds: [session.shopifyProductId],
      expiresAt: session.expiredAt,
      description: `CartGain bargain ${code}`,
    })
    if (!coupon) return null

    await prisma.bargainSession.update({
      where: { id: session.id },
      data: {
        discountCode: coupon.code,
        discountCodeCustomerEmail: session.customerEmail,
        discountCodeCartToken: session.cartToken,
        finalPrice: safePrice,
        bargainFloor: minPrice,
        purchaseUrl: coupon.purchaseUrl,
      },
    })

    await track({
      name: 'cartgain_bargain_retention_issued',
      storeId: session.storeId,
      properties: { price: safePrice, originalPrice: session.originalPrice, platform: 'woocommerce' },
    })

    return { code: coupon.code, finalPrice: safePrice, purchaseUrl: coupon.purchaseUrl }
  } catch {
    return null
  }
}

function withFinalCode(reply: string, lang: string, retention: IssuedBargainCode, currency: string): string {
  const price = formatMoney(retention.finalPrice, currency)
  return `${reply} ${uiText(lang, 'final_code_offer', { price, code: retention.code })}`
}

// Recommendations are surfaced only when BOTH the master toggle and the
// "alternatives" sub-toggle are on (server-side guard; never client-side).
function recoEnabledForMessages(config: Partial<{ recommendationsEnabled: boolean | null; alternativeRecommendationsEnabled: boolean | null }>): boolean {
  return config.recommendationsEnabled === true && config.alternativeRecommendationsEnabled === true
}

const BUNDLE_STOPWORDS = new Set([
  'this', 'that', 'with', 'have', 'want', 'need', 'both', 'them', 'they', 'your', 'yours',
  'please', 'price', 'deal', 'bundle', 'together', 'also', 'plus', 'and', 'the', 'for',
  'can', 'you', 'get', 'give', 'would', 'could', 'about', 'some', 'more', 'less', 'than',
  'what', 'when', 'will', 'make', 'take', 'these', 'those', 'from', 'into', 'over', 'just',
])

/** Significant lowercase tokens from the shopper's message (for title matching). */
function bundleTokens(message: string): string[] {
  return Array.from(
    new Set(
      message
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 4 && !BUNDLE_STOPWORDS.has(t)),
    ),
  )
}

function titleMatchesTokens(title: string, tokens: string[]): boolean {
  const t = title.toLowerCase()
  return tokens.some((tok) => t.includes(tok))
}

/**
 * Resolve the DISTINCT products of a requested bundle. Prefers the shopper's
 * own cart (real products + real prices) and also matches products the shopper
 * named against the store catalog. Every item's floor is computed server-side;
 * non-bargainable products are dropped so a bundle can never discount below a
 * merchant floor. Returns null when fewer than two distinct products remain.
 */
async function resolveBundleItems(opts: {
  storeId: string
  store: any
  cartToken: string | null
  anchor: { productId: string; title: string; price: number }
  message: string
  platform?: string | null
}): Promise<BundleItem[] | null> {
  if (bargainPlatformFor(opts.store, opts.platform) === 'woocommerce') return null
  const candidates: { productId: string; variantId?: string | null; title: string; price: number; quantity: number }[] = []
  const seen = new Set<string>()
  const push = (c: { productId?: string | null; variantId?: string | null; title?: string; price?: number; quantity?: number }) => {
    const productId = c.productId ? String(c.productId) : ''
    const price = Number(c.price)
    if (!productId || seen.has(productId) || !Number.isFinite(price) || price <= 0) return
    seen.add(productId)
    candidates.push({
      productId,
      variantId: c.variantId ?? null,
      title: c.title || 'Item',
      price,
      quantity: Math.max(1, Math.floor(c.quantity ?? 1)),
    })
  }

  push({ productId: opts.anchor.productId, title: opts.anchor.title, price: opts.anchor.price, quantity: 1 })

  if (opts.cartToken) {
    try {
      const cart = await prisma.cart.findUnique({
        where: { storeId_cartId: { storeId: opts.storeId, cartId: opts.cartToken } },
        select: { items: true },
      })
      const items = Array.isArray(cart?.items) ? (cart!.items as any[]) : []
      for (const it of items) {
        push({
          productId: toNumericId(it?.productId),
          variantId: toNumericId(it?.variantId) ?? null,
          title: typeof it?.name === 'string' ? it.name : it?.title,
          price: Number(it?.price),
          quantity: Number(it?.quantity) || 1,
        })
      }
    } catch {
      // cart lookup is best-effort; fall through to catalog matching
    }
  }

  const tokens = bundleTokens(opts.message)
  if (tokens.length > 0) {
    try {
      const catalog = await fetchShopifyProducts(opts.store, { limit: 100 })
      for (const p of catalog.products ?? []) {
        const title = String(p?.title ?? '')
        if (!title || !titleMatchesTokens(title, tokens)) continue
        const price = Number(p?.variants?.[0]?.price)
        push({ productId: toNumericId(p?.id) ?? String(p?.id ?? ''), title, price, quantity: 1 })
      }
    } catch {
      // catalog match is best-effort
    }
  }

  if (candidates.length < 2) return null

  const floors = await Promise.all(
    candidates.map((c) =>
      computeMinPrice({ storeId: opts.storeId, shopifyProductId: c.productId, originalPrice: c.price }).catch(() => null),
    ),
  )
  const items: BundleItem[] = []
  candidates.forEach((c, i) => {
    const f = floors[i]
    if (!f || !f.isBargainable) return
    items.push({ ...c, floor: Math.min(f.minPrice, c.price) })
  })

  return items.length >= 2 ? items : null
}

function duplicateTurnMatch(messages: any[], turnId: string): { customer: any; ai: any | null } | null {
  let customerIndex = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message?.role === 'customer' && (message.metadata as any)?.turnId === turnId) {
      customerIndex = i
      break
    }
  }
  if (customerIndex < 0) return null
  const customer = messages[customerIndex]
  const sameTurnAi = [...messages].reverse()
    .find((message: any) => message?.role === 'ai' && (message.metadata as any)?.turnId === turnId)
  const nextMessage = messages[customerIndex + 1]
  const ai = sameTurnAi ?? (nextMessage?.role === 'ai' ? nextMessage : null)
  return { customer, ai }
}

function duplicateTurnPayload(session: any, ai: any | null): BargainOfferSuccess {
  const meta = (ai?.metadata ?? {}) as Record<string, any>
  const decision: BargainDecision =
    meta.decision === 'idle' || meta.decision === 'chat' || meta.decision === 'counter' || meta.decision === 'accept' || meta.decision === 'reject'
      ? meta.decision
      : 'chat'
  const status: string = session.status
  const intelligenceMeta = (meta.bargainIntelligence ?? {}) as Record<string, any>
  const publicIntelligence = meta.publicIntelligence as BargainOfferSuccess['negotiationIntelligence']
  const state = conversationStateFromMetadata(intelligenceMeta.conversationState)
    ?? conversationStateFromMetadata(meta.conversationState)
  const engineResponse = meta.engineResponse && typeof meta.engineResponse === 'object'
    ? meta.engineResponse as BargainOfferSuccess['engineResponse']
    : publicEngineResponseFor(
        decision,
        typeof ai?.content === 'string' ? ai.content : '',
        ai?.offeredPrice != null ? Number(ai.offeredPrice) : session.currentOffer ?? null,
        state,
        { source: 'duplicate_turn', tactic: meta.tactic },
      )
  const terminationKind = meta.terminationKind === 'opt_out' || meta.terminationKind === 'human_support'
    ? meta.terminationKind
    : undefined
  const offerInterpretation: BargainOfferSuccess['offerInterpretation'] = meta.offerBasis
    ? {
        basis: meta.offerBasis as NonNullable<BargainOfferSuccess['offerInterpretation']>['basis'],
        quantity: Number(meta.offerQuantity) || 1,
        rawAmount: meta.offerRawAmount ?? null,
        unitAmount: meta.offerUnitAmount ?? null,
        totalAmount: meta.offerTotal ?? null,
        listTotal: meta.offerListTotal ?? null,
        savingsAmount: meta.offerSavingsAmount ?? null,
        discountPercent: meta.offerDiscountPercent ?? null,
        needsClarification: meta.offerClarificationNeeded === true,
      }
    : undefined
  const valueClarification = valueClarificationFromMeta(meta)
  return {
    reply: typeof ai?.content === 'string' ? ai.content : '',
    decision,
    counterOffer: ai?.offeredPrice != null ? Number(ai.offeredPrice) : session.currentOffer ?? null,
    sessionStatus: status,
    sessionId: session.id,
    finalPrice: session.finalPrice ?? null,
    attemptsUsed: session.attemptsUsed,
    duplicateTurn: true,
    ...(status !== 'active' ? { terminal: true } : {}),
    ...(meta.tactic === 'final_offer' || meta.reason === 'budget_spent_but_acceptable' ? { floorReached: true } : {}),
    ...(state ? { conversationState: state } : {}),
    ...(terminationKind ? { terminationKind } : {}),
    ...(meta.escalation === 'human_support_required' ? { escalation: meta.escalation } : {}),
    engineResponse,
    ...(publicIntelligence ? { negotiationIntelligence: publicIntelligence } : {}),
    ...(offerInterpretation ? { offerInterpretation } : {}),
    ...(meta.needsClarification === true || valueClarification?.needed ? { needsClarification: true } : {}),
    ...(valueClarification ? { valueClarification } : {}),
    discountCode: session.discountCode ?? null,
    quoteToken: typeof meta.quoteToken === 'string' ? meta.quoteToken : null,
    purchaseUrl: session.purchaseUrl ?? null,
    claimUrl: session.claimToken ? buildBargainClaimUrl(session.claimToken) : null,
  }
}

function isPrismaUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002'
}

type OfferView = NonNullable<BargainOfferSuccess['offerInterpretation']>

function intelligenceResponseFields(intelligence: BargainIntelligenceState, offerView: OfferView) {
  return {
    conversationState: intelligence.state.current,
    negotiationIntelligence: publicIntelligenceView(intelligence),
    offerInterpretation: offerView,
  }
}

// POST /api/bargain/offer — customer sends a message, AI responds
export async function POST(request: NextRequest) {
  const endTotal = bargainRequestMetrics.startTimer('offer_total')
  try {
    const rate = await checkSimpleRateLimit(`bargain_offer_${clientIp(request.headers)}`)
    if (!rate.allowed) {
      return NextResponse.json({ message: 'Too many requests. Please try again later.' }, {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfter) },
      })
    }

    const body = await request.json()
    const data = validateOrThrow(bargainOfferSchema, body)
    const turnId = data.turnId
    let turnMetadata: Record<string, unknown> = turnId ? { turnId } : {}
    const interpretedMessage = normalizeCustomerText(data.message)
    const isWalkout = detectWalkout(interpretedMessage)

    const endDbLoad = bargainRequestMetrics.startTimer('offer_db_load')
    const bargainSession = await prisma.bargainSession.findUnique({
      where: { id: data.sessionId },
      include: {
        messages: { orderBy: { createdAt: 'asc' } },
        store: true,
      },
    })
    endDbLoad()

    if (!bargainSession) {
      return NextResponse.json({ message: 'Bargain session not found' }, { status: 404 })
    }
    const platform = bargainPlatformFor(bargainSession.store, body?.platform)

    if (turnId) {
      const matchedTurn = duplicateTurnMatch(bargainSession.messages, turnId)
      if (matchedTurn) {
        const duplicateOwnership = assertSessionOwnership(bargainSession, {
          customerFingerprint: data.customerFingerprint,
          customerEmail: data.customerEmail,
          cartToken: data.cartToken,
          tokenOk: verifySessionToken(bargainSession.id, data.sessionToken),
        })
        if (!duplicateOwnership.ok) {
          return NextResponse.json({ message: duplicateOwnership.reason }, { status: 403 })
        }
        return NextResponse.json(duplicateTurnPayload(bargainSession, matchedTurn.ai), { status: 200 })
      }

      try {
        await prisma.bargainTurnClaim.create({
          data: { sessionId: bargainSession.id, turnId },
        })
      } catch (error) {
        if (!isPrismaUniqueViolation(error)) throw error
        const claimedSession = await prisma.bargainSession.findUnique({
          where: { id: data.sessionId },
          include: {
            messages: { orderBy: { createdAt: 'asc' } },
            store: true,
          },
        })
        if (!claimedSession) {
          return NextResponse.json({ message: 'Bargain session not found' }, { status: 404 })
        }
        const claimedTurn = duplicateTurnMatch(claimedSession.messages, turnId)
        if (!claimedTurn) {
          return NextResponse.json({ message: 'Duplicate turn' }, { status: 409 })
        }
        const claimedOwnership = assertSessionOwnership(claimedSession, {
          customerFingerprint: data.customerFingerprint,
          customerEmail: data.customerEmail,
          cartToken: data.cartToken,
          tokenOk: verifySessionToken(claimedSession.id, data.sessionToken),
        })
        if (!claimedOwnership.ok) {
          return NextResponse.json({ message: claimedOwnership.reason }, { status: 403 })
        }
        return NextResponse.json(duplicateTurnPayload(claimedSession, claimedTurn.ai), { status: 200 })
      }
    }

    const recoHistory = readRecommendationHistory(bargainSession.messages)
    if (bargainSession.status !== 'active') {
      const termLang = detectedLang(bargainSession.language, interpretedMessage)
      const terminalReplies: Record<string, string> = {
        accepted: uiText(termLang, 'terminal_accepted'),
        rejected: uiText(termLang, 'terminal_rejected'),
        expired: uiText(termLang, 'terminal_expired'),
        abandoned: uiText(termLang, 'terminal_abandoned'),
      }
      return NextResponse.json({
        message: terminalReplies[bargainSession.status] ?? `Session is ${bargainSession.status}. No further messages accepted.`,
        terminal: true,
        status: bargainSession.status,
      }, { status: 409 })
    }
    if (bargainSession.expiredAt < new Date()) {
      await prisma.bargainSession.update({
        where: { id: bargainSession.id },
        data: { status: 'expired' },
      })
      return NextResponse.json({ message: 'Session expired' }, { status: 410 })
    }

    // Owner binding — the caller must reproduce at least one of the session's
    // buyer identities (fingerprint / email / cart token). Blocks session
    // hijacking: a stranger with a leaked sessionId can no longer read the
    // transcript, burn attempts, or lock a deal on the real buyer's behalf.
    const ownership = assertSessionOwnership(bargainSession, {
      customerFingerprint: data.customerFingerprint,
      customerEmail: data.customerEmail,
      cartToken: data.cartToken,
      tokenOk: verifySessionToken(bargainSession.id, data.sessionToken),
    })
    if (!ownership.ok) {
      return NextResponse.json({ message: ownership.reason }, { status: 403 })
    }

    const config = await prisma.bargainConfig.findUnique({
      where: { storeId: bargainSession.storeId },
    })
    if (!config || !config.enabled) {
      return NextResponse.json({ message: 'Bargaining disabled' }, { status: 403 })
    }
    if ((config as any).emergencyPaused === true) {
      return NextResponse.json({ message: 'Bargaining is temporarily paused by the merchant.', paused: true }, { status: 503 })
    }

    const rawCartContext = data.cartContext && typeof data.cartContext === 'object' && !Array.isArray(data.cartContext)
      ? data.cartContext as Record<string, unknown>
      : null
    const cartAuthToken = typeof rawCartContext?.authToken === 'string'
      ? rawCartContext.authToken
      : typeof rawCartContext?.signature === 'string'
        ? rawCartContext.signature
        : null
    const verifiedCartContext = await resolveVerifiedCartContext(rawCartContext, {
      store: bargainSession.store,
      platform,
      config,
      expectedCartToken: bargainSession.cartToken ?? null,
    })
    const cartContextPrompt = verifiedCartContext ? cartContextPromptBlock(verifiedCartContext) : null
    if (verifiedCartContext) {
      turnMetadata = { ...turnMetadata, cartContext: publicCartContext(verifiedCartContext) }
    }

    // §24 Coupon-stacking detection — deterministic classifier on the customer's
    // own words. Never trusted to the AI. `couponsAllowed` defaults to false so
    // a missing/invalid config row fails CLOSED (no stacking).
    const couponMentioned = detectCouponMention(interpretedMessage)
    const couponsAllowed = config.couponStackingEnabled === true

    // Audit-log the read of the session's protected customer data (email/phone
    // are consumed when the AI builds the customer context for the reply).
    // Fire-and-forget via waitUntil so it never delays the shopper's reply.
    waitUntil(logDataAccess({
      actorType: 'system',
      action: 'read',
      resourceType: 'bargain_session',
      resourceId: bargainSession.id,
      purpose: 'price_negotiation_processing',
      metadata: {
        storeId: bargainSession.storeId,
        customerEmail: bargainSession.customerEmail,
        customerPhone: bargainSession.customerPhone,
      },
    }))

    // Resolve the negotiation language: an explicit shopper request wins, then
    // an explicit session/config language, then auto-mirror THIS message. Only
    // the explicit request is persisted; auto-detection is intentionally not
    // sticky so later messages can keep switching naturally.
    const requestedLanguage = detectLanguageRequest(interpretedMessage)
    const lang = requestedLanguage ?? detectedLang(bargainSession.language ?? config.language, interpretedMessage)
    if (requestedLanguage && bargainSession.language !== requestedLanguage) {
      await prisma.bargainSession.update({
        where: { id: bargainSession.id },
        data: { language: requestedLanguage },
      })
    }

    const pendingValueClarification = pendingValueClarificationFromMessages(bargainSession.messages)
    const intentAnalysis = analyzeIntent(interpretedMessage, { pendingValueClarification })

    // Automated decision-making opt-out (DPDP Act 2023, GDPR Art. 22): end the
    // session without the AI consuming an attempt or responding.
    if (intentAnalysis.optOutRequested) {
      const termination = applicationTerminationBody('opt_out', lang)
      await prisma.$transaction([
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'customer', content: data.message,
            metadata: { ...turnMetadata, terminationKind: termination.terminationKind } as any,
          },
        }),
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'ai', content: termination.message,
            metadata: {
              ...turnMetadata,
              decision: 'no_offer',
              tactic: 'application_termination',
              ...termination,
            } as any,
          },
        }),
        prisma.bargainSession.update({
          where: { id: bargainSession.id },
          data: { status: termination.status },
        }),
      ])
      return NextResponse.json(termination, { status: 200 })
    }

    if (intentAnalysis.needHumanSupport) {
      const termination = applicationTerminationBody('human_support', lang)
      await prisma.$transaction([
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'customer', content: data.message,
            metadata: { ...turnMetadata, terminationKind: termination.terminationKind } as any,
          },
        }),
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'ai', content: termination.message,
            metadata: {
              ...turnMetadata,
              decision: 'escalate',
              tactic: 'human_support_termination',
              ...termination,
            } as any,
          },
        }),
        prisma.bargainSession.update({
          where: { id: bargainSession.id },
          data: { status: termination.status },
        }),
      ])
      await track({
        name: 'cartgain_bargain_human_support',
        storeId: bargainSession.storeId,
        properties: { sessionId: bargainSession.id, state: 'HUMAN_SUPPORT_REQUIRED' },
      })
      return NextResponse.json(termination, { status: 200 })
    }

    const currencySymbol = currencySymbolFor(bargainSession.store.currency)

    // Resolve bulk quantity: from this message, or carry over the last known one
    const lastBulk = [...bargainSession.messages].reverse()
      .find((m: any) => (m.metadata as any)?.bulkQuantity)
    const addOnDifferentProduct = isAddOnOrDifferentProductRequest(interpretedMessage)
    const offerStructure = parseStructuredOffer(
      interpretedMessage,
      addOnDifferentProduct ? null : ((lastBulk?.metadata as any)?.bulkQuantity ?? null),
      bargainSession.originalPrice,
    )
    const explicitBundleRequested = detectMultiProductRequest(interpretedMessage)
    const bundleRequested = explicitBundleRequested
    const effectiveOfferStructure = bundleRequested
      ? { ...offerStructure, basis: 'multi_product' as const, needsClarification: true }
      : offerStructure
    const bulkQuantity = !addOnDifferentProduct && effectiveOfferStructure.quantity > 1 ? effectiveOfferStructure.quantity : null
    const customerOffer = effectiveOfferStructure.unitPrice
    const offerView: OfferView = {
      basis: effectiveOfferStructure.basis,
      quantity: effectiveOfferStructure.quantity,
      rawAmount: effectiveOfferStructure.rawAmount,
      unitAmount: effectiveOfferStructure.unitPrice,
      totalAmount: effectiveOfferStructure.totalAmount,
      listTotal: effectiveOfferStructure.listTotal,
      savingsAmount: effectiveOfferStructure.savingsAmount,
      discountPercent: effectiveOfferStructure.discountPercent,
      needsClarification: effectiveOfferStructure.needsClarification,
    }
    const campaignActive = bargainCampaignStatus(config, new Date()) === 'active'
    turnMetadata = {
      ...turnMetadata,
      offerBasis: offerView.basis,
      offerQuantity: offerView.quantity,
      offerClarificationNeeded: offerView.needsClarification,
      offerRawAmount: offerView.rawAmount,
      offerUnitAmount: offerView.unitAmount,
      ...(offerView.totalAmount != null ? { offerTotal: offerView.totalAmount } : {}),
      ...(offerView.listTotal != null ? { offerListTotal: offerView.listTotal } : {}),
      ...(offerView.savingsAmount != null ? { offerSavingsAmount: offerView.savingsAmount } : {}),
      ...(offerView.discountPercent != null ? { offerDiscountPercent: offerView.discountPercent } : {}),
    }

    // Has the customer already received a walkout retention offer?
    const hadRetention = bargainSession.messages.some(
      (m: any) => (m.metadata as any)?.tactic === 'walkout_retention'
    )

    // Compute floor price (bulk-aware; reuses shared computeMinPrice with proper defaults)
    const { minPrice } = await computeMinPrice({
      storeId: bargainSession.storeId,
      shopifyProductId: bargainSession.shopifyProductId,
      originalPrice: bargainSession.originalPrice,
      bulkQuantity: bulkQuantity ?? undefined,
      platform,
      platformProductId: bargainSession.shopifyProductId,
    })
    // Fetch product title separately (not part of computeMinPrice).
    // This is the MERCHANT override title only — the authoritative catalog title
    // is resolved after the product context is built (below), so a store without
    // a per-product override still gets the real product name instead of
    // `undefined` leaking into the prompt, the rapid replies or "this item".
    const merchantProductTitle = (await findBargainProductOverride(
      bargainSession.storeId,
      bargainSession.shopifyProductId,
      platform,
    ))?.productTitle ?? undefined

    // Product intelligence — verified catalog facts the AI is allowed to cite.
    // Deliberately layered AFTER control-flow (walkout/attempts) so the hot path
    // only pays for it when the AI actually speaks. Never returns null: when
    // Shopify is unreachable it degrades to a fetchFailed context that forbids
    // the AI from inventing product facts.
    const endProduct = bargainRequestMetrics.startTimer('offer_product_context')
    const productCtx = await buildProductContext({
      store: bargainSession.store,
      storeId: bargainSession.storeId,
      shopifyProductId: bargainSession.shopifyProductId,
      variantId: bargainSession.variantId ?? null,
      currency: bargainSession.store.currency,
      baseUrl: `https://${bargainSession.store.domain}`,
      fallbackTitle: merchantProductTitle ?? null,
      platform,
      platformProductId: bargainSession.shopifyProductId,
    })
    endProduct()
    // Title precedence: merchant override → real catalog title → a safe generic
    // label. The catalog title is what the storefront shows, so it is the one
    // the shopkeeper should say out loud. Never leave this undefined.
    const productTitle = (
      merchantProductTitle
      || (productCtx && !productCtx.fetchFailed ? productCtx.title : '')
      || productCtx?.title
      || 'this item'
    ).trim() || 'this item'
    const catalogFetcher = platform === 'woocommerce'
      ? (async () => ({ products: await listWooCommerceRecommendationProducts(bargainSession.storeId, bargainSession.store) })) as any
      : fetchShopifyProducts

    const claimAssessment = assessCustomerClaims(interpretedMessage, {
      product: productCtx,
      originalPrice: bargainSession.originalPrice,
      compareAtPrice: productCtx?.compareAtPrice ?? null,
      approvedSellingPoints: config.approvedSellingPoints,
      disallowedClaims: config.disallowedClaims,
    })

    // SAME-SKU BULK: a deterministic, floor-safe per-unit volume quote for 2+ of
    // the SAME product. The single-unit engine must never be left to read a bulk
    // total ("two for 1600") as one unit's price. Built once here and consumed
    // below by the deterministic reply and the single-unit volume nudge.
    const bulkQuote = bulkQuantity != null && bulkQuantity >= 2
      ? buildBulkQuote({
          originalUnit: bargainSession.originalPrice,
          floorUnit: minPrice,
          quantity: bulkQuantity,
          discountPercent: config.bundleDiscountPercent ?? null,
        })
      : null

    const intelligenceHistory = bargainSession.messages
      .filter((m: any) => m.role === 'customer' || m.role === 'ai')
      .map((m: any) => ({
        role: (m.role === 'customer' ? 'customer' : 'ai') as 'customer' | 'ai',
        content: m.content,
        offeredPrice: m.offeredPrice ?? null,
        decision: (m.metadata as any)?.decision ?? null,
        intelligenceState: conversationStateFromMetadata((m.metadata as any)?.bargainIntelligence?.conversationState),
      }))
    const firstIntelligenceStartedAt = Date.now()
    let intelligence: BargainIntelligenceState = buildBargainIntelligence({
      message: interpretedMessage,
      history: intelligenceHistory,
      intent: intentAnalysis,
      claims: claimAssessment,
      product: productCtx,
      customerOffer,
      offerStructure: effectiveOfferStructure,
      originalPrice: bargainSession.originalPrice,
      minPrice,
      attemptsUsed: bargainSession.attemptsUsed,
      maxAttempts: config.maxAttempts,
      sessionStatus: bargainSession.status,
      emergencyPaused: config.emergencyPaused === true,
      campaignActive,
      recommendationsEnabled: recoEnabledForMessages(config),
      recommendationAvailable: false,
      couponMentioned,
      couponsAllowed,
      durationMs: Date.now() - firstIntelligenceStartedAt,
    })
    turnMetadata = {
      ...turnMetadata,
      bargainIntelligence: intelligence.metadata,
      publicIntelligence: publicIntelligenceView(intelligence),
    }

    const valueCartDealRequested = verifiedCartContext != null
      && verifiedCartContext.mode !== 'product_only'
      && (customerOffer != null || intentAnalysis.priceComplaint === true
        || /\b(?:percent|%|off|discount|deal|total|cart|whole)\b/i.test(interpretedMessage))
    const objectionDetail = intentAnalysis.objectionDetail
    const valueChoice = objectionDetail?.valueVsBudgetChoice ?? 'unclear'
    const valueClarificationNeeded = objectionDetail?.needsValueVsBudgetClarification === true
      || (pendingValueClarification && valueChoice === 'unclear')
    const resolvedValueChoice = objectionDetail?.primary === 'value_uncertainty' && valueChoice === 'value'
    const valueBranchGuard = bundleRequested
      || valueCartDealRequested
      || isWalkout
      || intentAnalysis.needHumanSupport
      || intentAnalysis.optOutRequested
      || intentAnalysis.intent === 'PURCHASE_READY'
      || intentAnalysis.objectionDetail?.primary === 'explicit_bid'
      || customerOffer != null
      || effectiveOfferStructure.needsClarification
      || bargainSession.finalPrice != null
      || Boolean(bargainSession.discountCode)
    const shouldHandleValueClarification = !valueBranchGuard
      && (valueClarificationNeeded || (pendingValueClarification && resolvedValueChoice))

    if (shouldHandleValueClarification && valueChoice !== 'budget') {
      const universalState = buildUniversalConversationState({
        message: interpretedMessage,
        intent: intentAnalysis,
        history: intelligenceHistory,
        product: productCtx,
        productTitle,
        persona: enginePersonaFor(publishedPersonality(config)),
        language: lang,
      })
      const universalReply = composeUniversalDeterministicReply(universalState, {
        product: productCtx,
        productTitle,
        persona: enginePersonaFor(publishedPersonality(config)),
        language: lang,
        originalPrice: bargainSession.originalPrice,
        currency: bargainSession.store.currency,
      })
      if (universalReply?.tactic === 'value_budget_clarification') {
        const valueClarification: BargainValueClarification = {
          needed: valueClarificationNeeded,
          choice: valueChoice,
          resolved: !valueClarificationNeeded,
        }
        const needsClarification = valueClarification.needed
        const metadata = universalReply.metadata as Record<string, unknown>
        const engineResponse = earlyEngineResponse(intelligence, 'chat', universalReply.reply, null, {
          ...metadata,
          needsClarification,
          valueClarification,
          source: 'value_clarification',
        })
        await prisma.$transaction([
          prisma.bargainMessage.create({
            data: {
              sessionId: bargainSession.id,
              role: 'customer',
              content: data.message,
              offeredPrice: null,
              metadata: {
                ...turnMetadata,
                needsClarification,
                valueClarification,
              } as any,
            },
          }),
          prisma.bargainMessage.create({
            data: {
              sessionId: bargainSession.id,
              role: 'ai',
              content: universalReply.reply,
              offeredPrice: null,
              metadata: {
                ...turnMetadata,
                ...metadata,
                decision: 'chat',
                tactic: 'value_budget_clarification',
                needsClarification,
                valueClarification,
                engineResponse,
              } as any,
            },
          }),
        ])
        await track({
          name: 'cartgain_value_budget_clarification',
          storeId: bargainSession.storeId,
          properties: {
            sessionId: bargainSession.id,
            needed: needsClarification,
            choice: valueChoice,
            resolved: !needsClarification,
            pending: pendingValueClarification,
            intent: intentAnalysis.intent,
            objection: intentAnalysis.objection,
            objectionPrimary: objectionDetail?.primary ?? 'none',
            bundleRequested,
            cartDealRequested: valueCartDealRequested,
            attemptsConsumed: false,
          },
        })
        return NextResponse.json({
          reply: universalReply.reply,
          decision: 'chat',
          sessionStatus: 'active',
          sessionId: bargainSession.id,
          attemptsUsed: bargainSession.attemptsUsed,
          needsClarification,
          valueClarification,
          ...intelligenceResponseFields(intelligence, offerView),
          engineResponse,
        })
      }
    }

    const alreadyQuarantined = Boolean((bargainSession as any).learningQuarantined)
    const learningQuarantined = claimAssessment.manipulation || alreadyQuarantined
    if (claimAssessment.manipulation && !alreadyQuarantined) {
      await (prisma as any).bargainSession.update({
        where: { id: bargainSession.id },
        data: { learningQuarantined: true },
      }).catch(() => {})
      const learningConfig = await loadLearningConfig(bargainSession.storeId)
      await recordLearningEvent({
        storeId: bargainSession.storeId,
        sessionId: bargainSession.id,
        environment: (bargainSession as any).environment === 'demo' ? 'demo' : 'production',
        eventType: 'quarantined',
        strategy: 'BASELINE',
        baselineStrategy: 'BASELINE',
        version: learningConfig?.version ?? 'v1',
        contextKey: '__global__',
        mode: 'baseline',
        intent: intentAnalysis.intent,
        objection: intentAnalysis.objection,
        originalPrice: bargainSession.originalPrice,
        floorPrice: minPrice,
        offer: customerOffer,
        dedupeKey: `quarantine:${bargainSession.id}`,
        properties: {
          source: 'offer_claim_assessment',
          claims: claimAssessment.claims.map((claim) => ({
            category: claim.category,
            status: claim.status,
            provenance: claim.provenance,
          })),
        },
      })
    }

    // ── §27 MULTI-PRODUCT / BUNDLE GUARD ──
    // The negotiation model is strictly single-product (bulk = same SKU). A
    // request for DISTINCT products ("serum and moisturizer together", "bundle
    // deal") must NEVER reach the AI pricing engine — otherwise the LLM could
    // invent a combined bundle price. Intercept deterministically BEFORE the
    // attempt claim (an informational redirect does not burn a negotiation
    // attempt) and keep the session open on THIS product. Falls back to cards
    // for budget-fit alternatives when reco is enabled.
    const cartDealRequested = verifiedCartContext != null
      && verifiedCartContext.mode !== 'product_only'
      && (customerOffer != null || intentAnalysis.priceComplaint === true
        || /\b(?:percent|%|off|discount|deal|total|cart|whole)\b/i.test(interpretedMessage))

    if (bundleRequested || cartDealRequested) {
      let cartOffer: CartOffer | null = null
      if (verifiedCartContext && verifiedCartContext.mode !== 'product_only') {
        try {
          const floorResults = await Promise.all(verifiedCartContext.lines.map((line) => computeMinPrice({
            storeId: bargainSession.storeId,
            shopifyProductId: line.productId || line.variantId || '',
            platform,
            platformProductId: line.productId || line.variantId || undefined,
            originalPrice: line.unitPrice,
          })))
          const floorTotal = verifiedCartContext.lines.reduce((sum, line, index) => {
            const floor = Math.min(line.unitPrice, floorResults[index]?.minPrice ?? line.unitPrice)
            return sum + Math.round(floor * line.quantity * 100) / 100
          }, 0)
          const fallbackPercent = config.bundleDiscountPercent ?? 10
          const cartRequest = parseCartOfferRequest(
            interpretedMessage,
            verifiedCartContext.subtotal,
            fallbackPercent,
          )
          const toCartMoney = (value: number) => Math.round(value * 100) / 100
          const requestedPercent = verifiedCartContext.mode === 'cart_fixed'
            ? null
            : cartRequest.requestedPercent ?? fallbackPercent
          const requestedAmount = verifiedCartContext.mode === 'cart_fixed'
            ? cartRequest.requestedAmount
              ?? toCartMoney(
                verifiedCartContext.subtotal
                * ((cartRequest.requestedPercent ?? fallbackPercent) / 100),
              )
            : cartRequest.requestedAmount
          const cartOfferInput = {
            mode: verifiedCartContext.mode,
            context: verifiedCartContext,
            requestedPercent,
            requestedAmount,
            floorTotal,
          }
          let result = computeCartOffer(cartOfferInput)
          if (
            !result.ok
            && result.reason === 'BELOW_FLOOR'
            && (cartRequest.requestedPercent != null || cartRequest.requestedAmount != null)
          ) {
            result = computeCartOffer({
              ...cartOfferInput,
              requestedPercent: verifiedCartContext.mode === 'cart_fixed' ? null : fallbackPercent,
              requestedAmount: verifiedCartContext.mode === 'cart_fixed'
                ? toCartMoney(verifiedCartContext.subtotal * (fallbackPercent / 100))
                : null,
            })
          }
          if (result.ok) cartOffer = result.offer
        } catch {
          cartOffer = null
        }
      }

      if (cartOffer && verifiedCartContext) {
        let cartOfferQuoteToken: string | null = null
        try {
          const anchor = verifiedCartContext.lines.find((line) => line.productId || line.variantId)
          const quote = await createQuote({
            force: true,
            storeId: bargainSession.storeId,
            sessionId: bargainSession.id,
            cartToken: data.cartToken ?? bargainSession.cartToken ?? null,
            shopifyProductId: String(anchor?.productId || anchor?.variantId || bargainSession.shopifyProductId || ''),
            variantId: anchor?.variantId ?? null,
            quantity: cartOffer.quantity,
            originalPrice: cartOffer.subtotal,
            finalPrice: cartOffer.finalTotal,
            discountPercent: cartOffer.percentOff,
            floorPrice: cartOffer.floorTotal,
            currency: bargainSession.store.currency,
            customerEmail: data.customerEmail || bargainSession.customerEmail || null,
            customerFingerprint: data.customerFingerprint ?? bargainSession.customerFingerprint ?? null,
            conditions: {
              kind: 'cart_offer',
              versionHash: verifiedCartContext.versionHash,
              cartContext: verifiedCartContext,
              authToken: cartAuthToken,
              mode: verifiedCartContext.mode,
              percentOff: cartOffer.percentOff,
              subtotal: cartOffer.subtotal,
              finalTotal: cartOffer.finalTotal,
              discountAmount: cartOffer.discountAmount,
              quantity: cartOffer.quantity,
            },
          })
          if (quote) cartOfferQuoteToken = quote.token
        } catch (quoteError) {
          console.error('[BARGAIN_CART_QUOTE]', (quoteError as Error)?.message ?? quoteError)
        }

        const reply = formatCartOfferSummary(cartOffer)
        const engineResponse = earlyEngineResponse(intelligence, 'counter', reply, cartOffer.finalTotal, {
          tactic: 'cart_offer',
          policy: 'cart_negotiation',
          cartMode: verifiedCartContext.mode,
          source: 'cart_offer',
        })
        await prisma.$transaction([
          prisma.bargainMessage.create({
            data: {
              sessionId: bargainSession.id, role: 'customer', content: data.message,
              offeredPrice: customerOffer ?? null,
              metadata: { ...turnMetadata, cartRequested: true, cartMode: verifiedCartContext.mode } as any,
            },
          }),
          prisma.bargainMessage.create({
            data: {
              sessionId: bargainSession.id, role: 'ai', content: reply,
              offeredPrice: cartOffer.finalTotal,
              metadata: { ...turnMetadata, decision: 'counter', tactic: 'cart_offer', policy: 'cart_negotiation', cartRequested: true, cartMode: verifiedCartContext.mode, engineResponse, quoteToken: cartOfferQuoteToken } as any,
            },
          }),
        ])
        await track({
          name: 'cartgain_cart_offer',
          storeId: bargainSession.storeId,
          properties: {
            mode: verifiedCartContext.mode,
            lineCount: verifiedCartContext.lines.length,
            discountAmount: cartOffer.discountAmount,
            percentOff: cartOffer.percentOff,
          },
        })
        return NextResponse.json({
          reply,
          decision: 'counter',
          sessionStatus: 'active',
          sessionId: bargainSession.id,
          ...intelligenceResponseFields(intelligence, offerView),
          engineResponse,
          counterOffer: cartOffer.finalTotal,
          quoteToken: cartOfferQuoteToken,
          cartOffer: {
            mode: verifiedCartContext.mode,
            subtotal: cartOffer.subtotal,
            discountAmount: cartOffer.discountAmount,
            finalTotal: cartOffer.finalTotal,
            percentOff: cartOffer.percentOff,
            quantity: cartOffer.quantity,
            payableTotal: cartOffer.payableTotal,
            contextVersion: verifiedCartContext.versionHash,
          },
        })
      }

      // ── §27 BUNDLE NEGOTIATION (Module 6) ──
      // When the merchant opted in, try to resolve the distinct products and
      // mint a deterministic, floor-safe bundle offer. The AI never invents a
      // combined number — the server computes one uniform % that keeps every
      // item at/above its own floor, and Shopify's code is scoped to those
      // products with the full bundle value as the minimum subtotal.
      let bundleOffer: {
        items: ReturnType<typeof allocateDiscount>
        listTotal: number
        offerTotal: number
        discountPercent: number
        currencySymbol: string
        code: string | null
        codeStatus: 'created' | 'pending' | 'failed' | 'none'
        quoteToken?: string | null
      } | null = null

      const bundleEnabled = config.bundleNegotiationEnabled === true
      if (bundleEnabled) {
        try {
          const items = await resolveBundleItems({
            storeId: bargainSession.storeId,
            store: bargainSession.store,
            cartToken: bargainSession.cartToken ?? null,
            anchor: { productId: bargainSession.shopifyProductId, title: productTitle ?? 'Item', price: bargainSession.originalPrice },
            message: interpretedMessage,
            platform,
          })
          if (items) {
            const desiredPct = config.bundleDiscountPercent ?? 10
            const quote = buildBundle(items, { discountPercent: desiredPct })
            if (quote && validateBundleOffer(quote).ok) {
              // A bundled price is a proposal, not an issued deal. No Shopify
              // code exists until the shopper accepts and the server revalidates
              // the floor at that moment; never show a code from a chat turn.
              const bundleQuote = await createQuote({
                force: true,
                storeId: bargainSession.storeId,
                sessionId: bargainSession.id,
                cartToken: bargainSession.cartToken ?? null,
                shopifyProductId: quote.items[0]?.productId || bargainSession.shopifyProductId,
                variantId: quote.items[0]?.variantId ?? null,
                quantity: quote.items.reduce((sum, it) => sum + it.quantity, 0),
                originalPrice: quote.listTotal,
                finalPrice: quote.offerTotal,
                discountPercent: quote.discountPercent,
                floorPrice: quote.floorTotal,
                currency: bargainSession.store.currency,
                customerEmail: bargainSession.customerEmail || null,
                customerFingerprint: bargainSession.customerFingerprint || null,
                conditions: {
                  kind: 'bundle_offer',
                  items: quote.items.map((it) => ({
                    productId: it.productId,
                    variantId: it.variantId ?? null,
                    title: it.title,
                    quantity: it.quantity,
                    listPrice: it.price,
                    offerPrice: it.price, // will be replaced by allocated offer price below
                    floor: it.floor,
                  })),
                  versionHash: null,
                  percentOff: quote.discountPercent,
                  subtotal: quote.listTotal,
                  finalTotal: quote.offerTotal,
                  discountAmount: round2(quote.listTotal - quote.offerTotal),
                },
              })
              const bundleQuoteToken = bundleQuote?.token ?? null
              bundleOffer = {
                items: allocateDiscount(quote.items, quote.offerTotal),
                listTotal: quote.listTotal,
                offerTotal: quote.offerTotal,
                discountPercent: quote.discountPercent,
                currencySymbol,
                code: null,
                codeStatus: bundleQuoteToken ? 'pending' : 'none',
                quoteToken: bundleQuoteToken,
              }
              await track({
                name: 'cartgain_bundle_offer',
                storeId: bargainSession.storeId,
                properties: { items: quote.items.length, offerTotal: quote.offerTotal, discountPercent: quote.discountPercent },
              })
            }
          }
        } catch {
          bundleOffer = null
        }
      }

      if (bundleOffer) {
        const persona = enginePersonaFor(publishedPersonality(config))
        const reply = bundleReply(
          bundleOffer.items,
          { listTotal: bundleOffer.listTotal, offerTotal: bundleOffer.offerTotal, discountPercent: bundleOffer.discountPercent },
          currencySymbol,
          persona,
        )
        const engineResponse = earlyEngineResponse(intelligence, 'chat', reply, null, { tactic: 'bundle_offer', source: 'bundle_offer' })
        await prisma.$transaction([
          prisma.bargainMessage.create({
            data: {
              sessionId: bargainSession.id, role: 'customer', content: data.message,
              offeredPrice: customerOffer ?? null,
              metadata: { ...turnMetadata, bundleRequested: true, couponMentioned: couponMentioned || undefined } as any,
            },
          }),
          prisma.bargainMessage.create({
            data: {
              sessionId: bargainSession.id, role: 'ai', content: reply,
              metadata: { ...turnMetadata, decision: 'chat', tactic: 'bundle_offer', policy: 'bundle_negotiation', bundleRequested: true, engineResponse } as any,
            },
          }),
        ])
        return NextResponse.json({
          reply,
          decision: 'chat',
          sessionStatus: 'active',
          sessionId: bargainSession.id,
          ...intelligenceResponseFields(intelligence, offerView),
          engineResponse,
          bundleOffer: {
            items: bundleOffer.items,
            listTotal: bundleOffer.listTotal,
            offerTotal: bundleOffer.offerTotal,
            discountPercent: bundleOffer.discountPercent,
            currencySymbol: bundleOffer.currencySymbol,
            code: bundleOffer.code,
            codeStatus: bundleOffer.codeStatus,
            ...(bundleOffer.quoteToken ? { quoteToken: bundleOffer.quoteToken } : {}),
          },
        })
      }

      // Default fallback: redirect to per-item bargaining (preserves prior behaviour).
      let bundleReco: RecommendationCard[] | null = null
      if (recoEnabledForMessages(config) && intentAnalysis.budget != null) {
        try {
          const endBundleReco = bargainRequestMetrics.startTimer('bundle_recommendations')
          const outcome = await searchRecommendations(
            {
              store: bargainSession.store,
              shopifyProductId: bargainSession.shopifyProductId,
              currency: bargainSession.store.currency,
              budget: intentAnalysis.budget,
              need: intentAnalysis.need ?? null,
            },
            catalogFetcher,
            bargainSession.originalPrice,
            {
              history: recoHistory,
              strictBudget: intentAnalysis.budget != null,
              reason: 'budget',
            },
          )
          endBundleReco()
          bundleReco = outcome.cards.length > 0 ? outcome.cards : null
          if (bundleReco && bundleReco.length > 0) {
            await track({
              name: 'cartgain_recommendation_shown',
              storeId: bargainSession.storeId,
              properties: {
                sessionId: bargainSession.id,
                reason: 'bundle',
                count: bundleReco.length,
                productIds: bundleReco.map((c) => c.productId),
                prices: bundleReco.map((c) => c.price),
              },
            })
          }
        } catch (e) {
          bundleReco = null
        }
      }
      const responseIntelligence: BargainIntelligenceState = bundleReco
        ? {
            ...intelligence,
            recommendation: 'suggest_now',
            metadata: { ...intelligence.metadata, recommendation: 'suggest_now' },
          }
        : intelligence
      if (bundleReco) {
        turnMetadata = {
          ...turnMetadata,
          bargainIntelligence: responseIntelligence.metadata,
          publicIntelligence: publicIntelligenceView(responseIntelligence),
        }
      }
      const reply = couponMentioned
        ? uiText(lang, 'bundle_coupon_redirect')
        : uiText(lang, 'bundle_redirect')
      const engineResponse = earlyEngineResponse(responseIntelligence, 'chat', reply, null, { tactic: 'bundle_redirect', source: 'bundle_redirect' })

      await prisma.$transaction([
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'customer', content: data.message,
            offeredPrice: customerOffer ?? null,
            metadata: { ...turnMetadata, bundleRequested: true, couponMentioned: couponMentioned || undefined } as any,
          },
        }),
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'ai', content: reply,
            metadata: {
              ...turnMetadata,
              decision: 'chat', tactic: 'bundle_redirect',
              policy: 'multi_product_not_supported', bundleRequested: true,
              engineResponse,
            } as any,
          },
        }),
      ])
      await track({
        name: 'cartgain_bundle_requested',
        storeId: bargainSession.storeId,
        properties: { budget: intentAnalysis.budget ?? undefined },
      })
      return NextResponse.json({
        reply,
        decision: 'chat',
        sessionStatus: 'active',
        sessionId: bargainSession.id,
        ...intelligenceResponseFields(responseIntelligence, offerView),
        engineResponse,
        ...(bundleReco
          ? {
              recommendations: bundleReco,
              recommendationContext: {
                budget: intentAnalysis.budget ?? null,
                need: intentAnalysis.need ?? null,
                reason: 'alternative' as RecommendationReason,
              } satisfies RecommendationContext,
            }
          : {}),
      })
    }

    // A turn that names no price is CHAT ("tell me about this product", "I'm a
    // student, it's too expensive"), not a negotiation round. Charging chat
    // against the offer budget is what killed real sessions: with
    // maxAttempts=3, three small-talk messages consumed the whole budget, so
    // the customer's first ACTUAL number arrived to find `attemptsExhausted`
    // and was refused without ever reaching the model. The budget exists to
    // bound negotiation rounds, so only a turn that quotes a price claims one.
    // Small talk is still bounded by the per-IP rate limit at the top of this
    // route (30/min), so this cannot be used to farm free model calls.
    const isOfferTurn = customerOffer != null

    if (isOfferTurn) {
      // Atomic attempt claim — prevents race conditions from concurrent requests
      const claimResult = await prisma.bargainSession.updateMany({
        where: {
          id: bargainSession.id,
          status: 'active',
          attemptsUsed: bargainSession.attemptsUsed,
        },
        data: { attemptsUsed: { increment: 1 } },
      })
      if (claimResult.count === 0) {
        // Another request already claimed this attempt or status changed
        const refreshed = await prisma.bargainSession.findUnique({ where: { id: bargainSession.id }, select: { status: true, attemptsUsed: true } })
        if (!refreshed || refreshed.status !== 'active') {
          return NextResponse.json({ message: `Session is ${refreshed?.status ?? 'gone'}.`, terminal: true, status: refreshed?.status }, { status: 409 })
        }
        return NextResponse.json({ message: 'Too fast — someone else just used this attempt. Please try again.', terminal: false }, { status: 429 })
      }
    }

    const attemptsUsed = isOfferTurn ? bargainSession.attemptsUsed + 1 : bargainSession.attemptsUsed
    const attemptsRemaining = Math.max(0, config.maxAttempts - attemptsUsed)
    const attemptsExhausted = isOfferTurn && attemptsUsed >= config.maxAttempts

    if (attemptsExhausted && attemptsRemaining <= 0) {
      // The budget is spent, but the customer just put a NUMBER on the table and
      // it still has to be judged. Refusing blind threw away sales: a shopper on
      // their last round who offered ABOVE the floor got "you've used all your
      // attempts" instead of a deal. So we evaluate deterministically (no model
      // call — the budget is the cost bound) and either close at their number
      // or refuse with one last, genuinely final counter.
      if (customerOffer != null && customerOffer >= minPrice) {
        const finalPrice = Math.round(Math.min(customerOffer, bargainSession.originalPrice) * 100) / 100
        const overListOffer = isOverListOffer(customerOffer, bargainSession.originalPrice)
        const acceptReply = overListOffer
          ? overListOfferReply({
              rawOffer: customerOffer,
              originalPrice: finalPrice,
              currencySymbol: currencySymbolFor(bargainSession.store.currency),
              persona: enginePersonaFor(publishedPersonality(config)),
              language: lang,
              customerMessage: interpretedMessage,
            })
          : `Done! ${formatMoney(finalPrice, bargainSession.store.currency)} works for me — that's my last round, so let's lock it in. Tap "Accept" and your discount code is generated.`
        const engineResponse = earlyEngineResponse(intelligence, 'accept', acceptReply, finalPrice, {
          tactic: overListOffer ? 'accept_over_list_offer_final_round' : 'accept_final_round',
          source: 'attempts_exhausted_accept',
        })
        await prisma.$transaction([
          prisma.bargainMessage.create({
            data: {
              sessionId: bargainSession.id, role: 'customer', content: data.message, offeredPrice: customerOffer,
              metadata: { ...turnMetadata } as any,
            },
          }),
          prisma.bargainMessage.create({
            data: {
              sessionId: bargainSession.id, role: 'ai', content: acceptReply, offeredPrice: finalPrice,
              metadata: {
                ...turnMetadata,
                decision: 'accept',
                tactic: overListOffer ? 'accept_over_list_offer_final_round' : 'accept_final_round',
                reason: overListOffer ? 'budget_spent_but_generous_over_list' : 'budget_spent_but_acceptable',
                ...(overListOffer ? { overListOffer: true, rawOffer: customerOffer } : {}),
                engineResponse,
              } as any,
            },
          }),
          prisma.bargainSession.update({
            where: { id: bargainSession.id },
            // Stay ACTIVE: the engine "accept" is a proposal the shopper still
            // has to confirm. Only POST /api/bargain/accept mints the code and
            // closes the session.
            data: { status: 'active', currentOffer: finalPrice, finalPrice },
          }),
        ])
        return NextResponse.json({
          reply: acceptReply,
          decision: 'accept',
          counterOffer: finalPrice,
          finalPrice,
          sessionStatus: 'active',
          sessionId: bargainSession.id,
          ...intelligenceResponseFields(intelligence, offerView),
          engineResponse,
          floorReached: true,
          attemptsUsed,
        })
      }

      const finalQuote = finalQuoteFor(bargainSession, minPrice)
      const retention = await issueRetentionForPlatform(platform, bargainSession.id, finalQuote)
      const rejectReply = retention
        ? withFinalCode(uiText(lang, 'attempts_exhausted'), lang, retention, bargainSession.store.currency)
        : `${uiText(lang, 'attempts_exhausted')} ${uiText(lang, 'farewell_friendly')}`
      const engineResponse = earlyEngineResponse(intelligence, 'reject', rejectReply, null, {
        tactic: 'reject_graceful',
        reason: 'attempts_exhausted',
        source: 'attempts_exhausted_reject',
      })
      await prisma.$transaction([
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'customer', content: data.message, offeredPrice: customerOffer ?? null,
            metadata: { ...turnMetadata } as any,
          },
        }),
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'ai', content: rejectReply,
            metadata: { ...turnMetadata, tactic: 'reject_graceful', reason: 'attempts_exhausted', ...(retention ? { discountCode: retention.code } : {}), engineResponse } as any,
          },
        }),
        prisma.bargainSession.update({
          where: { id: bargainSession.id },
          data: { status: 'rejected', currentOffer: customerOffer ?? bargainSession.currentOffer },
        }),
      ])
      return NextResponse.json({
        reply: rejectReply,
        decision: 'reject',
        sessionStatus: 'rejected',
        ...intelligenceResponseFields(intelligence, offerView),
        engineResponse,
        attemptsUsed,
        discountCode: retention?.code ?? null,
        finalPrice: retention?.finalPrice ?? null,
        purchaseUrl: retention?.purchaseUrl ?? null,
        claimUrl: bargainSession.claimToken ? buildBargainClaimUrl(bargainSession.claimToken) : null,
      })
    }

    // Deterministic offer-direction read over this same buyer's earlier turns.
    // The engine uses it to reward real upward movement and to HOLD against a
    // repeated lowball instead of folding — the difference between a salesman
    // and a vending machine.
    const priorCustomerOffers = bargainSession.messages
      .filter((m: any) => m.role === 'customer' && m.offeredPrice != null)
      .map((m: any) => m.offeredPrice as number)
    let customerOfferTrend: NegotiationContext['customerOfferTrend']
    if (customerOffer != null) {
      if (priorCustomerOffers.length === 0) {
        customerOfferTrend = 'new'
      } else {
        const last = priorCustomerOffers[priorCustomerOffers.length - 1]
        customerOfferTrend = customerOffer > last ? 'rising' : customerOffer < last ? 'falling' : 'flat'
      }
    }

    // Daily-goal context, computed once: the engine uses it for strategy-aware
    // replies, and the SAME context is projected (strategy/mode redacted via
    // publicGoalView) into the response so the widget's goal strip tracks real
    // progress each turn.
    const goalCtx = await buildGoalContextForNegotiation(config, bargainSession.store.timezone, new Date())

    const learningContextIsReady =
      customerOffer != null ||
      intentAnalysis.budget != null ||
      isWalkout ||
      [
        'PRICE_ONLY',
        'BUDGET_CONSTRAINT',
        'VALUE_UNCLEAR',
        'COMPARISON',
        'PRODUCT_QUESTION',
        'PRODUCT_MISMATCH',
        'RECOMMENDATION_REQUEST',
        'PRODUCT_DISCOVERY',
        'PURCHASE_READY',
      ].includes(intentAnalysis.intent)

    const history = bargainSession.messages
      .filter((m: any) => m.role === 'customer' || m.role === 'ai')
      .map((m: any) => ({
        role: (m.role === 'customer' ? 'customer' : 'ai') as 'customer' | 'ai',
        content: m.content,
        offeredPrice: m.offeredPrice ?? undefined,
      }))
    const shopperSignals = analyzeSocialSignals({
      history,
      currentMessage: interpretedMessage,
      exclusions: [productTitle, bargainSession.store.name].filter((s): s is string => typeof s === 'string' && s.length > 0),
    })
    const voice = await loadStoreVoice(bargainSession.storeId).catch(() => undefined)
    let liveTurn = analyzeLiveTurn({
      message: interpretedMessage,
      intent: intentAnalysis.intent,
      signals: shopperSignals,
      customerOffer,
      repeatedMessage: shopperSignals.reasking,
    })
    if (voice) liveTurn = voiceAdjustedLiveTurn(liveTurn, voice)
    const adaptive = adaptiveContextForTurn({
      liveTurn,
      intent: intentAnalysis,
      signals: shopperSignals,
    })

    // Module 8 — emergency "Pause AI agent" keeps negotiation alive on the
    // deterministic rule engine only. It never calls a provider, so it is safe
    // when a merchant needs to stop AI spend or a misbehaving model instantly.
    const aiPaused = (config as any).aiPaused === true
    const runNegotiationStep = async (
      negotiationCtx: NegotiationContext,
      negotiationHistory: typeof history,
      message: string,
      offer: number | undefined,
    ) => {
      const endAi = bargainRequestMetrics.startTimer(aiPaused ? 'reflex_turn' : 'ai_turn')
      try {
        if (!aiPaused) {
          return await negotiateStep(negotiationCtx, negotiationHistory, message, offer, bargainSession.id, shouldForceCompactPrompt(liveTurn.mode))
        }
        if (offer != null) {
          const ruled = applyRulePreferences(ruleBasedDecision(offer, negotiationCtx), negotiationCtx)
          return {
            ...ruled,
            metadata: { ...(ruled.metadata ?? {}), aiSource: 'reflex', aiFallbackReason: 'merchant_paused_ai' },
          }
        }
        return {
          reply: chatFallback(message, negotiationCtx, negotiationHistory.length),
          decision: 'chat' as const,
          tactic: 'conversational' as const,
          sentiment: 'neutral' as const,
          metadata: { aiSource: 'reflex', aiFallbackReason: 'merchant_paused_ai' },
        }
      } finally {
        endAi()
      }
    }

    // Module 7 / Phase 14 — real holdout experiment. When the dual-agent flag is
    // on, the deterministic `control` arm keeps the baseline engine (no learning
    // guidance, no ±5% nudge) while `treatment` gets the learning layer. With the
    // flag off nothing changes, so this is a safe, reversible A/B switch.
    const dualAgentExperiment = isFeatureEnabled('BARGAIN_DUAL_AGENT')
    const holdoutControl = dualAgentExperiment && (bargainSession as any).experimentArm === 'control'
    const learningResolved = !learningContextIsReady || learningQuarantined || holdoutControl
      ? null
      : await resolveSessionLearning({
      session: {
        id: bargainSession.id,
        storeId: bargainSession.storeId,
        environment: (bargainSession as any).environment === 'demo' ? 'demo' : 'production',
        learningQuarantined,
        learningStrategy: (bargainSession as any).learningStrategy ?? null,
        learningStrategyVersion: (bargainSession as any).learningStrategyVersion ?? null,
        learningContextKey: (bargainSession as any).learningContextKey ?? null,
        learningMode: (bargainSession as any).learningMode ?? null,
        learningShadowStrategy: (bargainSession as any).learningShadowStrategy ?? null,
        learningMaxRounds: (bargainSession as any).learningMaxRounds ?? null,
      },
      storeId: bargainSession.storeId,
      environment: (bargainSession as any).environment === 'demo' ? 'demo' : 'production',
      context: {
        originalPrice: bargainSession.originalPrice,
        floorPrice: minPrice,
        offer: customerOffer,
        budget: intentAnalysis.budget,
        intent: intentAnalysis.intent,
        objection: intentAnalysis.objection,
        rounds: attemptsUsed,
        maxRounds: config.maxAttempts,
        recommendationsEnabled: recoEnabledForMessages(config),
        bulkQuantity,
        promoAvailable: Boolean(config.campaignMessage),
        behavior: adaptive.behavior,
        trend: adaptive.trend,
      },
    })

    const shopkeeperPersonality = publishedPersonality(config)

    // Shipping-aware negotiation (Module 4) — merchant's public shipping rule
    // only (never the floor). Off unless the merchant enabled it.
    const shippingConfig = normalizeShippingConfig(config)

    // Payment-method awareness (Module 5) — reuse the merchant's existing RTO /
    // payment settings (read-only; no row is created on this public path). The
    // prepaid lever is public; the floor is not, and the engine clamp still owns it.
    const merchantConfig = await prisma.merchantConfig.findUnique({
      where: { storeId: bargainSession.storeId },
      select: { rtoReductionEnabled: true, rtoIncentive: true },
    })
    const paymentConfig = normalizePaymentConfig({
      paymentAwareEnabled: config.paymentAwareEnabled,
      prepaidIncentivePercent: config.prepaidIncentivePercent,
      rtoReductionEnabled: merchantConfig?.rtoReductionEnabled,
      rtoIncentive: merchantConfig?.rtoIncentive,
    })
    const paymentIntent = detectPaymentIntent(
      interpretedMessage,
      bargainSession.messages.filter((m: any) => m.role === 'customer').map((m: any) => m.content as string),
    )

    const lastCounter = [...bargainSession.messages].reverse()
      .find((m: any) => m.role === 'ai' && m.offeredPrice != null)?.offeredPrice ?? null
    const trendPrompt = await getBargainTrendPrompt({
      storeId: bargainSession.storeId,
      config,
      product: productCtx,
    })
    const trendRegion = sanitizeTrendConfig(config).region

    // ── Intelligent customer memory ──────────────────────────────────────────
    // Resolve the returning-buyer profile from the session's identity fields so
    // the AI can personalize the conversation without leaking floors or prices.
    const customerMemory = await resolveCustomerMemory({
      storeId: bargainSession.storeId,
      customerEmail: bargainSession.customerEmail || null,
      customerPhone: bargainSession.customerPhone || null,
      customerId: (bargainSession as any).customerId ?? null,
      cartToken: bargainSession.cartToken || null,
      customerFingerprint: bargainSession.customerFingerprint || null,
    })
    const memoryPromptBlock = customerMemory.recognized
      ? customerMemoryPromptBlock(customerMemory, currencySymbol)
      : null

    const ctx: NegotiationContext = {
      storeName: bargainSession.store.name,
      currencySymbol,
      originalPrice: bargainSession.originalPrice,
      minPrice,
      attemptsUsed,
      maxAttempts: config.maxAttempts,
      persona: enginePersonaFor(shopkeeperPersonality),
      shopkeeperPersonality,
      aiModel: config.aiModel ?? undefined,
      productTitle,
      bulkQuantity: bulkQuantity ?? undefined,
      customerOfferTotal: effectiveOfferStructure.totalAmount ?? undefined,
      walkoutTriggered: isWalkout,
      language: lang,
      customerContext: [
        await buildCustomerContext(bargainSession.storeId, {
          customerEmail: bargainSession.customerEmail,
          customerFingerprint: bargainSession.customerFingerprint,
          cartToken: bargainSession.cartToken,
        }),
        memoryPromptBlock,
        cartContextPrompt,
        (bargainSession as any).salesOnly
          ? 'SALES-ONLY MODE: this product is NOT bargainable. You are a salesperson, not a negotiator. Never offer, counter, or accept any price below the listed price; never mint or promise a discount code. Answer questions about fit, fabric, sizing, delivery, features and availability honestly from verified facts, recommend complementary items when asked, and guide the shopper to checkout at the listed price. Be warm, helpful and conversion-focused.'
          : null,
        // Single-unit volume nudge: when the shopper bids below the floor for ONE
        // item, quietly allow a "two would be cheaper each" upsell computed from
        // the same floor-safe bulk quote. Never a price below one unit's floor.
        (!bulkQuote && !(bargainSession as any).salesOnly && !isWalkout && customerOffer != null && customerOffer < minPrice)
          ? (() => {
              const two = buildBulkQuote({
                originalUnit: bargainSession.originalPrice,
                floorUnit: minPrice,
                quantity: 2,
                discountPercent: config.bundleDiscountPercent ?? null,
              })
              if (!two || two.discountPercent <= 0) return null
              return `VOLUME NUDGE: the shopper is bidding below your floor for ONE unit. If it genuinely helps close the sale, you may mention that TWO units come to ${formatMoney(two.unitPrice, bargainSession.store.currency)} each (${formatMoney(two.total, bargainSession.store.currency)} for two) — a better per-unit price. Only when helpful; never go below one unit's floor and never invent a lower price.`
            })()
          : null,
      ].filter(Boolean).join('. ') || undefined,
      customerOfferTrend,
      goal: goalCtx,
      product: productCtx,
      intent: intentAnalysis,
      claims: claimAssessment,
      negotiationMode: (config.negotiationMode as NegotiationContext['negotiationMode']) ?? 'balanced',
      ...(isNegotiationStyle(config.negotiationStyle) ? { negotiationStyle: config.negotiationStyle } : {}),
      abuseStrictness: isAbuseStrictness(config.abuseStrictness) ? config.abuseStrictness : 'standard',
      couponsAllowed,
      recommendationsEnabled: recoEnabledForMessages(config),
      ...(learningResolved ? { learning: learningResolved.guidance } : {}),
      ...(shippingConfig.enabled ? { shipping: shippingConfig } : {}),
      ...(paymentConfig.enabled ? { payment: { intent: paymentIntent, config: paymentConfig } } : {}),
    }
    ctx.seriousness = classifySeriousness(history, interpretedMessage, ctx, 0)
    ctx.lastCounter = lastCounter
    ctx.liveTurn = liveTurn
    ctx.adaptive = adaptive
    ctx.voice = voice
    ctx.trendPrompt = trendPrompt
    if (learningResolved) {
      ctx.learningInsight = await loadStoreLearningInsight({
        storeId: bargainSession.storeId,
        environment: 'production',
        version: learningResolved.selection.version,
        contextKey: learningResolved.selection.contextKey,
      })
    }
    const restoredSessionMemory = readSessionMemoryFromMessages(bargainSession.messages)
    const memorySignals = countSessionMemorySignals(bargainSession.messages, liveTurn.mode)
    const priorObjection = restoredSessionMemory?.objection ?? null
    const currentObjection = intentAnalysis.objection ?? null
    const resolvedObjections = [...(restoredSessionMemory?.resolvedObjections ?? [])]
    if (priorObjection && (!currentObjection || currentObjection !== priorObjection || intentAnalysis.intent === 'PURCHASE_READY')) {
      if (!resolvedObjections.includes(priorObjection)) resolvedObjections.push(priorObjection)
    }
    ctx.sessionMemory = buildSessionMemory({
      intent: intentAnalysis,
      signals: shopperSignals,
      liveTurn,
      customerOfferTrend,
      seriousness: ctx.seriousness,
      currencySymbol,
      prior: restoredSessionMemory,
      offTopicCount: memorySignals.offTopicCount,
      concessionCount: memorySignals.concessionCount,
      customerMessage: interpretedMessage,
      turnCount: restoredSessionMemory?.turnCount,
      offerHistory: restoredSessionMemory?.offerHistory ?? [],
      resolvedObjections,
    })
    turnMetadata = {
      ...turnMetadata,
      liveTurnMode: liveTurn.mode,
      customerOfferTrend,
      sessionMemory: ctx.sessionMemory,
    }

    const secondIntelligenceStartedAt = Date.now()
    intelligence = buildBargainIntelligence({
      message: interpretedMessage,
      history: intelligenceHistory,
      intent: intentAnalysis,
      claims: claimAssessment,
      product: productCtx,
      signals: shopperSignals,
      liveTurn,
      adaptive,
      sessionMemory: ctx.sessionMemory,
      customerOffer,
      offerStructure: effectiveOfferStructure,
      originalPrice: bargainSession.originalPrice,
      minPrice,
      attemptsUsed: bargainSession.attemptsUsed,
      maxAttempts: config.maxAttempts,
      sessionStatus: bargainSession.status,
      emergencyPaused: config.emergencyPaused === true,
      campaignActive,
      recommendationsEnabled: recoEnabledForMessages(config),
      recommendationAvailable: false,
      goal: goalCtx,
      couponMentioned,
      couponsAllowed,
      durationMs: Date.now() - secondIntelligenceStartedAt,
    })
    turnMetadata = {
      ...turnMetadata,
      bargainIntelligence: intelligence.metadata,
      publicIntelligence: publicIntelligenceView(intelligence),
    }
    ctx.intelligencePrompt = intelligence.promptBlock

    // ── SAME-SKU BULK QUOTE (deterministic, floor-safe) ──
    // "two for 1600" / "I'll take 2 for 800" must be answered with a real
    // per-unit volume price. Left to the model, a bulk TOTAL gets misread as a
    // single-unit price ("that's for the whole set"). This runs before the
    // ambiguous-basis clarification so a bulk number never falls back to "is
    // that per unit or total?". It is skipped for walkouts, sales-only
    // products, and when the merchant floor leaves no room to discount.
    if (bulkQuote && bulkQuote.discountPercent > 0 && !isWalkout && !(bargainSession as any).salesOnly && !effectiveOfferStructure.needsClarification) {
      const bidUnit = customerOffer
      const hasBid = bidUnit != null
      const settlement = settleBulkOffer(bulkQuote, bidUnit)
      const bulkReply = bulkOfferReply({
        quote: bulkQuote,
        settlement,
        persona: enginePersonaFor(shopkeeperPersonality),
        language: lang,
        hasBid,
        money: (n) => formatMoney(n, bargainSession.store.currency),
      })
      const engineResponse = earlyEngineResponse(intelligence, 'counter', bulkReply, settlement.unitPrice, {
        tactic: 'bulk_offer',
        policy: 'same_sku_bulk',
        source: 'bulk_offer',
      })
      const bulkOffer = {
        quantity: bulkQuote.quantity,
        unitPrice: settlement.unitPrice,
        total: settlement.total,
        listTotal: bulkQuote.listTotal,
        discountPercent: bulkQuote.discountPercent,
      }
      await prisma.$transaction([
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'customer', content: data.message,
            offeredPrice: customerOffer ?? null,
            metadata: { ...turnMetadata, bulkQuantity: bulkQuote.quantity } as any,
          },
        }),
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'ai', content: bulkReply,
            offeredPrice: settlement.unitPrice,
            metadata: {
              ...turnMetadata, decision: 'counter', tactic: 'bulk_offer',
              bulkQuantity: bulkQuote.quantity, bulkOffer, engineResponse,
            } as any,
          },
        }),
        prisma.bargainSession.update({
          where: { id: bargainSession.id },
          data: { currentOffer: settlement.unitPrice },
        }),
      ])
      await track({
        name: 'cartgain_bargain_bulk_offer',
        storeId: bargainSession.storeId,
        properties: {
          sessionId: bargainSession.id,
          quantity: bulkQuote.quantity,
          unitPrice: settlement.unitPrice,
          total: settlement.total,
          discountPercent: bulkQuote.discountPercent,
          accepted: settlement.accepted,
          hasBid,
        },
      })
      return NextResponse.json({
        reply: bulkReply,
        decision: 'counter',
        counterOffer: settlement.unitPrice,
        sessionStatus: 'active',
        sessionId: bargainSession.id,
        attemptsUsed,
        conversationState: intelligence.state.current,
        engineResponse,
        offerInterpretation: offerView,
        negotiationIntelligence: publicIntelligenceView(intelligence),
        bulkOffer,
      })
    }

    if (effectiveOfferStructure.needsClarification && !isWalkout) {
      const clarificationReply = uiText(lang, 'clarify_offer_basis')
      const engineResponse = earlyEngineResponse(intelligence, 'chat', clarificationReply, null, {
        tactic: 'offer_basis_clarification',
        reason: 'AMBIGUOUS_OFFER_BASIS',
        source: 'offer_clarification',
      })
      await prisma.$transaction([
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'customer', content: data.message,
            offeredPrice: null,
            metadata: { ...turnMetadata } as any,
          },
        }),
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'ai', content: clarificationReply,
            metadata: { ...turnMetadata, decision: 'chat', tactic: 'offer_basis_clarification', reason: 'AMBIGUOUS_OFFER_BASIS', engineResponse } as any,
          },
        }),
      ])
      await track({
        name: 'cartgain_bargain_intelligence_turn',
        storeId: bargainSession.storeId,
        properties: {
          sessionId: bargainSession.id,
          state: intelligence.metadata.conversationState,
          strategy: intelligence.metadata.strategy,
          readiness: intelligence.metadata.readiness,
          objectionCategory: intelligence.metadata.objectionCategory,
          recommendation: intelligence.metadata.recommendation,
          validationChecked: true,
          validationReason: 'AMBIGUOUS_OFFER_BASIS',
          floorSafe: true,
          agentCount: intelligence.metadata.agentCount,
          llmCalls: 0,
          durationMs: intelligence.metadata.durationMs,
          trendUsed: Boolean(trendPrompt),
          trendRegion: trendPrompt ? trendRegion : null,
          experimentArm: bargainSession.experimentArm ?? 'legacy',
          dualAgentEnabled: isFeatureEnabled('BARGAIN_DUAL_AGENT'),
          offerBasis: offerView.basis,
          offerClarificationNeeded: true,
        },
      })
      return NextResponse.json({
        reply: clarificationReply,
        decision: 'chat',
        sessionStatus: 'active',
        sessionId: bargainSession.id,
        attemptsUsed: bargainSession.attemptsUsed,
        needsClarification: true,
        conversationState: intelligence.state.current,
        engineResponse,
        offerInterpretation: offerView,
        negotiationIntelligence: publicIntelligenceView(intelligence),
      })
    }

    // ── WALKOUT HANDLING ──
    if (isWalkout) {
      if (walkoutOutcome({ hadRetention, attemptsRemaining }) === 'abandon') {
        // Second walkout OR no attempts left → close the session (abandoned)
        const farewellReplies: Record<string, string> = {
          friendly_shopkeeper: uiText(lang, 'farewell_friendly'),
          strict_negotiator: uiText(lang, 'farewell_strict'),
          playful_friend: uiText(lang, 'farewell_playful'),
        } as Record<string, string>
        const baseFarewell = farewellReplies[ctx.persona] ?? farewellReplies.friendly_shopkeeper
        const finalQuote = finalQuoteFor(bargainSession, minPrice)
        const retention = await issueRetentionForPlatform(platform, bargainSession.id, lastCounter ?? finalQuote)
        const farewell = retention
          ? withFinalCode(baseFarewell, lang, retention, bargainSession.store.currency)
          : baseFarewell
        const engineResponse = earlyEngineResponse(intelligence, 'reject', farewell, null, {
          tactic: 'walkout_final',
          reason: hadRetention ? 'second_walkout' : 'no_attempts_left',
          source: 'walkout_abandon',
        })
        await prisma.$transaction([
          prisma.bargainMessage.create({
            data: {
              sessionId: bargainSession.id, role: 'customer', content: data.message, offeredPrice: customerOffer ?? null,
              metadata: { ...turnMetadata } as any,
            },
          }),
          prisma.bargainMessage.create({
            data: {
              sessionId: bargainSession.id, role: 'ai', content: farewell,
              metadata: { ...turnMetadata, tactic: 'walkout_final', reason: hadRetention ? 'second_walkout' : 'no_attempts_left', ...(retention ? { discountCode: retention.code } : {}), engineResponse } as any,
            },
          }),
          prisma.bargainSession.update({
            where: { id: bargainSession.id },
            data: { status: 'abandoned', currentOffer: customerOffer ?? bargainSession.currentOffer },
          }),
        ])
        return NextResponse.json({
          reply: farewell,
          decision: 'reject',
          sessionStatus: 'abandoned',
          terminal: true,
          ...intelligenceResponseFields(intelligence, offerView),
          engineResponse,
          discountCode: retention?.code ?? null,
          finalPrice: retention?.finalPrice ?? null,
          purchaseUrl: retention?.purchaseUrl ?? null,
          claimUrl: bargainSession.claimToken ? buildBargainClaimUrl(bargainSession.claimToken) : null,
        })
      }

      // First walkout → retention offer (one meaningful extra concession)
      const retentionResult = await runNegotiationStep(ctx, history, interpretedMessage, customerOffer ?? undefined)
      // Deterministic final safety validator: whatever the negotiation produced,
      // the price actually offered is clamped into [minPrice, originalPrice].
      const retentionPrice = clampOfferToSafety({
        originalPrice: bargainSession.originalPrice,
        minPrice,
        suggested:
          retentionResult.counterOffer ??
          retentionOffer(ctx, lastCounter).counterOffer ??
          quotedFloor({ minPrice, originalPrice: bargainSession.originalPrice }),
      })
      const retentionReply = retentionResult.reply || retentionOffer(ctx, lastCounter).reply
      const engineResponse = earlyEngineResponse(intelligence, 'counter', retentionReply, retentionPrice, {
        tactic: 'walkout_retention',
        source: 'walkout_retention',
      })

      await prisma.$transaction([
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'customer', content: data.message,
            offeredPrice: customerOffer ?? null,
            metadata: { ...turnMetadata, bulkQuantity } as any,
          },
        }),
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'ai', content: retentionReply,
            offeredPrice: retentionPrice,
            metadata: { ...turnMetadata, decision: 'counter', tactic: 'walkout_retention', sentiment: 'urgent', engineResponse } as any,
          },
        }),
        prisma.bargainSession.update({
          where: { id: bargainSession.id },
          data: { currentOffer: customerOffer ?? bargainSession.currentOffer },
        }),
      ])
      return NextResponse.json({
        reply: retentionReply,
        decision: 'counter',
        counterOffer: retentionPrice,
        sessionStatus: 'active',
        sessionId: bargainSession.id,
        ...intelligenceResponseFields(intelligence, offerView),
        engineResponse,
        // The retention turn still consumed an attempt — report it so the UI
        // round meter stays in step with the server.
        attemptsUsed,
      })
    }

    // ── NORMAL NEGOTIATION (incl. bulk) ──
    const result = await runNegotiationStep(ctx, history, interpretedMessage, customerOffer ?? undefined)
    if ((bargainSession as any).salesOnly) {
      result.decision = 'chat'
      result.counterOffer = null as any
      result.tactic = 'chat'
    }
    const resultMeta = (result.metadata ?? {}) as Record<string, any>
    const aiSource =
      typeof resultMeta.aiSource === 'string' && resultMeta.aiSource
        ? resultMeta.aiSource
        : 'emergency'
    const aiModel = typeof resultMeta.aiModel === 'string' ? resultMeta.aiModel : null
    const aiLatencyMs =
      typeof resultMeta.aiTotalLatencyMs === 'number'
        ? resultMeta.aiTotalLatencyMs
        : typeof resultMeta.aiLatencyMs === 'number'
          ? resultMeta.aiLatencyMs
          : null
    const aiFailure =
      typeof resultMeta.failureCategory === 'string'
        ? resultMeta.failureCategory
        : typeof resultMeta.aiFallbackReason === 'string'
          ? resultMeta.aiFallbackReason
          : null

    // If abuse was detected and doesn't consume an attempt, don't count it.
    // Only meaningful on an offer turn: a chat turn never incremented, so
    // "rolling back" would corrupt the counter downward.
    const isAbuseNoConsume = isOfferTurn &&
      (result.metadata as any)?.abuse === true &&
      (result.metadata as any)?.consumeAttempt === false

    // An absurd offer (a joke number far below the floor) earns a persona reply
    // but is NOT a serious negotiation round, so it must not burn the customer's
    // attempt budget — that is what turned "₹5 … ₹2" into "you've reached the
    // limit" in a real session. It is safe to roll back: absurd offers are
    // short-circuited before any model call, so this cannot farm free AI usage.
    const isAbsurdNoConsume = isOfferTurn && (result.metadata as any)?.absurdOffer === true

    const isNoConsumeTurn = isAbuseNoConsume || isAbsurdNoConsume

    // An engine "accept" is the shopkeeper MEETING the shopper's number and
    // inviting them to confirm — not a closed sale. The session stays ACTIVE so
    // the shopper's tap can reach POST /api/bargain/accept, the only path that
    // mints the discount code. Marking it 'accepted' here stranded the deal with
    // no code (the accept route can only claim an active session).
    const sessionStatus: string =
      result.decision === 'reject' ? 'rejected' : 'active'

    // Roll back the attempt if the turn doesn't consume it
    const effectiveAttemptsUsed = isNoConsumeTurn ? attemptsUsed - 1 : attemptsUsed

    if (isNoConsumeTurn) {
      await prisma.bargainSession.update({
        where: { id: bargainSession.id },
        data: { attemptsUsed: { decrement: 1 } },
      })
    }

    // Deterministic final safety validator — the offer the customer is actually
    // shown is always within [minPrice, originalPrice] regardless of AI output.
    const safeCounter =
      result.decision === 'chat' || result.counterOffer == null
        ? null
        : clampOfferToSafety({
            originalPrice: bargainSession.originalPrice,
            minPrice,
            suggested: result.counterOffer,
          })

    // Funnel analytics (prod-only; fire-and-forget inserts, never customer
    // message content). Record the deterministic intent/objection signals and
    // any below-floor offers so the merchant sees negotiation behavior.
    // Fired concurrently and handed to Vercel's waitUntil — `track` inserts are
    // independent and never delay the shopper's reply.
    const analyticsEvents: Promise<void>[] = []
    if (intentAnalysis.intent !== 'UNKNOWN' && intentAnalysis.intent !== 'GENERIC_CHAT') {
      analyticsEvents.push(track({
        name: 'cartgain_intent_detected',
        storeId: bargainSession.storeId,
        properties: { intent: intentAnalysis.intent },
      }))
    }
    if (intentAnalysis.objection) {
      analyticsEvents.push(track({
        name: 'cartgain_objection_detected',
        storeId: bargainSession.storeId,
        properties: { objection: intentAnalysis.objection },
      }))
    }
    if (intentAnalysis.intent === 'PRODUCT_QUESTION') {
      analyticsEvents.push(track({
        name: 'cartgain_product_question',
        storeId: bargainSession.storeId,
        properties: { hasVerifiedContext: productCtx?.fetchFailed === false && (productCtx?.description?.length ?? 0) > 0 },
      }))
    }
    if (customerOffer != null && customerOffer < minPrice) {
      analyticsEvents.push(track({
        name: 'cartgain_offer_below_floor',
        storeId: bargainSession.storeId,
        properties: {},
      }))
    }
    // §36 funnel analytics — every priced turn + the negotiation round counter.
    if (customerOffer != null) {
      analyticsEvents.push(track({
        name: 'cartgain_customer_offer',
        storeId: bargainSession.storeId,
        properties: { aboveFloor: customerOffer >= minPrice },
      }))
      analyticsEvents.push(track({
        name: 'cartgain_negotiation_round',
        storeId: bargainSession.storeId,
        properties: { round: attemptsUsed, remaining: attemptsRemaining },
      }))
    }
    // §24 — a coupon mention when stacking is disabled is a policy-relevant
    // signal worth seeing, even though the offer itself stays live (the ACCEPT
    // layer enforces the block).
    if (couponMentioned && !couponsAllowed) {
      analyticsEvents.push(track({
        name: 'cartgain_coupon_stack_attempt_detected',
        storeId: bargainSession.storeId,
        properties: {},
      }))
    }
    if (aiSource === 'fallback' || aiSource === 'emergency') {
      analyticsEvents.push(track({
        name: 'cartgain_ai_fallback',
        storeId: bargainSession.storeId,
        properties: {
          source: aiSource,
          failure: aiFailure,
          model: aiModel,
          latencyMs: aiLatencyMs,
        },
      }))
    }
    const prepaidSavingValue = paymentConfig ? prepaidSaving(paymentConfig) : null
    if (paymentConfig && paymentConfig.enabled && prepaidSavingValue != null && prepaidSavingValue > 0) {
      analyticsEvents.push(track({
        name: 'cartgain_prepaid_incentive_shown',
        storeId: bargainSession.storeId,
        properties: {
          sessionId: bargainSession.id,
          intent: paymentIntent,
          savingPercent: prepaidSavingValue ?? 0,
          returningCustomer: customerMemory.recognized,
        },
      }))
    }
    // Analytics never sits on the shopper's critical path. Calls are started
    // immediately so merchant metrics stay complete, but Vercel keeps them
    // running after the reply is returned.
    if (result.decision === 'accept') {
      analyticsEvents.push(track({
        name: 'cartgain_offer_approved',
        storeId: bargainSession.storeId,
        properties: {},
      }))
    } else if (result.decision === 'reject') {
      analyticsEvents.push(track({
        name: 'cartgain_offer_rejected',
        storeId: bargainSession.storeId,
        properties: { reason: (result.metadata as any)?.reason ?? 'ai_rejected' },
      }))
    }
    waitUntil(Promise.all(analyticsEvents).catch(() => {}))

    // ── PRODUCT RECOMMENDATION LAYER ──
    // When the store enables it AND this turn reads as a recovery signal (an
    // explicit ask for alternatives, product discovery, a budget that sits under
    // the floor, or a lowball), attach REAL, verified catalog cards to the reply.
    // Cards are built server-side from Shopify and sanitized so no merchant
    // financial secret (floor / margin / max discount) ever reaches the customer.
    let recommendations: RecommendationCard[] | null = null
    let recoReason: RecommendationReason | null = null
    let recoDecision: RecommendationDecision = 'DO_NOT_RECOMMEND'
    let recommendationHistory = recoHistory
    const recoEnabled = recoEnabledForMessages(config)

    // Add-on / different-product ask ("one speaker too", "also want X"): show
    // matching catalog options instead of repeating the current-product bulk quote.
    if (recoEnabled && addOnDifferentProduct && !recommendations) {
      const addOnNeed = intentAnalysis.need ?? extractNeed(interpretedMessage) ?? interpretedMessage
      try {
        const endAddOnReco = bargainRequestMetrics.startTimer('recommendations')
        const outcome = await searchRecommendations(
          {
            store: bargainSession.store,
            shopifyProductId: bargainSession.shopifyProductId,
            currency: bargainSession.store.currency,
            budget: intentAnalysis.budget ?? null,
            need: addOnNeed,
          },
          catalogFetcher,
          bargainSession.originalPrice,
          {
            history: recoHistory,
            strictBudget: intentAnalysis.budget != null,
            reason: 'requested',
            limit: 3,
            purchasedProductIds: customerMemory.purchasedProductIds ?? null,
            customerMemory: {
              purchasedProductIds: customerMemory.purchasedProductIds ?? null,
              preferredCategories: customerMemory.preferredCategories ?? null,
              priceBand: customerMemory.priceBand,
              averageAcceptedDiscountPercent: customerMemory.averageAcceptedDiscountPercent,
            },
          },
        )
        endAddOnReco()
        if (outcome.cards.length > 0) {
          recommendations = outcome.cards
          recoReason = 'requested'
          recoDecision = 'RECOMMEND_ALTERNATIVES'
          recommendationHistory = withRecommendationShown(recoHistory, {
            productIds: recommendations.map((card) => card.productId),
            reason: recoReason,
            decision: recoDecision,
          })
          await track({
            name: 'cartgain_recommendation_shown',
            storeId: bargainSession.storeId,
            properties: {
              sessionId: bargainSession.id,
              reason: 'addon',
              count: recommendations.length,
              productIds: recommendations.map((c) => c.productId),
              prices: recommendations.map((c) => c.price),
              returningCustomer: customerMemory.recognized,
            },
          })
        }
      } catch {
        // ignore add-on recommendation failure
      }
    }

    if (intentAnalysis.budget != null) {
      await track({
        name: 'cartgain_budget_detected',
        storeId: bargainSession.storeId,
        properties: {
          budget: intentAnalysis.budget,
          budgetType: intentAnalysis.budgetType ?? undefined,
          aboveFloor: intentAnalysis.budget >= minPrice,
        },
      })
    }
    if (intentAnalysis.need != null) {
      await track({
        name: 'cartgain_need_detected',
        storeId: bargainSession.storeId,
        properties: { need: intentAnalysis.need },
      })
    }

    if (recoEnabled) {
      const budget = intentAnalysis.budget ?? null
      const eligibility = decideRecommendation({
        intent: intentAnalysis,
        message: interpretedMessage,
        sessionStatus,
        engineDecision: result.decision,
        walkout: isWalkout,
        acceptingDeal: result.decision === 'accept' || sessionStatus === 'accepted',
        purchased: false,
        budget,
        minPrice,
        history: recoHistory,
      })
      recoDecision = eligibility.decision
      if (allowsRecommendations(recoDecision)) {
        const aiRequested = (result.metadata as any)?.recommendationsRequested === true
        recoReason = eligibility.decision === 'SHOW_COMPLEMENTARY_PRODUCT'
          ? 'complementary'
          : recommendationReason(intentAnalysis.intent, aiRequested, budget, customerOffer, minPrice)
        if (!recoReason && eligibility.decision === 'RECOMMEND_ALTERNATIVES') {
          recoReason = budget != null ? 'budget' : 'requested'
        }
      }
      if (recoReason) {
        const similarProductRaw = !productCtx || productCtx.fetchFailed ? null : {
          id: bargainSession.shopifyProductId,
          title: productCtx.title,
          product_type: productCtx.productType,
          vendor: productCtx.vendor,
          tags: (productCtx.tags ?? []).join(','),
          status: 'active',
          variants: (productCtx.variants ?? []).map((v) => ({
            id: v.variantId,
            title: v.title,
            price: v.price,
            available: v.available,
          })),
        }
        const endRecommendations = bargainRequestMetrics.startTimer('recommendations')
        const outcome = await searchRecommendations(
          {
            store: bargainSession.store,
            shopifyProductId: bargainSession.shopifyProductId,
            currency: bargainSession.store.currency,
            budget,
            need: intentAnalysis.need ?? null,
          },
          catalogFetcher,
          bargainSession.originalPrice,
          {
            history: recoHistory,
            strictBudget: budget != null,
            objection: intentAnalysis.objection,
            similarProductRaw,
            reason: recoReason,
            limit: 2,
            purchasedProductIds: customerMemory.purchasedProductIds ?? null,
            customerMemory: {
              purchasedProductIds: customerMemory.purchasedProductIds ?? null,
              preferredCategories: customerMemory.preferredCategories ?? null,
              priceBand: customerMemory.priceBand,
              averageAcceptedDiscountPercent: customerMemory.averageAcceptedDiscountPercent,
            },
          },
        )
        endRecommendations()
        recommendations = outcome.cards.length > 0 ? outcome.cards : null
        if (recommendations) {
          recommendationHistory = withRecommendationShown(recoHistory, {
            productIds: recommendations.map((card) => card.productId),
            reason: recoReason,
            decision: recoDecision,
          })
          await track({
            name: 'cartgain_recommendation_shown',
            storeId: bargainSession.storeId,
            properties: {
              sessionId: bargainSession.id,
              reason: recoReason,
              decision: recoDecision,
              count: recommendations.length,
              productIds: recommendations.map((c) => c.productId),
              prices: recommendations.map((c) => c.price),
              returningCustomer: customerMemory.recognized,
              budget: budget ?? undefined,
              need: intentAnalysis.need ?? undefined,
            },
          })
        }
      }
    }

    // ── Cart value optimization: free-shipping threshold nudge ──
    // When the merchant has configured a free-shipping threshold and the shopper
    // is below it, suggest affordable products that would unlock free shipping.
    // This is a value-add (saves the shopper money) rather than a deeper discount
    // (protects margin). Only triggers when shipping awareness is on and the
    // negotiated/cart subtotal sits below the threshold.
    let shippingUpsell: { cards: RecommendationCard[]; remaining: number; units: number | null } | null = null
    if (shippingConfig.enabled && shippingConfig.freeThreshold != null && shippingConfig.freeThreshold > 0) {
      const cartSubtotal = verifiedCartContext?.subtotal ?? bargainSession.originalPrice
      if (cartSubtotal < shippingConfig.freeThreshold) {
        const remaining = shippingConfig.freeThreshold - cartSubtotal
        try {
          const endShippingReco = bargainRequestMetrics.startTimer('shipping_threshold_recommendations')
          const shippingOutcome = await searchRecommendations(
            {
              store: bargainSession.store,
              shopifyProductId: bargainSession.shopifyProductId,
              currency: bargainSession.store.currency,
              budget: round2(remaining * 0.95), // only products at or below the remaining gap
              need: null,
            },
            catalogFetcher,
            bargainSession.originalPrice,
            {
              history: recoHistory,
              strictBudget: true,
              reason: 'requested',
              limit: 2,
              purchasedProductIds: customerMemory.purchasedProductIds ?? null,
              customerMemory: {
                purchasedProductIds: customerMemory.purchasedProductIds ?? null,
                preferredCategories: customerMemory.preferredCategories ?? null,
                priceBand: customerMemory.priceBand,
                averageAcceptedDiscountPercent: customerMemory.averageAcceptedDiscountPercent,
              },
            },
          )
          endShippingReco()
          if (shippingOutcome.cards.length > 0) {
            shippingUpsell = {
              cards: shippingOutcome.cards,
              remaining: round2(remaining),
              units: null,
            }
            await track({
              name: 'cartgain_shipping_threshold_shown',
              storeId: bargainSession.storeId,
              properties: {
                sessionId: bargainSession.id,
                subtotal: cartSubtotal,
                freeThreshold: shippingConfig.freeThreshold,
                remainingForFreeShipping: round2(remaining),
                count: shippingOutcome.cards.length,
                productIds: shippingOutcome.cards.map((c) => c.productId),
              },
            })
          }
        } catch {
          // ignore shipping recommendation failure
        }
      }
    }

    const stopMetadata = hasRecommendationStopRequest(interpretedMessage)
      ? recommendationStoppedMetadata()
      : null
    if (stopMetadata?.recommendationStoppedAt) {
      recommendationHistory = {
        ...recommendationHistory,
        stoppedAt: String(stopMetadata.recommendationStoppedAt),
      }
    }

    const recommendationMetadata = {
      ...(recommendations && recoReason
        ? recommendationShownMetadata({
            productIds: recommendations.map((card) => card.productId),
            reason: recoReason,
            decision: recoDecision,
          })
        : {}),
      ...(stopMetadata ?? {}),
    }

    const finalIntelligenceStartedAt = Date.now()
    intelligence = buildBargainIntelligence({
      message: interpretedMessage,
      history: intelligenceHistory,
      intent: intentAnalysis,
      claims: claimAssessment,
      product: productCtx,
      signals: shopperSignals,
      liveTurn,
      adaptive,
      sessionMemory: ctx.sessionMemory,
      customerOffer,
      offerStructure: effectiveOfferStructure,
      proposedPrice: safeCounter ?? undefined,
      originalPrice: bargainSession.originalPrice,
      minPrice,
      attemptsUsed: effectiveAttemptsUsed,
      maxAttempts: config.maxAttempts,
      sessionStatus,
      emergencyPaused: config.emergencyPaused === true,
      campaignActive,
      recommendationsEnabled: recoEnabledForMessages(config),
      recommendationAvailable: (recommendations ?? []).length > 0,
      goal: goalCtx,
      couponMentioned,
      couponsAllowed,
      needHumanSupport: isAbuseNoConsume || intentAnalysis.needHumanSupport,
      dealAccepted: sessionStatus === 'accepted',
      pendingAccept: result.decision === 'accept',
      checkoutStarted: Boolean(bargainSession.checkoutOpenedAt),
      durationMs: Date.now() - finalIntelligenceStartedAt,
    })
    turnMetadata = {
      ...turnMetadata,
      bargainIntelligence: intelligence.metadata,
      publicIntelligence: publicIntelligenceView(intelligence),
    }
    bargainRequestMetrics.record('offer_intelligence', intelligence.metadata.durationMs)
    await track({
      name: 'cartgain_bargain_intelligence_turn',
      storeId: bargainSession.storeId,
      properties: {
        sessionId: bargainSession.id,
        schemaVersion: intelligence.metadata.schemaVersion,
        state: intelligence.metadata.conversationState,
        previousState: intelligence.metadata.previousState,
        transitionValid: intelligence.metadata.stateTransitionValid,
        strategy: intelligence.metadata.strategy,
        priority: intelligence.metadata.priority,
        readiness: intelligence.metadata.readiness,
        objectionCategory: intelligence.metadata.objectionCategory,
        recommendation: intelligence.metadata.recommendation,
        validationChecked: intelligence.validation.checked,
        validationReason: intelligence.metadata.validationReason,
        floorSafe: intelligence.metadata.floorSafe,
        agentCount: intelligence.metadata.agentCount,
        llmCalls: 0,
        durationMs: intelligence.metadata.durationMs,
        trendUsed: Boolean(trendPrompt),
        trendRegion: trendPrompt ? trendRegion : null,
        experimentArm: bargainSession.experimentArm ?? 'legacy',
        dualAgentEnabled: isFeatureEnabled('BARGAIN_DUAL_AGENT'),
        offerBasis: offerView.basis,
        offerClarificationNeeded: offerView.needsClarification,
      },
    })

    let customerReply = result.reply
    const discoveryRequested =
      !stopMetadata &&
      (intentAnalysis.intent === 'PRODUCT_DISCOVERY' ||
        intentAnalysis.intent === 'RECOMMENDATION_REQUEST' ||
        liveTurn.mode === 'discovery')
    if (recoEnabled && addOnDifferentProduct && recommendations && recommendations.length > 0) {
      const itemLabel = recommendations.length === 1 ? 'option' : 'options'
      customerReply = `${customerReply} I can also show ${recommendations.length} ${itemLabel} from the catalog that fit what you asked for.`
    } else if (recoEnabled && discoveryRequested) {
      if (recommendations && recommendations.length > 0) {
        const need = (intentAnalysis.need ?? '').toLowerCase().trim()
        const firstNeedWord = need.split(/\s+/)[0] ?? ''
        const exactMatch = firstNeedWord.length > 2 && recommendations.some((card) =>
          card.title.toLowerCase().includes(firstNeedWord),
        )
        customerReply = `${customerReply} ${uiText(lang, exactMatch ? 'catalog_exact_match' : 'catalog_options_found')}`
      } else {
        customerReply = `${customerReply} ${uiText(lang, 'catalog_no_match')}`
      }
    } else if (recoEnabled && !stopMetadata && recoReason === 'complementary' && recommendations && recommendations.length > 0) {
      customerReply = `${customerReply} ${uiText(lang, 'catalog_addons')}`
    }

    let terminalRetention: IssuedBargainCode | null = null
    if (sessionStatus === 'rejected') {
      const finalQuote = finalQuoteFor(bargainSession, minPrice)
      terminalRetention = await issueRetentionForPlatform(platform, bargainSession.id, safeCounter ?? finalQuote)
      customerReply = terminalRetention
        ? withFinalCode(result.reply, lang, terminalRetention, bargainSession.store.currency)
        : `${result.reply} ${uiText(lang, 'farewell_friendly')}`
    }

    // Track offer in session memory history
    if (ctx.sessionMemory) {
      const offerEntry = safeCounter != null
        ? { price: safeCounter, direction: 'merchant' as const, accepted: false }
        : null
      const customerBid = customerOffer
      const updatedHistory = [...(ctx.sessionMemory.offerHistory ?? [])]
      if (customerBid != null && Number.isFinite(customerBid)) {
        updatedHistory.push({ price: customerBid, direction: 'customer', accepted: false })
      }
      if (offerEntry) {
        updatedHistory.push(offerEntry)
      }
      // Mark accepted if deal was accepted
      if (result.decision === 'accept' && updatedHistory.length > 0) {
        updatedHistory[updatedHistory.length - 1].accepted = true
      }
      ctx.sessionMemory = { ...ctx.sessionMemory, offerHistory: updatedHistory.slice(-10) }
    }
    ctx.sessionMemory = rememberRecentAiReply(ctx.sessionMemory, customerReply) ?? ctx.sessionMemory
    turnMetadata = {
      ...turnMetadata,
      sessionMemory: ctx.sessionMemory,
    }

    const conversationState = intelligence.state.current
    const engineResponse = publicEngineResponseFor(
      result.decision,
      customerReply,
      safeCounter,
      conversationState,
      {
        tactic: result.tactic,
        detectedIntent: intentAnalysis.intent,
        detectedObjection: intentAnalysis.objection,
        internalReasoningCategory: intentAnalysis.category,
        requiresEscalation: intentAnalysis.needHumanSupport,
        source: 'production_offer',
      },
    )

    let persistedTurn: [unknown, unknown, unknown]
    try {
      persistedTurn = await prisma.$transaction([
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'customer', content: data.message,
            offeredPrice: customerOffer ?? null,
            metadata: {
              ...turnMetadata,
              ...(bulkQuantity ? { bulkQuantity } : {}),
              ...(couponMentioned ? { couponMentioned: true } : {}),
              ...(paymentConfig.enabled && paymentIntent !== 'unknown' ? { paymentIntent } : {}),
            } as any,
          },
        }),
        prisma.bargainMessage.create({
          data: {
            sessionId: bargainSession.id, role: 'ai', content: customerReply,
            // Financial safety: a pure-chat reply (no AI counter) must NOT
            // persist `offeredPrice` — otherwise `minPrice` would be written as an
            // accept-able offer and the customer could lock the floor without the
            // AI ever offering it. Only real counters (decision counter/accept)
            // carry an offeredPrice.
            offeredPrice: safeCounter,
            metadata: { ...turnMetadata, decision: result.decision, tactic: result.tactic, sentiment: result.sentiment, ...(result.metadata ?? {}), ...(terminalRetention ? { discountCode: terminalRetention.code } : {}), ...recommendationMetadata, engineResponse } as any,
          },
        }),
        prisma.bargainSession.update({
          where: { id: bargainSession.id },
          data: {
            currentOffer: customerOffer ?? bargainSession.currentOffer,
            status: sessionStatus,
            finalPrice: result.decision === 'accept' ? (safeCounter ?? customerOffer ?? bargainSession.currentOffer) : null,
            lastAiSource: aiSource,
            lastAiModel: aiModel,
            lastAiFailure: aiFailure,
          },
        }),
      ]) as [unknown, unknown, unknown]
    } catch (error) {
      await prisma.bargainTurnClaim.delete({
        where: { sessionId_turnId: { sessionId: bargainSession.id, turnId: turnId! } },
      }).catch(() => {})
      throw error
    }
    const [customerMsg, aiMsg, updatedSession] = persistedTurn as [any, any, any]

    if (learningResolved) {
      await recordLearningEvent({
        storeId: bargainSession.storeId,
        sessionId: bargainSession.id,
        environment: (bargainSession as any).environment === 'demo' ? 'demo' : 'production',
        eventType: 'offer_turn',
        strategy: learningResolved.selection.appliedStrategy,
        baselineStrategy: learningResolved.selection.baselineStrategy,
        version: learningResolved.selection.version,
        contextKey: learningResolved.selection.contextKey,
        mode: learningResolved.selection.mode,
        intent: intentAnalysis.intent,
        objection: intentAnalysis.objection,
        originalPrice: bargainSession.originalPrice,
        floorPrice: minPrice,
        offer: customerOffer,
        budget: intentAnalysis.budget,
        recommendationEligible: learningResolved.selection.features.recommendationEligible,
        value: safeCounter,
        dedupeKey: `turn:${bargainSession.id}:${bargainSession.messages.filter((m: any) => m.role === 'customer' || m.role === 'ai').length}:${result.decision}`,
        properties: {
          decision: result.decision,
          tactic: result.tactic ?? null,
          counterOffer: safeCounter,
          candidate: learningResolved.selection.strategy,
          exploration: learningResolved.selection.isExploration,
          behavior: adaptive.behavior,
          trend: adaptive.trend,
          liveTurnMode: liveTurn.mode,
        },
        agentSource: aiSource,
        agentModel: aiModel,
        latencyMs: aiLatencyMs,
        failureCategory: aiFailure,
      })
    }

    // Shipping transparency (Module 4) — deterministic total + truthful
    // free-shipping value-add for the widget, computed from the standing price.
    // Never carries the floor. Omitted entirely when the feature is off.
    const shippingView = shippingConfig.enabled
      ? (() => {
          const quote = computeShipping({
            config: shippingConfig,
            unitPrice: terminalRetention?.finalPrice ?? safeCounter ?? bargainSession.originalPrice,
            quantity: bulkQuantity ?? 1,
          })
          return { ...quote, upsell: shippingUpsellLine(quote, currencySymbol, { config: shippingConfig }) }
        })()
      : null

    return NextResponse.json({
      reply: customerReply,
      decision: result.decision,
      counterOffer: safeCounter,
      conversationState,
      detectedIntent: intentAnalysis.intent,
      ...(intentAnalysis.objection ? { detectedObjection: intentAnalysis.objection } : {}),
      objectionCategory: intentAnalysis.category,
      engineResponse,
      negotiationIntelligence: publicIntelligenceView(intelligence),
      offerInterpretation: offerView,
      sessionStatus,
      finalPrice: updatedSession.finalPrice,
      ...(terminalRetention
        ? {
            discountCode: terminalRetention.code,
            finalPrice: terminalRetention.finalPrice,
            purchaseUrl: terminalRetention.purchaseUrl,
            claimUrl: bargainSession.claimToken ? buildBargainClaimUrl(bargainSession.claimToken) : null,
          }
        : {}),
      sessionId: bargainSession.id,
      // §10 floor-reached: backend-determined, boolean-only. Tells the UI the
      // AI just presented its best (= last) price so the customer gets a
      // "Final offer" frame. NEVER carries the floor amount itself; the client
      // cannot compute or alter it.
      floorReached: terminalRetention != null || result.tactic === 'final_offer',
      // Rounds spent, straight from the session row. A COUNT only — the UI
      // renders it as a round meter. It is the post-transaction value, so an
      // abuse turn that was rolled back below is reported correctly.
      attemptsUsed: effectiveAttemptsUsed,
      goal: publicGoalView(goalCtx),
      ...(shippingView ? { shipping: shippingView } : {}),
      ...(shippingUpsell
        ? {
            shippingUpsell: {
              remaining: shippingUpsell.remaining,
              cards: shippingUpsell.cards.map((c) => ({
                productId: c.productId,
                title: c.title,
                price: c.price,
                imageUrl: c.imageUrl,
                productUrl: c.productUrl,
              })),
            },
          }
        : {}),
      ...(paymentConfig.enabled
        ? { payment: { intent: paymentIntent, prepaidSaving: prepaidSaving(paymentConfig) } }
        : {}),
      ...(isAbuseNoConsume ? { abuseDetected: true, abuseCategory: (result.metadata as any)?.category } : {}),
      ...(recoEnabled
        ? {
            recommendationDecision: recoDecision,
            recommendationHistory,
          }
        : {}),
      ...(recommendations && recoReason
        ? {
            recommendations,
            recommendationReason: recoReason,
            recommendationContext: {
              budget: intentAnalysis.budget ?? null,
              need: intentAnalysis.need ?? null,
              reason: recoReason,
            } satisfies RecommendationContext,
          }
        : {}),
    })
  } catch (error) {
    const validationResponse = handleValidationError(error)
    if (validationResponse) return validationResponse
    console.error('[BARGAIN_OFFER]', error)
    return NextResponse.json({ message: 'Something went wrong' }, { status: 500 })
  } finally {
    endTotal()
  }
}
