import prisma from '@/lib/db'
import { resolveActiveStoreIdByShopDomain } from '@/lib/stores/resolve-by-domain'
import BargainWidget from '@/components/bargain/BargainWidget'
import EmbedErrorBoundary from '@/components/bargain/EmbedErrorBoundary'
import { fromDb } from '@/lib/bargain/experience/config'
import type { BargainExperienceConfig } from '@/lib/bargain/experience/types'
import { createNoIndexMetadata } from '@/lib/seo'

export const dynamic = 'force-dynamic'

export const metadata = createNoIndexMetadata({
  title: 'Bargain Widget | CartGain',
  description: 'Real-time AI price negotiation for your shopping cart.',
  path: '/bargain/embed',
})

// Public storefront embed — iframed on Shopify product + cart pages (no auth).
// Query params: shop, product, variant, price, currency, title, image, mode,
// linkout, view. The store is resolved server-side by the Shopify shop domain,
// and the widget is driven by the merchant's saved BargainConfig (persona,
// language, enabled).
export default async function EmbedPage({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>
}) {
  const sp = (key: string): string | undefined => {
    const v = searchParams[key]
    return typeof v === 'string' ? v : undefined
  }

  const safeDecode = (value: string): string => {
    try {
      return decodeURIComponent(value)
    } catch {
      return value
    }
  }

  const platform = sp('platform') === 'woocommerce' ? 'woocommerce' : 'shopify'
  const shop = sp('shop')
  const shopifyProductId = platform === 'woocommerce'
    ? sp('productId') ?? sp('platformProductId') ?? sp('product')
    : sp('product')
  const variantId = platform === 'woocommerce'
    ? sp('variationId') ?? sp('variant')
    : sp('variant')
  const price = parseFloat(sp('price') ?? '')
  let currency = sp('currency') || (platform === 'woocommerce' ? 'USD' : 'INR')
  const title = sp('title')
  const image = sp('image')
  const mode = sp('mode') === 'cart' ? 'cart' : 'item'
  // Buyer identity: the storefront passes its cart token so the session can be
  // bound to the real customer (buyer-bound discount codes and purchase
  // attribution). The customer email is resolved server-side from that cart —
  // we deliberately keep PII out of the iframe URL.
  const cartToken = sp('cartToken') || sp('cart_token') || undefined
  // Drawer mode: the theme controller hosts the iframe in a fixed right-side
  // drawer / full-screen mobile sheet and owns open/close + variant sync.
  const view = sp('view') === 'drawer' ? 'drawer' : 'inline'
  // Inline cards hand off to the drawer; `open=1` skips the invitation there so
  // the shopper lands directly in the real chat.
  const openDirect = sp('open') === '1'
  let parentOrigin: string | undefined
  try {
    const parsed = new URL(sp('parentOrigin') ?? '')
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname))) {
      parentOrigin = parsed.origin
    }
  } catch {}

  // Shopify themes url_encode these params when they build the embed src —
  // decode once here so the widget never renders percent-encoded text/URLs.
  const decodedTitle = title ? safeDecode(title) : title
  const decodedImage = image ? safeDecode(image) : image

  let storeId: string | null = null
  let storeFound = false
  let bargainEnabled = true
  let persona: string | undefined
  let experience: BargainExperienceConfig = fromDb(null, 'published')
  let language: string | undefined
  // Round budget for the meter. This is a COUNT of offers, not a price — the
  // merchant's floor/profit margin is never serialised into this document.
  let maxAttempts: number | undefined

  let resolvedStoreId: string | null = null
  if (platform === 'woocommerce') {
    const wooStoreId = sp('storeId') ?? sp('store_id')
    if (wooStoreId) {
      try {
        const store = await prisma.store.findUnique({
          where: { id: wooStoreId },
          select: { id: true, isActive: true, platform: true, currency: true },
        })
        if (store?.isActive && store.platform === 'woocommerce') {
          resolvedStoreId = store.id
          if (!sp('currency') && store.currency) currency = store.currency
        }
      } catch {}
    }
  } else if (shop) {
    // Strict, exact-only resolution (see resolve-by-domain.ts) — no substring
    // matching, which previously allowed a shop to resolve to another store.
    resolvedStoreId = await resolveActiveStoreIdByShopDomain(prisma, shop)
  }

  if (resolvedStoreId) {
    const store = { id: resolvedStoreId }
    storeFound = true
    storeId = store.id
    // A disabled config pauses the widget without touching the theme. The
    // embed stays transparent and tells the storefront controller to hide
    // the launcher, so no dead UI or invitation is shown.
    const config = await prisma.bargainConfig.findUnique({ where: { storeId: store.id } })
    if (config?.enabled === false) bargainEnabled = false
    experience = fromDb(config, 'published')
    persona = experience.personality
    language = config?.language ?? 'auto'
    if (typeof config?.maxAttempts === 'number' && config.maxAttempts > 0) {
      maxAttempts = config.maxAttempts
    }
  }

  const priceFinite = Number.isFinite(price)
  const valid = storeId && shopifyProductId && priceFinite && price >= 0

  // Debug diagnostics object (used by ?debug=1 so merchants can see why the
  // widget is hidden on their storefront).
  const debugReasons: string[] = []
  if (!storeFound) debugReasons.push('no active shopify store found for this domain (store not connected or domain mismatch)')
  if (!shopifyProductId) debugReasons.push('missing product id param')
  if (!priceFinite) debugReasons.push('missing or invalid price param')
  if (price < 0) debugReasons.push('negative price')
  if (!bargainEnabled) debugReasons.push('bargaining disabled in BargainConfig')
  const debugOk = storeFound && valid && bargainEnabled

  // Debug mode: render a plain HTML page with JSON diagnostics instead of the
  // widget frame. Merchants can visit /bargain/embed?shop=...&product=...&price=...&debug=1
  // to see exactly why the widget is hidden on their storefront.
  if (sp('debug') === '1') {
    const payload = {
      ok: debugOk,
      shop,
      storeFound,
      storeId: storeId ?? null,
      bargainEnabled,
      valid,
      price,
      priceFinite,
      shopifyProductId,
      variantId,
      currency,
      title: decodedTitle,
      mode,
      reasons: debugReasons,
      widgetUrl: debugOk
        ? `https://cart-gain.com/bargain/embed?shop=${encodeURIComponent(shop ?? '')}&product=${encodeURIComponent(shopifyProductId ?? '')}&price=${price}&currency=${encodeURIComponent(currency)}&view=drawer&open=1`
        : null,
    }
    return (
      <html>
        <head>
          <meta charSet="utf-8" />
          <title>CartGain Embed Debug</title>
        </head>
        <body>
          <pre id="cg-debug" dangerouslySetInnerHTML={{ __html: JSON.stringify(payload, null, 2) }} />
        </body>
      </html>
    )
  }

  // The store/product/price params are invalid (or no active store was found) —
  // this is a customer-facing iframe, so we show NOTHING. Rendering an error
  // card here would put a branded block on the store's product page, breaking
  // the theme. Instead we emit an empty, transparent frame and tell the
  // storefront controller (bargain.js) to hide the whole widget via cg_empty.
  if (!storeFound || !valid || !bargainEnabled) {
    console.warn('[cg-embed] widget hidden', {
      shop,
      storeFound,
      valid,
      bargainEnabled,
      missingStore: !storeFound,
      invalidParams: !valid,
      bargainingDisabled: !bargainEnabled,
      price,
      priceFinite,
      shopifyProductId,
    })
    return (
      <>
        <EmbedDocumentReset view={view} announceEmpty />
        <div aria-hidden style={{ width: 0, height: 0 }} />
      </>
    )
  }

  return (
    <>
      <EmbedDocumentReset view={view} />
      <EmbedErrorBoundary>
        <BargainWidget
          storeId={storeId as string}
          platform={platform}
          shopifyProductId={shopifyProductId as string}
          variantId={variantId}
          originalPrice={price}
          currency={currency}
          productTitle={decodedTitle || 'this item'}
          image={decodedImage}
          language={language}
          persona={persona}
          experience={experience}
          invitationFirst={experience.invitationVisible !== false}
          maxAttempts={maxAttempts}
          mode={mode}
          cartToken={cartToken}
          linkout={sp('linkout')}
          view={view}
          defaultOpen={openDirect}
          parentOrigin={parentOrigin}
          embedded
        />
      </EmbedErrorBoundary>
    </>
  )
}

/**
 * Turns the app document into a clean, full-height canvas for the widget.
 *
 * The widget is iframed inside a merchant's Shopify theme, so nothing about the
 * CartGain chrome may show through: the root layout paints a dark navy
 * gradient on <body> and sets no height on <html>/<body>. A percentage-height
 * root therefore collapsed to 0 and the frame rendered empty. The widget pins
 * itself to the viewport in drawer mode; this component removes the app
 * background/overflow that would otherwise frame or scroll it.
 *
 * The inline style runs at parse time so the dark gradient is never painted,
 * even for a frame that takes a moment to hydrate.
 */
function EmbedDocumentReset({ view, announceEmpty = false }: { view: 'inline' | 'drawer'; announceEmpty?: boolean }) {
  // A rejected embed (bad token, unknown store) must stay fully transparent: it
  // is an invisible courtesy frame that the controller hides. Painting the app's
  // white canvas there would drop an opaque block on the merchant's product page.
  const canvas = announceEmpty ? 'transparent' : '#ffffff'
  const css = `
    html, body { margin: 0 !important; padding: 0 !important; height: 100% !important; background: ${canvas} !important; background-image: none !important; }
    body { overflow: hidden !important; overscroll-behavior: none !important; }
    /* The widget owns its own scrolling; the host document never scrolls. */
    html { overflow: hidden !important; }
    ${view === 'drawer' && !announceEmpty ? '.cartgain-bargain { height: 100% !important; }' : ''}
  `
  const boot = announceEmpty
    ? `(function(){try{if(window.parent){window.parent.postMessage({type:'cg_empty'},'*');window.parent.postMessage({type:'cg_resize',height:0},'*');}}catch(e){}})();`
    : ''

  return (
    <>
      {boot && (
        // eslint-disable-next-line @next/next/no-sync-scripts
        <script dangerouslySetInnerHTML={{ __html: boot }} />
      )}
      <style dangerouslySetInnerHTML={{ __html: css }} />
    </>
  )
}
