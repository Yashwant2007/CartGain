import { generateSecureToken, verifySecureToken } from '@/lib/links'

const CART_CONTEXT_AUTH_TTL_MS = 7 * 24 * 60 * 60 * 1000

type AuthContext = {
  platform: string
  cartToken: string
  cartId: string | null
  storeId: string | null
  currency: string
  lines: Array<{
    lineId: string
    productId: string | null
    variantId: string | null
    title: string
    quantity: number
    unitPrice: number
    lineTotal: number
  }>
  subtotal: number
  totalValue: number
  discountCodes: string[]
  customerEmail: string | null
  customerPhone: string | null
  customerId: string | null
  fingerprint: string | null
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function payload(context: AuthContext, requestedMode: unknown): string {
  return JSON.stringify({
    platform: context.platform,
    cartToken: context.cartToken,
    cartId: context.cartId,
    storeId: context.storeId,
    currency: context.currency,
    mode: typeof requestedMode === 'string' ? requestedMode : '',
    lines: context.lines.map((line) => ({
      lineId: line.lineId,
      productId: line.productId,
      variantId: line.variantId,
      title: line.title,
      quantity: line.quantity,
      unitPrice: round2(line.unitPrice),
      lineTotal: round2(line.lineTotal),
    })),
    subtotal: round2(context.subtotal),
    totalValue: round2(context.totalValue),
    discountCodes: context.discountCodes,
    customerEmail: context.customerEmail,
    customerPhone: context.customerPhone,
    customerId: context.customerId,
    fingerprint: context.fingerprint,
  })
}

export function createCartContextAuthToken(context: AuthContext, requestedMode: unknown): string {
  return generateSecureToken(payload(context, requestedMode))
}

export function verifyCartContextAuthToken(
  token: unknown,
  context: AuthContext,
  requestedMode: unknown,
): boolean {
  if (typeof token !== 'string' || !token) return false
  return verifySecureToken(token, CART_CONTEXT_AUTH_TTL_MS) === payload(context, requestedMode)
}
