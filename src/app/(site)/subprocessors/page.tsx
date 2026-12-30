import Link from 'next/link'
import { createPageMetadata } from '@/lib/seo'

export const metadata = createPageMetadata('/subprocessors')

export default function SubprocessorDisclosurePage() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-blue-950 to-slate-900 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto">
        <div className="text-center mb-12">
          <div className="flex justify-center mb-6">
            <div className="w-16 h-16 bg-gradient-to-br from-cyan-500 to-blue-600 rounded-2xl flex items-center justify-center">
              <svg className="w-8 h-8 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
            </div>
          </div>
          <h1 className="text-4xl font-bold text-white mb-4">Subprocessor Disclosure</h1>
          <p className="text-lg text-blue-200 max-w-2xl mx-auto">
            Last updated: December 31, 2026
          </p>
        </div>

        <div className="bg-slate-800/50 border border-blue-700/30 rounded-2xl p-8 backdrop-blur-sm">
          <div className="prose prose-invert max-w-none">
            <div className="space-y-8 text-blue-100">
              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <svg className="w-6 h-6 text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                  </svg>
                  1. Purpose
                </h2>
                <p className="leading-relaxed">
                  CartGain engages third-party subprocessors to provide infrastructure, communication,
                  billing, and analytics services. This page lists each subprocessor, the services they
                  provide, the categories of data they may process, and their location. This disclosure is
                  provided in accordance with the General Data Protection Regulation (GDPR) Article 28 and
                  comparable requirements under the UK GDPR and other applicable data protection laws.
                </p>
              </section>

              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <svg className="w-6 h-6 text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                  </svg>
                  2. Subprocessors
                </h2>
                <div className="bg-blue-900/30 border border-blue-700/40 rounded-lg p-6 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-blue-700/40">
                        <th className="text-left text-white font-semibold pb-3">Subprocessor</th>
                        <th className="text-left text-white font-semibold pb-3">Services Provided</th>
                        <th className="text-left text-white font-semibold pb-3">Data Categories</th>
                        <th className="text-left text-white font-semibold pb-3">Location</th>
                        <th className="text-left text-white font-semibold pb-3">Safeguards</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-blue-700/30">
                      <tr>
                        <td className="py-3 text-blue-100"><strong>Supabase</strong></td>
                        <td className="py-3 text-blue-200">PostgreSQL database hosting, connection pooling</td>
                        <td className="py-3 text-blue-200">Merchant account data, cart data, customer contact data, bargain session data, audit logs</td>
                        <td className="py-3 text-blue-200">AWS Mumbai (ap-south-1), AWS US-East-1 (us-east-1)</td>
                        <td className="py-3 text-blue-200">Standard Contractual Clauses (SCCs), AES-256 encryption at rest, TLS 1.2+ in transit</td>
                      </tr>
                      <tr>
                        <td className="py-3 text-blue-100"><strong>Redis (Vercel/KV or Upstash)</strong></td>
                        <td className="py-3 text-blue-200">Rate limiting, background job queue, caching</td>
                        <td className="py-3 text-blue-200">Rate-limit counters, job metadata, session tokens (no customer message content)</td>
                        <td className="py-3 text-blue-200">AWS Mumbai (ap-south-1), AWS US-East-1 (us-east-1)</td>
                        <td className="py-3 text-blue-200">TLS 1.2+, network isolation, no PII stored long-term</td>
                      </tr>
                      <tr>
                        <td className="py-3 text-blue-100"><strong>Resend</strong></td>
                        <td className="py-3 text-blue-200">Transactional email delivery</td>
                        <td className="py-3 text-blue-200">Merchant and customer email addresses, email content, delivery status</td>
                        <td className="py-3 text-blue-200">US-East-1 (us-east-1), EU-West-1 (eu-west-1)</td>
                        <td className="py-3 text-blue-200">GDPR-compliant DPA, SOC 2 Type II, TLS 1.2+</td>
                      </tr>
                      <tr>
                        <td className="py-3 text-blue-100"><strong>Meta (WhatsApp Business API)</strong></td>
                        <td className="py-3 text-blue-200">WhatsApp message delivery (template and session messages)</td>
                        <td className="py-3 text-blue-200">Customer phone numbers, message content, delivery receipts, opt-in status</td>
                        <td className="py-3 text-blue-200">Global (Meta infrastructure)</td>
                        <td className="py-3 text-blue-200">WhatsApp Business Terms, GDPR-compliant data processing addendum, end-to-end encryption for message content</td>
                      </tr>
                      <tr>
                        <td className="py-3 text-blue-100"><strong>Razorpay</strong></td>
                        <td className="py-3 text-blue-200">Payment processing for WooCommerce/custom billing</td>
                        <td className="py-3 text-blue-200">Merchant billing data, payment tokens, transaction IDs (no full card numbers)</td>
                        <td className="py-3 text-blue-200">India (Mumbai)</td>
                        <td className="py-3 text-blue-200">PCI DSS compliance, TLS 1.2+, Razorpay privacy policy</td>
                      </tr>
                      <tr>
                        <td className="py-3 text-blue-100"><strong>Shopify</strong></td>
                        <td className="py-3 text-blue-200">Shopify App Store billing, OAuth, Admin API access (GraphQL)</td>
                        <td className="py-3 text-blue-200">Shopify store domain, access tokens, order/cart data via API, app subscription charges</td>
                        <td className="py-3 text-blue-200">Global (Shopify infrastructure)</td>
                        <td className="py-3 text-blue-200">Shopify App Store terms, OAuth 2.0, API access scoped to granted permissions</td>
                      </tr>
                      <tr>
                        <td className="py-3 text-blue-100"><strong>AICredits / Groq (AI fallback)</strong></td>
                        <td className="py-3 text-blue-200">AI model inference for bargain responses and recovery copy generation</td>
                        <td className="py-3 text-blue-200">Bargain conversation text, product context, recovery copy (no customer PII unless included in messages)</td>
                        <td className="py-3 text-blue-200">India (Mumbai), US-East-1 (us-east-1)</td>
                        <td className="py-3 text-blue-200">TLS 1.2+, data processing agreement, no training on CartGain customer data</td>
                      </tr>
                      <tr>
                        <td className="py-3 text-blue-100"><strong>Vercel</strong></td>
                        <td className="py-3 text-blue-200">Application hosting, edge functions, CDN</td>
                        <td className="py-3 text-blue-200">Application logs, deployment metadata, visitor IP addresses (anonymized)</td>
                        <td className="py-3 text-blue-200">BOM1 (Mumbai), IAD1 (Washington DC)</td>
                        <td className="py-3 text-blue-200">SOC 2 Type II, ISO 27001, TLS 1.2+, WAF</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p className="mt-4 text-blue-200 leading-relaxed">
                  CartGain may add or change subprocessors with reasonable notice. Merchants may object to
                  a new subprocessor by contacting support before the change takes effect for their account.
                  International data transfers rely on Standard Contractual Clauses (SCCs) and, where
                  applicable, adequacy decisions. CartGain does not sell customer personal data to third
                  parties.
                </p>
              </section>

              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <svg className="w-6 h-6 text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  3. International Data Transfers
                </h2>
                <p className="leading-relaxed">
                  CartGain is headquartered in India and processes data on infrastructure located in India
                  and the United States. Where personal data is transferred outside the European Economic
                  Area (EEA) or United Kingdom, CartGain relies on:
                </p>
                <ul className="list-disc pl-5 space-y-2 mt-2">
                  <li><strong>Standard Contractual Clauses (SCCs)</strong> adopted by the European Commission, incorporated into subprocessor agreements.</li>
                  <li><strong>Adequacy decisions</strong> where the destination country has been formally recognized as providing adequate protection.</li>
                  <li><strong>Contractual safeguards</strong> requiring subprocessors to process data only on CartGain&apos;s instructions and to maintain equivalent security standards.</li>
                </ul>
              </section>

              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <svg className="w-6 h-6 text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  4. Merchant Responsibilities
                </h2>
                <p className="leading-relaxed">
                  Merchants remain responsible for obtaining any customer consent required under applicable
                  law before sharing customer data with CartGain or before sending recovery messages. CartGain
                  provides consent management tools (email/WhatsApp opt-in, opt-out, suppression lists) but
                  does not determine the legal basis for a merchant&apos;s processing.
                </p>
                <p className="leading-relaxed mt-2">
                  Questions about this disclosure may be directed to{' '}
                  <a href="mailto:privacy@cart-gain.com" className="text-cyan-300 hover:underline">
                    privacy@cart-gain.com
                  </a>
                  .
                </p>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
