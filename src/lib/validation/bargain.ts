import { z } from 'zod'
import { TREND_TOPIC_IDS } from '@/lib/bargain/trend/catalog'
import { TREND_REGION_VALUES } from '@/lib/bargain/trend/types'

// Re-export helpers from root validation module so bargain routes can import
// everything they need from `@/lib/validation/bargain`.
export {
  validateOrThrow,
  handleValidationError,
  ValidationError,
} from '@/lib/validation'

// ── Bargain config (merchant) ──

export const CLAIM_ITEM = z.string().trim().min(1, 'Claim cannot be empty').max(200, 'Claim is too long (max 200 chars)')
export const CLAIM_LIST = z.array(CLAIM_ITEM).max(50).default([])

// Merchant-approved FAQ the AI may answer from (stored as JSONB). Bounded so a
// merchant can never blow up the prompt or smuggle huge instruction blocks in.
export const FAQ_ITEM = z.object({
  question: z.string().trim().min(1, 'Question cannot be empty').max(160, 'Question is too long (max 160 chars)'),
  answer: z.string().trim().min(1, 'Answer cannot be empty').max(500, 'Answer is too long (max 500 chars)'),
})
export const FAQ_LIST = z.array(FAQ_ITEM).max(20, 'Maximum 20 FAQs').default([])

export const bargainConfigUpsertSchema = z.object({
  enabled: z.boolean().optional(),
  maxAttempts: z.number().int().min(1).max(10).optional(),
  aiPersona: z.enum(['friendly_shopkeeper', 'strict_negotiator', 'playful_friend']).optional(),
  shopkeeperPersonality: z.enum(['friendly_shopkeeper', 'strict_shopkeeper', 'playful_shopkeeper']).optional(),
  language: z.string().min(0).max(12).optional(),
  minProfitPercent: z.number().min(0).max(100).optional(),
  sessionTimeout: z.number().int().min(30).max(604800).optional(),
  // ── AI Salesperson: daily goal + dynamic strategy ──
  goalEnabled: z.boolean().optional(),
  goalType: z.enum(['orders', 'revenue']).optional(),
  goalTarget: z.number().positive().max(1_000_000).optional(),
  goalStartTime: z.string().datetime().nullable().optional(),
  goalEndTime: z.string().datetime().nullable().optional(),
  goalTimezone: z.string().min(1).max(64).nullable().optional(),
  dynamicStrategyEnabled: z.boolean().optional(),
  campaignName: z.string().max(60).nullable().optional(),
  campaignStart: z.string().datetime().nullable().optional(),
  campaignEnd: z.string().datetime().nullable().optional(),
  campaignMessage: z.string().max(250).nullable().optional(),
  // ── AI Salesperson: negotiation mode + product intelligence ──
  negotiationMode: z.enum(['conservative', 'balanced', 'flexible']).optional(),
  negotiationStyle: z.enum([
    'friendly_playful',
    'professional_premium',
    'firm_negotiator',
    'value_first',
    'budget_advisor',
    'strict_policy',
  ]).nullable().optional(),
  abuseStrictness: z.enum(['lenient', 'standard', 'strict']).optional(),
  approvedSellingPoints: CLAIM_LIST.optional(),
  disallowedClaims: CLAIM_LIST.optional(),
  merchantFaq: FAQ_LIST.optional(),
  recommendationsEnabled: z.boolean().optional(),
  alternativeRecommendationsEnabled: z.boolean().optional(),
  couponStackingEnabled: z.boolean().optional(),
  // ── Storefront engagement: product-page dwell nudge ──
  dwellNudgeEnabled: z.boolean().optional(),
  dwellSeconds: z.number().int().min(5).max(600).optional(),
  dwellReminderSeconds: z.number().int().min(5).max(600).optional(),
  // ── Shipping-aware negotiation (Module 4) ──
  shippingAwareEnabled: z.boolean().optional(),
  shippingFlatCost: z.number().min(0).max(1_000_000).nullable().optional(),
  freeShippingThreshold: z.number().min(0).max(1_000_000).nullable().optional(),
  // ── Payment-method-aware negotiation (Module 5) ──
  paymentAwareEnabled: z.boolean().optional(),
  prepaidIncentivePercent: z.number().min(0).max(30).nullable().optional(),
  // ── Bundle / multi-item negotiation (Module 6) ──
  bundleNegotiationEnabled: z.boolean().optional(),
  bundleDiscountPercent: z.number().min(0).max(90).nullable().optional(),
  trendIntelligenceEnabled: z.boolean().optional(),
  trendRegion: z.enum(TREND_REGION_VALUES as unknown as [string, ...string[]]).nullable().optional(),
  trendTopics: z.array(z.string().refine((id) => TREND_TOPIC_IDS.includes(id), 'Unknown trend topic')).max(8).nullable().optional(),
  trendExcludedTopics: z.array(z.string().refine((id) => TREND_TOPIC_IDS.includes(id), 'Unknown trend topic')).max(26).nullable().optional(),
  trendHumorEnabled: z.boolean().optional(),
  // ── Emergency controls (Module 8) ──
  emergencyPaused: z.boolean().optional(),
  aiPaused: z.boolean().optional(),
  // ── Accepted-deal follow-up (Phase 5) ──
  dealFollowupEnabled: z.boolean().optional(),
  dealFollowupDelaysMinutes: z.array(z.number().int().min(1).max(60 * 24 * 7)).max(5).nullable().optional(),
  dealFollowupMax: z.number().int().min(1).max(5).optional(),
})

export type BargainConfigUpsertInput = z.infer<typeof bargainConfigUpsertSchema>

// ── Bargain product override (merchant) ──

export const bargainProductUpsertSchema = z.object({
  shopifyProductId: z.string().min(1, 'shopifyProductId is required').max(100),
  variantId: z.string().max(100).optional(),
  productTitle: z.string().max(300).optional(),
  minPrice: z.number().positive().nullable().optional(),
  minProfitPercent: z.number().min(0).max(100).nullable().optional(),
  maxDiscountPercent: z.number().int().min(0).max(100).nullable().optional(),
  isBargainable: z.boolean().optional(),
  approvedSellingPoints: CLAIM_LIST.optional(),
  disallowedClaims: CLAIM_LIST.optional(),
  merchantFaq: FAQ_LIST.optional(),
})

export type BargainProductUpsertInput = z.infer<typeof bargainProductUpsertSchema>

export const bargainProductBulkUpsertSchema = z.object({
  products: z.array(bargainProductUpsertSchema).min(1).max(500),
})

export type BargainProductBulkUpsertInput = z.infer<typeof bargainProductBulkUpsertSchema>

// ── Customer-facing bargain APIs ──

export const bargainStartSchema = z.object({
  storeId: z.string().min(1, 'storeId is required').max(100),
  shopifyProductId: z.string().min(1, 'shopifyProductId is required').max(100),
  variantId: z.string().max(100).nullish(),
  originalPrice: z.number().positive('originalPrice must be positive'),
  currency: z.string().length(3).optional().default('INR'),
  language: z.string().max(12).optional().default('auto'),
  cartToken: z.string().max(200).nullish(),
  customerEmail: z.string().email().nullish().or(z.literal('')),
  customerPhone: z.string().max(20).nullish().or(z.literal('')),
  customerName: z.string().max(200).nullish().or(z.literal('')),
  customerFingerprint: z.string().min(8, 'customerFingerprint is required').max(128).nullish(),
  sessionToken: z.string().max(500).nullish(),
  platform: z.enum(['shopify', 'woocommerce']).optional(),
  cartContext: z.unknown().optional(),
  productDescription: z.string().max(5000).nullish(),
  productTitle: z.string().max(300).nullish(),
})

export type BargainStartInput
 = z.infer<typeof bargainStartSchema>

export const bargainOfferSchema = z.object({
  sessionId: z.string().min(1, 'sessionId is required').max(100),
  message: z.string().min(1, 'Message is required').max(500),
  turnId: z.string().max(100).nullish(),
  customerFingerprint: z.string().min(8, 'customerFingerprint is required').max(128).nullish(),
  customerEmail: z.string().email().nullish().or(z.literal('')),
  cartToken: z.string().max(200).nullish(),
  sessionToken: z.string().max(500).nullish(),
  platform: z.enum(['shopify', 'woocommerce']).optional(),
  cartContext: z.unknown().optional(),
})

export type BargainOfferInput = z.infer<typeof bargainOfferSchema>

export const bargainAcceptSchema = z.object({
  sessionId: z.string().min(1, 'sessionId is required').max(100),
  customerFingerprint: z.string().min(8, 'customerFingerprint is required').max(128).nullish(),
  customerEmail: z.string().email().nullish().or(z.literal('')),
  cartToken: z.string().max(200).nullish(),
  sessionToken: z.string().max(500).nullish(),
  quoteToken: z.string().max(500).nullish(),
  platform: z.enum(['shopify', 'woocommerce']).optional(),
})

export type BargainAcceptInput = z.infer<typeof bargainAcceptSchema>

export const bargainCheckoutOpenSchema = z.object({
  sessionId: z.string().min(1, 'sessionId is required').max(100),
  customerFingerprint: z.string().min(8, 'customerFingerprint is required').max(128).nullish(),
  customerEmail: z.string().email().nullish().or(z.literal('')),
  cartToken: z.string().max(200).nullish(),
  sessionToken: z.string().max(500).nullish(),
})

export type BargainCheckoutOpenInput = z.infer<typeof bargainCheckoutOpenSchema>

export const bargainRecommendEventSchema = z.object({
  sessionId: z.string().min(1, 'sessionId is required').max(100),
  action: z.enum(['viewed', 'clicked', 'added', 'dismissed', 'rejected']),
  productId: z.string().min(1, 'productId is required').max(100),
  variantId: z.string().max(100).nullish(),
  customerFingerprint: z.string().min(8, 'customerFingerprint is required').max(128).nullish(),
  customerEmail: z.string().email().nullish().or(z.literal('')),
  cartToken: z.string().max(200).nullish(),
  sessionToken: z.string().max(500).nullish(),
})

export type BargainRecommendEventInput = z.infer<typeof bargainRecommendEventSchema>

// ── Analytics query params ──

export const bargainSessionQuerySchema = z.object({
  storeId: z.string().min(1).max(100),
  status: z.enum(['active', 'accepted', 'rejected', 'expired', 'abandoned']).optional(),
  cursor: z.string().max(100).optional(),
  take: z.coerce.number().int().min(1).max(200).optional().default(50),
})

export type BargainSessionQueryInput = z.infer<typeof bargainSessionQuerySchema>
