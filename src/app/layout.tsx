import type { Metadata, Viewport } from 'next'
import Script from 'next/script'
import { headers } from 'next/headers'
import { Inter } from 'next/font/google'
import './globals.css'
import Providers from './providers'
import { ClientErrorBoundary } from './components/ClientErrorBoundary'
import EmbeddedAuthBootstrap from '@/components/EmbeddedAuthBootstrap'
import GoogleAnalytics from '@/components/GoogleAnalytics'
import AppIntroWrapper from './components/AppIntroWrapper'

const interFont = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
  preload: true,
})
import {
  APP_BRIDGE_CDN_SRC,
  getShopifyApiKey,
  getShopifyEmbedContext,
  isShopifyEmbedRequest,
} from '@/lib/shopify-app-bridge'
import { CANONICAL_ORIGIN, createPageMetadata } from '@/lib/seo'

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  minimumScale: 1,
  userScalable: true,
}

export const metadata: Metadata = {
  ...createPageMetadata('/'),
  metadataBase: new URL(CANONICAL_ORIGIN),
  keywords: [
    'AI cart recovery',
    'abandoned cart recovery',
    'Shopify abandoned cart recovery',
    'AI e-commerce negotiation',
    'WhatsApp cart recovery',
    'recover lost e-commerce revenue',
    'AI discount negotiation',
    'cart recovery software',
    'WhatsApp marketing platform',
    'e-commerce revenue recovery',
    'D2C tools',
    'conversion rate optimization',
    'Shopify apps',
    'cart abandonment recovery',
  ],
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // Only requests that come from the Shopify admin iframe get the App Bridge
  // runtime. The CDN bundle aborts without a shop domain and redirects
  // top-level visitors into the admin, so loading it on the public marketing
  // site would break the site itself.
  //
  // Reading a request header makes the whole tree dynamic, so the public
  // routes opt back into static rendering with `dynamic = 'force-static'`
  // (their headers come back empty, which is exactly what we want there).
  let embedRequest = false
  let embedContext: { shop?: string; host?: string } = {}
  try {
    const requestHeaders = await headers()
    embedRequest = isShopifyEmbedRequest(requestHeaders)
    embedContext = getShopifyEmbedContext(requestHeaders)
  } catch {
    embedRequest = false
  }

  const shopifyApiKey = embedRequest ? getShopifyApiKey() : undefined

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        {shopifyApiKey ? (
          <>
            {/* App Bridge (Next) reads its configuration from these tags.
                The script must be a plain, blocking <script> — the CDN bundle
                aborts itself when the tag is async/defer/module. */}
            <meta name="shopify-api-key" content={shopifyApiKey} />
            {/* The bundle also needs the shop (and the admin host) to talk to
                Shopify. It normally reads them from the URL, but the URL loses
                them on client-side navigations and on some redirects — the
                meta tags keep the runtime configured. */}
            {embedContext.shop ? (
              <meta name="shopify-shop" content={embedContext.shop} />
            ) : null}
            {embedContext.host ? (
              <meta name="shopify-host" content={embedContext.host} />
            ) : null}
            {/* eslint-disable-next-line @next/next/no-sync-scripts -- Shopify's
                App Bridge bundle refuses to initialise unless the tag is a
                plain, synchronous script tag. */}
            <script src={APP_BRIDGE_CDN_SRC} />
          </>
        ) : null}
        <meta name="theme-color" content="#1e293b" />
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/site.webmanifest" />
        <meta name="apple-mobile-web-app-capable" content="true" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="CartGain" />
        <meta name="author" content="CartGain" />
        <meta name="publisher" content="CartGain" />
        
        {/* Schema.org Structured Data for SEO */}
        <Script
          id="schema-organization"
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'Organization',
              name: 'CartGain',
              alternateName: 'CartGain AI',
              description: 'AI negotiation and abandoned cart recovery platform for e-commerce brands, using WhatsApp and Email',
              url: 'https://cart-gain.com',
              logo: 'https://cart-gain.com/logo.png',
              sameAs: [
                'https://twitter.com/cartgain',
                'https://linkedin.com/company/cartgain',
              ],
              contactPoint: {
                '@type': 'ContactPoint',
                contactType: 'Customer Support',
                email: 'support@cart-gain.com',
                availableLanguage: ['English'],
              },
              foundingDate: '2024',
            }),
          }}
        />
        
        <Script
          id="schema-service"
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'Service',
              name: 'AI Cart Recovery Software',
              description: 'AI-powered abandoned cart recovery with negotiation over WhatsApp and Email for e-commerce businesses',
              provider: {
                '@type': 'Organization',
                name: 'CartGain',
                url: 'https://cart-gain.com',
              },
              areaServed: 'IN',
              availableChannel: [
                { '@type': 'ServiceChannel', serviceName: 'WhatsApp Recovery', 'availabilityRestriction': '24/7' },
                { '@type': 'ServiceChannel', serviceName: 'AI Price Negotiation', 'availabilityRestriction': '24/7' },
                { '@type': 'ServiceChannel', serviceName: 'Email Recovery', 'availabilityRestriction': '24/7' },
              ],
            }),
          }}
        />

        <Script
          id="schema-faq"
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'FAQPage',
              mainEntity: [
                {
                  '@type': 'Question',
                  name: 'Why not just use email for cart recovery?',
                  acceptedAnswer: {
                    '@type': 'Answer',
                    text: 'Email alone recovers a small share of abandoned carts. CartGain adds consent-based WhatsApp recovery where shoppers have opted in, plus a live AI negotiator. Results vary by store, category, and checkout flow; your dashboard reports the carts and net revenue actually attributed to CartGain instead of a blanket recovery-rate promise.',
                  },
                },
                {
                  '@type': 'Question',
                  name: 'How does the AI negotiate without hurting my margin?',
                  acceptedAnswer: {
                    '@type': 'Answer',
                    text: 'You set a floor price per product or for your whole store. The AI negotiates within the range you define — from your asking price down to your floor — and never offers below it. Accepted deals generate a one-use, time-limited discount code bound to that cart.',
                  },
                },
                {
                  '@type': 'Question',
                  name: 'What is CartGain?',
                  acceptedAnswer: {
                    '@type': 'Answer',
                    text: 'CartGain is an AI-powered cart recovery and negotiation platform for e-commerce stores. It recovers abandoned carts via WhatsApp and Email, and uses AI to negotiate with price-sensitive shoppers while respecting your minimum margin.',
                  },
                },
                {
                  '@type': 'Question',
                  name: 'Is CartGain for Shopify?',
                  acceptedAnswer: {
                    '@type': 'Answer',
                    text: 'CartGain integrates with Shopify stores to recover abandoned checkouts via WhatsApp and Email, and offers a storefront AI negotiation widget.',
                  },
                },
              ],
            }),
          }}
        />
        <Script
          id="schema-software"
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'SoftwareApplication',
              name: 'CartGain',
              applicationCategory: 'BusinessApplication',
              operatingSystem: 'Web',
              offers: {
                '@type': 'Offer',
                price: '0',
                priceCurrency: 'USD',
                description: 'First 50 recovered carts free',
              },
              provider: {
                '@type': 'Organization',
                name: 'CartGain',
              },
              url: 'https://cart-gain.com',
              description: 'AI negotiation and abandoned cart recovery platform for e-commerce stores',
            }),
          }}
        />
      </head>
      <body className={`font-sans ${interFont.variable} bg-gradient-to-br from-slate-950 via-blue-950 to-slate-900`}>
        <ClientErrorBoundary>
          <Providers>
            <EmbeddedAuthBootstrap />
            <AppIntroWrapper skipIntro={embedRequest}>{children}</AppIntroWrapper>
            <GoogleAnalytics />
          </Providers>
        </ClientErrorBoundary>
      </body>
    </html>
  )
}

// Add splash screen
