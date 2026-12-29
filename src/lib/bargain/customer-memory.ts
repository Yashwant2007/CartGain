import { Prisma } from '@prisma/client'
import prisma from '@/lib/db'

export interface CustomerMemoryProfile {
  recognized: boolean
  identityMatchedBy: string[]
  purchaseCount: number
  firstPurchaseAt: Date | null
  lastPurchaseAt: Date | null
  purchaseFrequencyPerMonth: number
  purchasedProductIds: string[]
  purchasedProductTitles: string[]
  acceptedOfferCount: number
  rejectedOfferCount: number
  averageAcceptedDiscountPercent: number | null
  priceBand: { min: number | null; max: number | null }
  preferredCategories: string[]
  frequentlyExploredProducts: string[]
  lastBoughtTitle: string | null
  lastBoughtPrice: number | null
  lastBoughtAt: Date | null
  repeatPurchaseLikely: boolean
}

export interface CustomerMemoryInput {
  storeId: string
  customerEmail?: string | null
  customerPhone?: string | null
  customerId?: string | null
  cartToken?: string | null
  customerFingerprint?: string | null
}

const MAX_HISTORY_MONTHS = 18
const RECENT_PURCHASE_WINDOW_DAYS = 90
const MAX_CATEGORIES = 5
const MAX_EXPLORED_PRODUCTS = 8
const MAX_PURCHASE_TITLES = 10

function normalizeId(value: string | null | undefined): string | null {
  if (!value || typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function toMinor(amount: number): number {
  return Math.round(amount * 100)
}

function fromMinor(minor: number): number {
  return Math.round(minor) / 100
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** Build a verified, store-scoped returning-buyer memory profile from identity-linked records. */
export async function resolveCustomerMemory(input: CustomerMemoryInput): Promise<CustomerMemoryProfile> {
  const storeId = input.storeId
  const customerEmail = normalizeId(input.customerEmail)
  const customerPhone = normalizeId(input.customerPhone)
  const customerId = normalizeId(input.customerId)
  const cartToken = normalizeId(input.cartToken)
  const customerFingerprint = normalizeId(input.customerFingerprint)

  const identityMatchedBy: string[] = []
  if (customerEmail) identityMatchedBy.push('email')
  if (customerPhone) identityMatchedBy.push('phone')
  if (customerId) identityMatchedBy.push('customerId')
  if (cartToken) identityMatchedBy.push('cartToken')
  if (customerFingerprint) identityMatchedBy.push('fingerprint')

  // Per-model columns only: BargainPurchaseMemory has customerId but no
  // customerFingerprint; BargainSession has customerFingerprint but no customerId.
  const purchaseOr: Prisma.BargainPurchaseMemoryWhereInput[] = []
  if (customerEmail) purchaseOr.push({ customerEmail })
  if (customerPhone) purchaseOr.push({ customerPhone })
  if (customerId) purchaseOr.push({ customerId })
  if (cartToken) purchaseOr.push({ cartToken })

  const sessionOr: Prisma.BargainSessionWhereInput[] = []
  if (customerEmail) sessionOr.push({ customerEmail })
  if (customerPhone) sessionOr.push({ customerPhone })
  if (cartToken) sessionOr.push({ cartToken })
  if (customerFingerprint) sessionOr.push({ customerFingerprint })

  if (sessionOr.length === 0) {
    return emptyProfile()
  }

  let purchasesRaw: unknown
  let sessionsRaw: unknown
  try {
    ;[purchasesRaw, sessionsRaw] = await Promise.all([
      purchaseOr.length > 0
        ? prisma.bargainPurchaseMemory.findMany({
            where: { storeId, OR: purchaseOr },
            orderBy: { purchasedAt: 'desc' },
            take: 50,
            select: {
              shopifyOrderId: true,
              shopifyProductId: true,
              variantId: true,
              productTitle: true,
              price: true,
              currency: true,
              purchasedAt: true,
              platform: true,
              platformProductId: true,
              platformOrderId: true,
            },
          })
        : [],
      prisma.bargainSession.findMany({
        where: {
          storeId,
          OR: sessionOr,
          status: { in: ['accepted', 'rejected', 'abandoned', 'expired'] },
        },
        orderBy: { startedAt: 'desc' },
        take: 20,
        select: {
          status: true,
          startedAt: true,
          originalPrice: true,
          finalPrice: true,
          shopifyProductId: true,
        },
      }),
    ])
  } catch (error) {
    console.warn(
      '[CUSTOMER_MEMORY] lookup failed; continuing without memory',
      error instanceof Error ? error.message : error,
    )
    return { ...emptyProfile(), identityMatchedBy }
  }

  const purchaseList = (Array.isArray(purchasesRaw) ? purchasesRaw : []) as Array<{
    shopifyOrderId: string
    shopifyProductId?: string | null
    productTitle?: string | null
    price?: number | null
    currency?: string | null
    purchasedAt: Date
  }>

  const sessionList = (Array.isArray(sessionsRaw) ? sessionsRaw : []) as Array<{
    status: string
    startedAt: Date
    originalPrice: number
    finalPrice?: number | null
    shopifyProductId: string
  }>

  if (purchaseList.length === 0 && sessionList.length === 0) {
    return { ...emptyProfile(), identityMatchedBy }
  }

  const now = new Date()
  const sortedPurchases = [...purchaseList].sort(
    (a, b) => b.purchasedAt.getTime() - a.purchasedAt.getTime(),
  )

  const purchaseCount = sortedPurchases.length
  const firstPurchaseAt =
    purchaseCount > 0
      ? new Date(Math.min(...sortedPurchases.map((p) => p.purchasedAt.getTime())))
      : null
  const lastPurchaseAt =
    purchaseCount > 0 ? new Date(sortedPurchases[0].purchasedAt.getTime()) : null

  // Frequency: purchases per month over the observed window (capped at MAX_HISTORY_MONTHS)
  const windowStart = firstPurchaseAt
    ? new Date(Math.max(now.getTime() - MAX_HISTORY_MONTHS * 30 * 24 * 60 * 60 * 1000, firstPurchaseAt.getTime()))
    : now
  const monthsObserved = Math.max(1, (now.getTime() - windowStart.getTime()) / (30 * 24 * 60 * 60 * 1000))
  const purchaseFrequencyPerMonth = round2(purchaseCount / monthsObserved)

  // Purchased product IDs / titles
  const purchasedProductIds: string[] = []
  const purchasedProductTitles: string[] = []
  const seenProductIds = new Set<string>()
  const seenTitles = new Set<string>()
  for (const p of sortedPurchases) {
    if (p.shopifyProductId && !seenProductIds.has(p.shopifyProductId)) {
      seenProductIds.add(p.shopifyProductId)
      purchasedProductIds.push(p.shopifyProductId)
    }
    if (p.productTitle?.trim() && !seenTitles.has(p.productTitle.trim())) {
      seenTitles.add(p.productTitle.trim())
      purchasedProductTitles.push(p.productTitle.trim())
    }
  }

  // Last bought
  const lastBought = sortedPurchases[0]
  const lastBoughtTitle = lastBought?.productTitle?.trim() ?? null
  const lastBoughtPrice = lastBought?.price != null ? round2(lastBought.price) : null
  const lastBoughtAt = lastBought?.purchasedAt ?? null

  // Accepted / rejected offers from past sessions
  const acceptedSessions = sessionList.filter((s) => s.status === 'accepted')
  const rejectedSessions = sessionList.filter((s) => s.status === 'rejected')

  const acceptedOfferCount = acceptedSessions.length
  const rejectedOfferCount = rejectedSessions.length

  // Average accepted discount percent
  const acceptedDiscounts: number[] = []
  for (const s of acceptedSessions) {
    if (s.finalPrice != null && s.originalPrice > 0) {
      acceptedDiscounts.push(((s.originalPrice - s.finalPrice) / s.originalPrice) * 100)
    }
  }
  const averageAcceptedDiscountPercent =
    acceptedDiscounts.length > 0
      ? round2(acceptedDiscounts.reduce((a, b) => a + b, 0) / acceptedDiscounts.length)
      : null

  // Price band from accepted offers (min/max accepted price)
  const acceptedPrices = acceptedSessions
    .map((s) => s.finalPrice)
    .filter((p): p is number => p != null && p > 0)
  const priceBand =
    acceptedPrices.length > 0
      ? {
          min: round2(Math.min(...acceptedPrices)),
          max: round2(Math.max(...acceptedPrices)),
        }
      : { min: null, max: null }

  // Preferred categories from purchased products (we only have productId, not type/tags here;
  // categories are inferred from product titles and are stored lightly)
  const preferredCategories: string[] = []
  // Derive lightweight category hints from titles (e.g., "serum", "moisturizer", "headphones")
  const categoryKeywords = [
    'serum', 'moisturizer', 'sunscreen', 'cleanser', 'toner', 'cream', 'lotion',
    'headphone', 'earphone', 'speaker', 'charger', 'cable', 'case', 'cover',
    'watch', 'bag', 'wallet', 'belt', 'shirt', 'dress', 'shoe', 'sneaker',
    'soap', 'shampoo', 'oil', 'powder', 'spray', 'brush', 'comb',
  ]
  const titleCategorySet = new Set<string>()
  for (const title of purchasedProductTitles) {
    const lower = title.toLowerCase()
    for (const kw of categoryKeywords) {
      if (lower.includes(kw) && !titleCategorySet.has(kw)) {
        titleCategorySet.add(kw)
        preferredCategories.push(kw)
        if (preferredCategories.length >= MAX_CATEGORIES) break
      }
    }
    if (preferredCategories.length >= MAX_CATEGORIES) break
  }

  // Frequently explored products (products bargained but not purchased, capped)
  const exploredProductIds: string[] = []
  const exploredSeen = new Set<string>()
  for (const s of sessionList) {
    if (s.status === 'accepted' || s.status === 'rejected') continue
    if (!exploredSeen.has(s.shopifyProductId)) {
      exploredSeen.add(s.shopifyProductId)
      exploredProductIds.push(s.shopifyProductId)
    }
  }
  const frequentlyExploredProducts = exploredProductIds.slice(0, MAX_EXPLORED_PRODUCTS)

  // Repeat purchase likely: purchased within last 90 days and has 2+ purchases
  const repeatPurchaseLikely =
    purchaseCount >= 2 &&
    lastPurchaseAt != null &&
    now.getTime() - lastPurchaseAt.getTime() <= RECENT_PURCHASE_WINDOW_DAYS * 24 * 60 * 60 * 1000

  return {
    recognized: true,
    identityMatchedBy,
    purchaseCount,
    firstPurchaseAt,
    lastPurchaseAt,
    purchaseFrequencyPerMonth,
    purchasedProductIds,
    purchasedProductTitles: purchasedProductTitles.slice(0, MAX_PURCHASE_TITLES),
    acceptedOfferCount,
    rejectedOfferCount,
    averageAcceptedDiscountPercent,
    priceBand,
    preferredCategories,
    frequentlyExploredProducts,
    lastBoughtTitle,
    lastBoughtPrice,
    lastBoughtAt,
    repeatPurchaseLikely,
  }
}

function emptyProfile(): CustomerMemoryProfile {
  return {
    recognized: false,
    identityMatchedBy: [],
    purchaseCount: 0,
    firstPurchaseAt: null,
    lastPurchaseAt: null,
    purchaseFrequencyPerMonth: 0,
    purchasedProductIds: [],
    purchasedProductTitles: [],
    acceptedOfferCount: 0,
    rejectedOfferCount: 0,
    averageAcceptedDiscountPercent: null,
    priceBand: { min: null, max: null },
    preferredCategories: [],
    frequentlyExploredProducts: [],
    lastBoughtTitle: null,
    lastBoughtPrice: null,
    lastBoughtAt: null,
    repeatPurchaseLikely: false,
  }
}

/** Compact prompt block injected into the bargaining AI context. Never reveals floors or internal pricing. */
export function customerMemoryPromptBlock(
  memory: CustomerMemoryProfile,
  currencySymbol: string,
): string | null {
  if (!memory.recognized) return null

  const lines: string[] = []
  lines.push(`The customer is a RETURNING BUYER.`)

  if (memory.lastBoughtTitle) {
    const price = memory.lastBoughtPrice != null ? `${currencySymbol}${memory.lastBoughtPrice.toFixed(2)}` : ''
    lines.push(
      `They previously bought "${memory.lastBoughtTitle}"${price ? ` for ${price}` : ''}${
        memory.lastBoughtAt ? ` on ${memory.lastBoughtAt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''
      }.`,
    )
  }

  if (memory.purchaseCount > 1) {
    lines.push(`They have made ${memory.purchaseCount} purchase(s) with this store.`)
  }

  if (memory.acceptedOfferCount > 0) {
    const avgDisc = memory.averageAcceptedDiscountPercent != null ? memory.averageAcceptedDiscountPercent.toFixed(0) : 'some'
    lines.push(
      `They have accepted ${memory.acceptedOfferCount} bargain deal(s) before (average discount around ${avgDisc}%).`,
    )
  }

  if (memory.rejectedOfferCount > 0) {
    lines.push(`They have rejected ${memory.rejectedOfferCount} bargain offer(s) before.`)
  }

  if (memory.repeatPurchaseLikely) {
    lines.push(`They bought recently (within ~90 days) — a repeat purchase is likely.`)
  }

  if (memory.preferredCategories.length > 0) {
    lines.push(`They seem interested in: ${memory.preferredCategories.join(', ')}.`)
  }

  // CRITICAL: Never auto-discount just because they are returning. State the boundary explicitly.
    lines.push(
      `Do NOT offer a better discount simply because they are a returning customer. Only negotiate within the merchant's defined limits. ` +
      `Use their history to personalize the conversation (greeting, recommendations, empathy), not to lower prices automatically.`,
    )

  return lines.join(' ')
}

/** Returns a short, warm greeting line for a returning buyer, or null when not recognized. */
export function returningCustomerGreeting(memory: CustomerMemoryProfile, currencySymbol: string): string | null {
  if (!memory.recognized || !memory.lastBoughtTitle) return null

  const price = memory.lastBoughtPrice != null ? `${currencySymbol}${memory.lastBoughtPrice.toFixed(2)}` : ''
  const when = memory.lastBoughtAt
    ? ` ${memory.lastBoughtAt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
    : ''

  const templates = [
    `Welcome back! Last time, you picked up "${memory.lastBoughtTitle}"${price ? ` for ${price}` : ''}${when}. Looking for something similar today?`,
    `Back for another deal? You previously checked out "${memory.lastBoughtTitle}"${price ? ` for ${price}` : ''}${when}. Here are a few upgrades worth exploring!`,
    `Welcome back, ${memory.lastBoughtTitle} was a great choice last time${when}. What can I help you find today?`,
  ]

  // Deterministic but varied: pick based on purchase count parity
  const index = memory.purchaseCount % templates.length
  return templates[index]
}

/** Products the customer has already purchased — used to avoid recommending repeats. */
export function purchasedProductIdSet(memory: CustomerMemoryProfile): Set<string> {
  return new Set(memory.purchasedProductIds)
}
