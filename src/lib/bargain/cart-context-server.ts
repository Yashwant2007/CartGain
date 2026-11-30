import {
  normalizeCartContext,
  type CartContext,
  type CartModeConfig,
} from '@/lib/bargain/cart-context'
import { fetchShopifyProductPrice } from '@/lib/shopify'
import { getWooCommerceProductFacts } from '@/lib/woocommerce/bargain-adapter'
import { verifyCartContextAuthToken } from '@/lib/bargain/cart-context-auth'

export interface VerifyCartContextOptions {
  store: any
  platform: 'shopify' | 'woocommerce' | string
  config?: any
  expectedCartToken?: string | null
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function modeConfig(config: any): CartModeConfig {
  const enabled = config?.bundleNegotiationEnabled === true
  return { bundleOffersEnabled: enabled, cartWideBargainingEnabled: enabled }
}

const SIGNED_MODE_CONFIG: CartModeConfig = {
  bundleOffersEnabled: true,
  cartWideBargainingEnabled: true,
}

export async function resolveVerifiedCartContext(
  raw: unknown,
  options: VerifyCartContextOptions,
): Promise<CartContext | null> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const merchantConfig = modeConfig(options.config)
  const baseContext = normalizeCartContext({ ...record, config: merchantConfig, source: 'client' })
  if (!baseContext || baseContext.lines.length === 0 || baseContext.lines.length > 8) return null
  if (options.expectedCartToken && baseContext.cartToken && baseContext.cartToken !== options.expectedCartToken) {
    return null
  }
  const requestedMode = record.mode ?? record.requestedMode
  const signed = verifyCartContextAuthToken(
    record.authToken ?? record.signature,
    baseContext,
    requestedMode,
  )
  const config = signed ? SIGNED_MODE_CONFIG : merchantConfig
  const context = signed
    ? normalizeCartContext({ ...record, config, source: 'client' })
    : baseContext
  if (!context || context.mode === 'product_only') return null

  const checkedLines = await Promise.all(context.lines.map(async (line) => {
    const productId = line.productId || line.variantId
    if (!productId) return null
    const currentPrice = options.platform === 'woocommerce'
      ? (await getWooCommerceProductFacts({
          store: options.store,
          productId,
          variantId: line.variantId,
          fallbackPrice: line.unitPrice,
        }))?.price ?? null
      : await fetchShopifyProductPrice(options.store, productId, line.variantId)
    if (currentPrice == null || !Number.isFinite(currentPrice) || currentPrice <= 0) return null
    const tolerance = Math.max(1, currentPrice * 0.01)
    if (Math.abs(line.unitPrice - currentPrice) > tolerance) return null
    return {
      ...line,
      unitPrice: round2(currentPrice),
      lineTotal: round2(currentPrice * line.quantity),
    }
  }))
  if (checkedLines.some((line) => line == null)) return null
  const verifiedLines = checkedLines as CartContext['lines']

  const subtotal = round2(verifiedLines.reduce((sum, line) => sum + line.lineTotal, 0))
  if (subtotal <= 0) return null
  if (Math.abs(context.subtotal - subtotal) > Math.max(1, subtotal * 0.01)) return null

  return normalizeCartContext({
    ...(raw as Record<string, unknown>),
    config,
    source: 'server',
    lines: verifiedLines,
    subtotal,
    totalValue: context.totalValue > 0 ? context.totalValue : subtotal,
  })
}
