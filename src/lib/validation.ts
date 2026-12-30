import { z } from 'zod'
import { NextResponse } from 'next/server'

// ── Common helpers ──

export const nonEmptyString = (field: string) =>
  z.string().min(1, `${field} is required`).max(500, `${field} must be under 500 characters`)

export const urlOrDomain = z
  .string()
  .url('Must be a valid URL')
  .or(z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i, 'Must be a valid domain'))

// ── Auth schemas (extend auth-utils) ──

export { signupSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema } from './auth-utils'
export type { SignupInput, LoginInput, ForgotPasswordInput, ResetPasswordInput } from './auth-utils'

// ── Campaign schemas ──

export const campaignChannelSchema = z.enum(['email', 'whatsapp'])

export const campaignCreateSchema = z.object({
  storeId: nonEmptyString('storeId'),
  name: nonEmptyString('Campaign name').min(2, 'Campaign name must be at least 2 characters').max(100),
  channels: z.array(campaignChannelSchema).min(1, 'Select at least one channel'),
  aiOptimized: z.boolean().optional().default(true),
  sendDelay: z.number().int('Must be a whole number').min(1, 'Delay must be at least 1 minute').max(1440, 'Delay cannot exceed 24 hours').optional().default(15),
  followUpDelay: z.number().int().min(1).max(10080).optional().default(180),
  maxFollowUps: z.number().int().min(0).max(10).optional().default(2),
  discountEnabled: z.boolean().optional().default(false),
  discountType: z.enum(['percentage', 'fixed', 'free_shipping']).optional().nullable(),
  discountValue: z.number().positive('Discount value must be positive').optional().nullable(),
  discountCode: z.string().max(50).optional().nullable(),
  isActive: z.boolean().optional().default(true),
})

export const campaignUpdateSchema = campaignCreateSchema.partial()

export type CampaignCreateInput = z.infer<typeof campaignCreateSchema>
export type CampaignUpdateInput = z.infer<typeof campaignUpdateSchema>

// ── A/B Test schemas ──

export const abTestVariantSchema = z.object({
  subjectLine: z.string().min(1, 'Subject line is required').max(200),
  channels: z.array(campaignChannelSchema).min(1, 'Select at least one channel'),
  sendDelay: z.number().int().min(1).max(1440),
  followUps: z.number().int().min(0).max(5),
  discount: z.number().int().min(0).max(100).optional(),
})

export const abTestCreateSchema = z.object({
  name: nonEmptyString('Test name').min(2).max(100),
  variantA: abTestVariantSchema,
  variantB: abTestVariantSchema,
})

export type ABTestCreateInput = z.infer<typeof abTestCreateSchema>

// ── Store settings schemas ──

// A store domain/host that is safe to derive outbound URLs from. Accepts either
// a bare hostname or a full http(s) URL (the settings form defaults to
// "https://mystore.com"), but rejects private/local hosts and IP literals so a
// merchant cannot point server-side Shopify calls at an internal service or an
// attacker host (SSRF / access-token exfiltration). See assertAllowedShopifyHost
// in src/lib/shopify.ts for the outbound-request counterpart.
const STORE_DOMAIN_RE =
  /^(?:https?:\/\/)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?::\d{2,5})?(?:\/\S*)?$/i

function isPrivateStoreHost(value: string): boolean {
  const host = value
    .replace(/^https?:\/\//i, '')
    .split(/[/:?#]/)[0]
    .toLowerCase()
    .replace(/\.$/, '')
  if (!host) return true
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return true
  }
  // IPv6 literal or any bare IPv4 literal — never a legitimate store host.
  if (host.includes(':') || host.startsWith('[')) return true
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host)) return true
  return false
}

export const storeDomainSchema = z
  .string()
  .trim()
  .max(200)
  .refine((v) => v === '' || (STORE_DOMAIN_RE.test(v) && !isPrivateStoreHost(v)), {
    message: 'Must be a valid public store domain',
  })

export const storeUpdateSchema = z.object({
  name: nonEmptyString('Store name').min(2).max(100).optional(),
  domain: storeDomainSchema.optional(),
  country: z.string().min(2).max(2).optional(),
  timezone: z.string().max(50).optional(),
  currency: z.enum(['INR', 'USD', 'GBP', 'EUR', 'AED', 'CAD', 'AUD', 'SGD']).optional(),
  platform: z.enum(['shopify', 'woocommerce', 'magento', 'bigcommerce', 'custom']).optional(),
  webhookUrl: z.string().url('Invalid webhook URL').optional().or(z.literal('')),
  apiKey: z.string().max(500).optional(),
  apiSecret: z.string().max(500).optional(),
  // Optional per-store webhook signing secret (see Store.webhookSecret).
  webhookSecret: z.string().max(500).optional(),
})

export type StoreUpdateInput = z.infer<typeof storeUpdateSchema>

// ── Cart schemas ──

export const cartItemSchema = z.object({
  id: z.string().optional(),
  title: nonEmptyString('Item title'),
  quantity: z.number().int().positive('Quantity must be at least 1'),
  price: z.number().positive('Price must be positive'),
  image: z.string().url().optional().or(z.literal('')),
})

export const cartCreateSchema = z.object({
  storeId: nonEmptyString('storeId'),
  cartId: nonEmptyString('cartId'),
  customerId: z.string().max(100).optional(),
  customerEmail: z.string().email('Invalid customer email').optional().or(z.literal('')),
  customerPhone: z.string().max(20).optional().or(z.literal('')),
  customerName: z.string().max(200).optional().or(z.literal('')),
  items: z.array(cartItemSchema).min(1, 'At least one item is required'),
  totalValue: z.number().positive('Total value must be positive'),
  currency: z.string().length(3, 'Currency must be a 3-letter code').optional().default('INR'),
})

export type CartCreateInput = z.infer<typeof cartCreateSchema>

// ── Integration credentials schema ──

export const integrationCredentialsSchema = z.object({
  platform: z.enum(['shopify', 'woocommerce', 'magento', 'bigcommerce', 'custom']),
  apiKey: z.string().min(1, 'API key is required').max(500),
  apiSecret: z.string().min(1, 'API secret is required').max(500),
  webhookUrl: z.string().url('Invalid webhook URL').optional().or(z.literal('')),
})

export type IntegrationCredentialsInput = z.infer<typeof integrationCredentialsSchema>

// ── Shopify connect schema ──

export const shopifyConnectSchema = z.object({
  shop: z
    .string()
    .min(1, 'Shop domain is required')
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/, 'Must be a valid .myshopify.com domain'),
  storeId: nonEmptyString('storeId'),
})

export type ShopifyConnectInput = z.infer<typeof shopifyConnectSchema>

// ── Validation helper for API routes ──

export function validateOrThrow<T>(schema: z.ZodSchema<T>, data: unknown): T {
  const result = schema.safeParse(data)
  if (!result.success) {
    const firstError = result.error.errors[0]
    const field = firstError?.path?.length ? firstError.path.join('.') : 'request'
    const message = firstError?.message
      ? `${field}: ${firstError.message}`
      : 'Validation failed'
    throw new ValidationError(message, result.error.errors)
  }
  return result.data
}

export class ValidationError extends Error {
  public details: z.ZodIssue[]
  constructor(message: string, details: z.ZodIssue[]) {
    super(message)
    this.name = 'ValidationError'
    this.details = details
  }
}

export function handleValidationError(error: unknown) {
  if (error instanceof ValidationError) {
    return NextResponse.json(
      { error: error.message, message: error.message, errors: error.details.map(d => ({ field: d.path.join('.'), message: d.message })) },
      { status: 400 }
    )
  }
  return null
}
