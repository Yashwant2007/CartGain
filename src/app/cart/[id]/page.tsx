import Link from 'next/link'
import prisma from '@/lib/db'
import { notFound } from 'next/navigation'
import { ArrowLeft, ShoppingBag, Zap, Tag } from 'lucide-react'
import BargainWidget from '@/components/bargain/BargainWidget'
import ReminderOptInWidget from '@/components/bargain/ReminderOptInWidget'
import { getExperienceConfig } from '@/lib/bargain/experience/config'
import { getAbandonedBargainContextForCartToken } from '@/lib/bargain/hooks'
import { fetchShopifyProductDetail } from '@/lib/shopify'
import { getWooCommerceProductFacts } from '@/lib/woocommerce/bargain-adapter'
import { buildPlatformCheckoutLink } from '@/lib/recovery/links'
import { createNoIndexMetadata } from '@/lib/seo'
import { normalizeCartContext } from '@/lib/bargain/cart-context'
import { createCartContextAuthToken } from '@/lib/bargain/cart-context-auth'

export const dynamic = 'force-dynamic'

export const metadata = createNoIndexMetadata({
  title: 'Complete Your Purchase | CartGain',
  description: 'You left something in your cart. Finish your checkout quickly and securely.',
})

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$', INR: '₹', EUR: '€', GBP: '£', JPY: '¥',
  AUD: 'A$', CAD: 'C$', SGD: 'S$', AED: 'د.إ', CNY: '¥',
}

function getSymbol(currency: string): string {
  return CURRENCY_SYMBOLS[currency?.toUpperCase()] || currency || '₹'
}

function safeImageUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.href.replace(/"/g, '%22')
  } catch {
    return null
  }
}

export default async function CartRecoveryPage({
  params,
  searchParams,
}: {
  params: { id: string }
  searchParams?: { focus?: string }
}) {
  const focusBargain = searchParams?.focus === 'bargain'
  const cart = await prisma.cart.findUnique({
    where: { id: params.id },
    include: { store: true },
  })

  if (!cart || cart.isRecovered) {
    notFound()
  }

  const symbol = getSymbol(cart.currency || cart.store.currency)
  const itemsArray = Array.isArray(cart.items) ? cart.items : []
  const isWooCommerce = cart.store.platform === 'woocommerce'
  const items = itemsArray.map((item: any) => ({
    ...item,
    shopifyProductId: item.shopifyProductId || item.productId || item.product_id || '',
    variantId: item.variantId || item.variationId || item.variation_id || null,
    image: item.image || item.imageUrl || item.image_url || 'https://via.placeholder.com/64',
    price: Number(item.price ?? item.finalPrice ?? item.unitPrice ?? 0) || 0,
  }))
  const storeId = cart.store.id
  const checkoutUrl = buildPlatformCheckoutLink({
    platform: cart.store.platform,
    domain: cart.store.domain,
    cartId: cart.cartId,
    recoveryUrlStatus: cart.recoveryUrlStatus,
    items,
  })
  const canResumeCheckout = isWooCommerce || checkoutUrl.includes('/cart/')

  // Published storefront experience: when a merchant has published an
  // invitation (design + CTA + avatar), show the engaging StorefrontInvitation
  // instead of a plain launcher button.
  const { config: experience } = await getExperienceConfig(storeId, 'published').catch(() => ({
    config: null,
  }))
  const bargainConfig = await prisma.bargainConfig.findUnique({ where: { storeId } }).catch(() => null)
  const bargainPersona = experience?.personality
    || bargainConfig?.shopkeeperPersonality
    || bargainConfig?.aiPersona
    || undefined

  // Calculate per-item price for bargain widget
  const itemCount = items.length || 1
  const perItemPrice = cart.totalValue / itemCount

  // If the shopper walked away mid-negotiation, resurface the last price we
  // offered with a one-tap link back to their purchase window.
  const bargainContext = await getAbandonedBargainContextForCartToken(cart.cartId).catch(() => null)

  // Fetch the primary product's live description so the recovery link really
  // shows the item, not just a title and a price.
  const firstProductId = items?.[0]?.shopifyProductId
  const shopifyProductDetail = firstProductId && !isWooCommerce
    ? await fetchShopifyProductDetail(cart.store, firstProductId).catch(() => null)
    : null
  const wooProductFacts = firstProductId && isWooCommerce
    ? await getWooCommerceProductFacts({
        store: cart.store,
        productId: firstProductId,
        variantId: items?.[0]?.variantId ?? null,
        fallbackPrice: perItemPrice,
      }).catch(() => null)
    : null
  const productDescription = shopifyProductDetail?.body_plain?.trim() || wooProductFacts?.description || null
  const productDetailTitle = shopifyProductDetail?.title || wooProductFacts?.title || null

  const requestedCartMode = 'cart_percentage'
  const cartLines = items.slice(0, 8).flatMap((item: any, index: number) => {
    const quantity = Math.max(1, Math.floor(Number(item.quantity) || 1))
    const unitPrice = Math.round(Number(item.price) * 100) / 100
    if (!(unitPrice > 0)) return []
    return [{
      lineId: String(item.id ?? item.shopifyProductId ?? `line-${index}`),
      productId: String(item.shopifyProductId || ''),
      variantId: item.variantId ? String(item.variantId) : null,
      title: String(item.name ?? item.title ?? 'Item'),
      quantity,
      unitPrice,
      lineTotal: Math.round(unitPrice * quantity * 100) / 100,
    }]
  })
  const cartSubtotal = Math.round(cartLines.reduce((sum: number, line: any) => sum + line.lineTotal, 0) * 100) / 100
  const baseCartContext = normalizeCartContext({
    platform: isWooCommerce ? 'woocommerce' : 'shopify',
    cartToken: cart.cartId,
    cartId: cart.id,
    storeId,
    currency: cart.currency || cart.store.currency || 'INR',
    mode: requestedCartMode,
    lines: cartLines,
    subtotal: cartSubtotal,
    totalValue: Number(cart.totalValue) || cartSubtotal,
    discountCodes: [],
    customerEmail: cart.customerEmail || null,
    customerPhone: cart.customerPhone || null,
    customerId: null,
    source: 'server',
    config: { bundleOffersEnabled: true, cartWideBargainingEnabled: true },
  })
  const cartContextForWidget = baseCartContext
    ? {
        ...baseCartContext,
        authToken: createCartContextAuthToken(baseCartContext, requestedCartMode),
      }
    : null

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-blue-950 to-slate-900">
      <nav className="border-b border-blue-800/30 bg-slate-900/80 backdrop-blur-lg">
        <div className="max-w-3xl mx-auto px-4 py-4 flex items-center gap-2">
          <Zap className="w-5 h-5 text-primary-400" />
          <span className="font-bold text-white">CartGain</span>
        </div>
      </nav>

      <main className="max-w-3xl mx-auto px-4 py-12">
        <Link href={`https://${cart.store.domain}`} className="inline-flex items-center gap-2 text-blue-300 hover:text-blue-200 mb-8 text-sm">
          <ArrowLeft className="w-4 h-4" />
          Back to {cart.store.name}
        </Link>

        {bargainContext?.discountCode && bargainContext.purchaseUrl && (
          <div className="mb-6 rounded-2xl border border-cyan-500/40 bg-cyan-500/10 p-5">
            <div className="flex items-center gap-2 text-cyan-100 font-semibold mb-1">
              <Tag className="w-4 h-4" />
              You had a deal on the table
            </div>
            <p className="text-sm text-blue-200/90 mb-3">
              At checkout, use your personal code{' '}
              <code className="text-cyan-100 font-bold">{bargainContext.discountCode}</code> to get the price you
              negotiated. It&apos;s single-use and bound to you.
            </p>
            <a
              href={bargainContext.purchaseUrl}
              className="inline-flex items-center justify-center px-4 py-2 rounded-lg font-semibold bg-gradient-to-r from-cyan-500 to-blue-500 hover:shadow-lg hover:shadow-cyan-500/50 transition-all active:scale-95"
            >
              Checkout at your price
            </a>
          </div>
        )}

        {/* Bargain Widget - Visible at cart recovery checkout */}
        <div id="bargain" />
        <BargainWidget
          defaultOpen={focusBargain}
          storeId={storeId}
          platform={isWooCommerce ? 'woocommerce' : 'shopify'}
          shopifyProductId={items?.[0]?.shopifyProductId || ''}
          variantId={items?.[0]?.variantId || undefined}
          originalPrice={cartSubtotal > 0 ? cartSubtotal : perItemPrice}
          currency={cart.currency || 'INR'}
          cartToken={cart.cartId}
          customerEmail={cart.customerEmail || undefined}
          customerName={cart.customerName || undefined}
          customerPhone={cart.customerPhone || undefined}
          productTitle={items.length > 1 ? `Your cart (${items.length} items)` : (items[0]?.name || 'Product')}
          language={bargainConfig?.language || undefined}
          persona={bargainPersona}
          maxAttempts={bargainConfig?.maxAttempts ?? undefined}
          experience={experience ?? undefined}
          invitationFirst={!focusBargain && Boolean(experience)}
          mode="cart"
          cartContext={cartContextForWidget}
          productDescription={productDescription ?? undefined}
        />

        <div className="bg-slate-800/50 border border-blue-700/30 rounded-2xl p-6 sm:p-8">
          <div className="flex items-center gap-3 mb-6">
            <ShoppingBag className="w-6 h-6 text-cyan-400" />
            <h1 className="text-2xl font-bold text-white">Your Cart</h1>
          </div>

          <ReminderOptInWidget
            cartToken={cart.cartId}
            shop={cart.store.domain}
            storeName={cart.store.name}
            defaultName={cart.customerName || undefined}
            defaultPhone={cart.customerPhone || undefined}
            defaultEmail={cart.customerEmail || undefined}
          />

          {productDescription && (
            <div className="mb-6 p-4 rounded-xl bg-slate-900/40 border border-blue-700/20">
              <div className="text-xs uppercase tracking-wide text-blue-300/60 mb-1">
                {productDetailTitle || 'About this item'}
              </div>
              <p className="text-sm text-blue-100/90 leading-relaxed line-clamp-4">{productDescription}</p>
            </div>
          )}

          <div className="space-y-4 mb-6">
            {items.length === 0 ? (
              <p className="text-blue-300/60 text-sm">Items in your cart are being loaded.</p>
            ) : (
              items.map((item: any, i: number) => (
                <div key={i} className="flex items-center gap-4 p-4 bg-slate-700/40 rounded-xl border border-blue-700/20">
                  <div
                    role="img"
                    aria-label={item.name}
                    className="w-16 h-16 rounded-lg bg-slate-600/60 shrink-0"
                    style={(() => {
                      const src = safeImageUrl(item.image)
                      return src
                        ? { backgroundImage: `url("${src}")`, backgroundSize: 'cover', backgroundPosition: 'center' }
                        : undefined
                    })()}
                  />
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-white truncate">{item.name}</p>
                    <p className="text-sm text-blue-300/70">
                      {symbol}{item.price?.toFixed(2)} × {item.quantity || 1}
                    </p>
                  </div>
                  <p className="font-semibold text-cyan-300">{symbol}{(item.price * (item.quantity || 1)).toFixed(2)}</p>
                </div>
              ))
            )}
          </div>

          <div className="border-t border-blue-700/30 pt-4 mb-8">
            <div className="flex justify-between items-center">
              <span className="text-blue-200">Total</span>
              <span className="text-2xl font-bold text-white">{symbol}{cart.totalValue.toFixed(2)}</span>
            </div>
          </div>

          <a
            href={checkoutUrl}
            className="block w-full py-4 bg-gradient-to-r from-cyan-500 to-blue-500 text-white text-center font-semibold rounded-xl hover:shadow-lg hover:shadow-cyan-500/50 transition-all active:scale-95"
          >
            {canResumeCheckout ? 'Complete Your Purchase' : 'Continue Shopping'}
          </a>

          <p className="text-center text-xs text-blue-400/60 mt-4">
            {canResumeCheckout
              ? `Secured checkout via ${cart.store.name}`
              : `Return to ${cart.store.name} to finish your order`}
          </p>
        </div>
      </main>
    </div>
  )
}
