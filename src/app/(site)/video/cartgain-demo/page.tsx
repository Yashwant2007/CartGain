import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { ogVideo, CANONICAL_ORIGIN } from '@/lib/seo'

export const metadata: Metadata = {
  title: 'CartGain Product Demo | AI Bargaining & Abandoned Cart Recovery Walkthrough',
  description:
    'Watch the CartGain product demo — a 60-second walkthrough of how AI bargaining and abandoned cart recovery recover lost sales for Shopify and WooCommerce merchants.',
  alternates: {
    canonical: `${CANONICAL_ORIGIN}/video/cartgain-demo`,
  },
  openGraph: {
    title: 'CartGain Product Demo | AI Bargaining & Cart Recovery',
    description:
      'Watch the CartGain product demo — a 60-second walkthrough of how AI bargaining and abandoned cart recovery recover lost sales for Shopify and WooCommerce merchants.',
    url: `${CANONICAL_ORIGIN}/video/cartgain-demo`,
    type: 'website',
    siteName: 'CartGain',
    videos: [
      ogVideo(
        `${CANONICAL_ORIGIN}/videos/demo.mp4`,
        'CartGain Product Demo — AI Bargaining & Abandoned Cart Recovery',
        'A 60-second walkthrough of how CartGain recovers abandoned carts via WhatsApp and Email, and uses AI to negotiate with price-sensitive shoppers while protecting your minimum price.',
        {
          width: 1280,
          height: 720,
          duration: 60,
          publishTime: '2026-11-01T00:00:00Z',
          tag: ['cart recovery', 'ai bargaining', 'shopify', 'woocommerce', 'ecommerce'],
        },
      ),
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'CartGain Product Demo | AI Bargaining & Cart Recovery',
    description:
      'Watch the CartGain product demo — a 60-second walkthrough of how AI bargaining and abandoned cart recovery recover lost sales for Shopify and WooCommerce merchants.',
    images: [`${CANONICAL_ORIGIN}/videos/demo.mp4`],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-snippet': -1,
      'max-image-preview': 'large',
    },
  },
}

export default function VideoDemoPage() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-blue-950 to-slate-900 py-12 px-4 sm:px-6 lg:px-8">
      {/* VideoObject structured data for Google video indexing */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'VideoObject',
            name: 'CartGain Product Demo — AI Bargaining & Abandoned Cart Recovery',
            description:
              'A 60-second walkthrough of how CartGain recovers abandoned carts via WhatsApp and Email, and uses AI to negotiate with price-sensitive shoppers while protecting your minimum price. See the AI negotiator in action, watch a shopper name their price, and see how the merchant accepts or counters.',
            thumbnailUrl: [
              'https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=1200&h=600&fit=crop',
            ],
            uploadDate: '2026-11-01T00:00:00Z',
            duration: 'PT60S',
            contentUrl: `${CANONICAL_ORIGIN}/videos/demo.mp4`,
            embedUrl: `${CANONICAL_ORIGIN}/video/cartgain-demo`,
            publisher: {
              '@type': 'Organization',
              name: 'CartGain',
              logo: {
                '@type': 'ImageObject',
                url: 'https://cart-gain.com/logo.png',
              },
            },
            interactionStatistic: {
              '@type': 'InteractionCounter',
              interactionType: { '@type': 'WatchAction' },
            },
            regionsAllowed: ['US', 'IN', 'GB', 'CA', 'AU'],
            hasPart: [
              {
                '@type': 'Clip',
                name: 'Introduction to CartGain',
                startOffset: '0',
                endOffset: '15',
                url: `${CANONICAL_ORIGIN}/video/cartgain-demo?t=0`,
              },
              {
                '@type': 'Clip',
                name: 'AI Bargaining Demo',
                startOffset: '15',
                endOffset: '45',
                url: `${CANONICAL_ORIGIN}/video/cartgain-demo?t=15`,
              },
              {
                '@type': 'Clip',
                name: 'Checkout & Discount Code',
                startOffset: '45',
                endOffset: '60',
                url: `${CANONICAL_ORIGIN}/video/cartgain-demo?t=45`,
              },
            ],
          }),
        }}
      />
      <div className="max-w-6xl mx-auto">
        <div className="text-center mb-12 sm:mb-14">
          <div className="flex justify-center mb-6">
            <div className="w-20 h-20 bg-gradient-to-br from-cyan-500 to-blue-600 rounded-2xl flex items-center justify-center">
              <svg className="w-10 h-10 text-white" fill="currentColor" viewBox="0 0 24 24">
                <path d="M2 12c0 5.523 4.477 10 10 10s10-4.477 10-10S17.523 2 12 2 2 6.477 2 12zm10-2a8 8 0 100 16 8 8 0 000-16z" />
                <path d="M12 8v4m4-4H8" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
              </svg>
            </div>
          </div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold text-white mb-4">
            CartGain Product Demo
          </h1>
          <p className="text-base sm:text-lg md:text-xl text-blue-100 max-w-2xl mx-auto">
            A 60-second walkthrough of how CartGain recovers abandoned carts via
            WhatsApp and Email, and uses AI to negotiate with price-sensitive
            shoppers while protecting your minimum price.
          </p>
        </div>

        <div className="bg-slate-800/40 border border-blue-700/30 rounded-2xl p-4 sm:p-6 backdrop-blur-sm">
          <div className="relative bg-slate-700 rounded-lg overflow-hidden aspect-video max-w-xl mx-auto">
            <video
              src="/videos/demo.mp4"
              controls
              controlsList="nodownload"
              preload="metadata"
              poster="https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=1200&h=600&fit=crop"
              className="w-full h-full"
              title="CartGain Product Demo"
            >
              <source
                src="/videos/demo.mp4"
                type="video/mp4"
              />
              <track
                kind="captions"
                src="/videos/demo.vtt"
                srcLang="en"
                label="English"
              />
              Your browser does not support the video tag.
            </video>
          </div>
        </div>

        <div className="mt-8 sm:mt-10 max-w-2xl mx-auto text-left">
          <h2 className="text-xl sm:text-2xl font-bold text-white mb-4">
            What you’ll see
          </h2>
          <ul className="list-disc pl-6 space-y-3 text-blue-100">
            <li className="leading-relaxed">
              <strong className="text-cyan-400">Abandoned cart recovery:</strong>
              How CartGain captures shoppers who leave without buying.
            </li>
            <li className="leading-relaxed">
              <strong className="text-cyan-400">AI bargaining:</strong>
              A shopper names their price, and the AI shopkeeper negotiates within your
              floor price.
            </li>
            <li className="leading-relaxed">
              <strong className="text-cyan-400">One-tap checkout:</strong>
              Accepted deals generate a single-use discount code for instant checkout.
            </li>
          </ul>
        </div>

        <div className="mt-12 sm:mt-16 text-center">
          <Link
            href="/"
            className="inline-flex items-center justify-center gap-2 px-8 py-4 bg-gradient-to-r from-cyan-500 to-blue-600 text-white font-semibold rounded-lg hover:shadow-lg hover:shadow-cyan-500/50 transition-all"
          >
            <ArrowRight className="w-4 h-4" />
            Start Recovering Carts
          </Link>
        </div>
      </div>
    </div>
  )
}
