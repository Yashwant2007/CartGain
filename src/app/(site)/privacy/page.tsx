import { Shield, Lock, Eye, Database, Globe, Mail, Phone, Sparkles } from 'lucide-react'
import Link from 'next/link'
import { createPageMetadata } from '@/lib/seo'

export const metadata = createPageMetadata('/privacy')

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-blue-950 to-slate-900 py-12 px-4 sm:px-6 lg:px-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'WebPage',
            name: 'Privacy Policy | CartGain',
            description:
              'How CartGain collects, uses, shares, retains, and protects merchant and shopper data, including consent, retention, and data protection rights.',
            url: 'https://cart-gain.com/privacy',
            dateModified: '2026-11-23',
            publisher: {
              '@type': 'Organization',
              name: 'CartGain',
              url: 'https://cart-gain.com',
            },
          }),
        }}
      />
      <div className="max-w-4xl mx-auto">
        <div className="text-center mb-12">
          <div className="flex justify-center mb-6">
            <div className="w-16 h-16 bg-gradient-to-br from-cyan-500 to-blue-600 rounded-2xl flex items-center justify-center">
              <Shield className="w-8 h-8 text-white" />
            </div>
          </div>
          <h1 className="text-4xl font-bold text-white mb-4">Privacy Policy</h1>
          <p className="text-lg text-blue-200 max-w-2xl mx-auto">
            Last updated: November 23, 2026
          </p>
        </div>

        <section className="mb-8 rounded-2xl border border-cyan-500/30 bg-cyan-500/10 p-6 text-left">
          <h2 className="text-xl font-bold text-white mb-3">Privacy at a glance</h2>
          <ul className="list-disc space-y-2 pl-5 text-blue-100">
            <li><strong>Who we serve:</strong> Merchants using CartGain for cart recovery, AI bargaining, analytics, and security on Shopify or WooCommerce stores.</li>
            <li><strong>What we process:</strong> Merchant account details, store configuration, abandoned cart contact and line-item data, and bounded presentation and learning events. We do not use raw chat text as a learning key.</li>
            <li><strong>Your choices:</strong> Merchants control email and WhatsApp channels and are responsible for obtaining customer consent. Shoppers can opt out of messages and skip AI bargaining at any time.</li>
            <li><strong>How long we keep it:</strong> Cart, bargain session, and communication data are retained for 90 days; audit and storefront experience logs for 180 days. Opt-out records are kept to honor customer choices.</li>
            <li><strong>Your rights:</strong> You can request access, correction, deletion, restriction, portability, or object to certain processing by emailing <a href="mailto:support@cart-gain.com" className="text-cyan-300 hover:underline">support@cart-gain.com</a>.</li>
          </ul>
        </section>

        <div className="bg-slate-800/50 border border-blue-700/30 rounded-2xl p-8 backdrop-blur-sm">
          <div className="prose prose-invert max-w-none">
            <div className="space-y-8 text-blue-100">
              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <Lock className="w-6 h-6 text-cyan-400" />
                  Introduction
                </h2>
                <p className="leading-relaxed">
                  CartGain (&ldquo;we,&rdquo; &ldquo;our,&rdquo; or &ldquo;us&rdquo;) is committed to protecting your privacy. This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you use our cart recovery platform for e-commerce businesses.
                </p>
                <p className="leading-relaxed mt-4">
                  We design our practices to align with the General Data Protection Regulation (GDPR), India&apos;s Digital Personal Data Protection Act (DPDP Act, 2023), and other applicable data protection laws. Merchants remain responsible for their own compliance, including obtaining any customer consent the applicable law requires before sending messages.
                </p>
              </section>

              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <Eye className="w-6 h-6 text-cyan-400" />
                  Information We Collect
                </h2>

                <div className="space-y-6">
                  <div>
                    <h3 className="text-lg font-semibold text-white mb-3">1. Personal Data</h3>
                    <ul className="list-disc pl-5 space-y-2">
                      <li><strong>Account Information:</strong> Name, email address, phone number, company name, and password when you create an account.</li>
                      <li><strong>Payment Information:</strong> Subscription and invoice records. Shopify store charges are processed by Shopify Billing; WooCommerce store charges are processed by Razorpay. Payment card details are handled by the relevant processor and are not stored by CartGain.</li>
                      <li><strong>Communication Data:</strong> Messages you send us via support, chat, or email.</li>
                    </ul>
                  </div>

                  <div>
                    <h3 className="text-lg font-semibold text-white mb-3">2. Business Data</h3>
                    <ul className="list-disc pl-5 space-y-2">
                      <li><strong>Store Information:</strong> E-commerce platform (Shopify or WooCommerce), store URL, webhook configuration, and scoped API credentials.</li>
                      <li><strong>Customer Data:</strong> Abandoned cart information including customer names, emails, phone numbers, and cart contents. Where a shopper is signed in, Shopify may also provide a first name, which is used only for greetings and personalised reminders.</li>
                      <li><strong>Storefront Experience Data:</strong> Limited presentation events from the bargain widget (invitation impression, invitation click, chat open) with a pseudonymous visitor key, the store, product, design variant, personality, and version. These events measure storefront performance; they do not include chat message text.</li>
                      <li><strong>Analytics Data:</strong> Recovery rates, conversion metrics, campaign performance, storefront funnel metrics, and purchase values adjusted for refunds and cancellations.</li>
                      <li><strong>Negotiation Learning Data:</strong> Pseudonymous session keys, negotiation context buckets, strategy identifiers, and commercial outcomes used to evaluate and improve negotiation strategies. Raw chat text is not used as a learning key.</li>
                    </ul>
                  </div>

                  <div>
                    <h3 className="text-lg font-semibold text-white mb-3">3. Automatically Collected Data</h3>
                    <ul className="list-disc pl-5 space-y-2">
                      <li><strong>Functional Data:</strong> Basic identifiers needed to run the service (for example, IP address and browser/device details in standard server logs).</li>
                      <li><strong>Session Data:</strong> Temporary session identifiers to keep you logged in.</li>
                      <li><strong>Cookies and analytics tags:</strong> We use essential cookies for functionality (such as keeping you logged in) and Google Tag Manager / Google Analytics for aggregate product and site measurement. We do not run third-party advertising trackers that profile visitors across sites.</li>
                    </ul>
                  </div>
                </div>
              </section>

              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <Database className="w-6 h-6 text-cyan-400" />
                  How We Use Your Data
                </h2>
                <p className="mb-4">We process your data for the following purposes:</p>
                <ul className="list-disc pl-5 space-y-2">
                  <li><strong>Data Minimization:</strong> We collect and process only the minimum personal data required to provide cart recovery value to merchants.</li>
                  <li><strong>Service Delivery:</strong> To provide, maintain, and improve our cart recovery services.</li>
                  <li><strong>Communication:</strong> To send recovery notifications via WhatsApp and email on your behalf after an explicit storefront or checkout opt-in. Approved WhatsApp templates do not require the shopper to send START first; the corresponding providers are configured and activated before these channels go live.</li>
                  <li><strong>Analytics:</strong> To track recovery performance, measure the storefront experience funnel, compare presentation variants, adjust recovered-revenue reporting for refunds and cancellations, and understand aggregate product/site usage through Google Tag Manager and Google Analytics.</li>
                  <li><strong>Bounded learning:</strong> To evaluate negotiation strategies and improve future offers. Learning is optional, can run in shadow mode, stays within merchant-approved pricing rules, and never replaces the hard price floor. Merchant voice settings (tone, humour level, emoji use and language) guide style only.</li>
                  <li><strong>Security:</strong> To detect and prevent fraud, unauthorized access, and security incidents.</li>
                  <li><strong>Legal Compliance:</strong> To comply with applicable laws and regulations.</li>
                </ul>
              </section>

              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <Lock className="w-6 h-6 text-cyan-400" />
                  Merchant Data Controls
                </h2>
                <ul className="list-disc pl-5 space-y-2">
                  <li>We disclose to merchants which data we process and the purpose for each processing activity.</li>
                  <li>We limit the use of merchant and customer data to cart recovery, account administration, support, security, and legal compliance.</li>
                  <li>We maintain retention periods so personal data is not kept longer than needed.</li>
                  <li>We require merchants to accept our Terms of Service, Privacy Policy, and Data Processing Agreement before using the service.</li>
                </ul>
              </section>

              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <Globe className="w-6 h-6 text-cyan-400" />
                  Data Sharing and Third Parties
                </h2>
                <p className="mb-4">We share data with the following categories of third parties:</p>
                <ul className="list-disc pl-5 space-y-2">
                  <li><strong>E-commerce Platform:</strong> Shopify or your self-hosted WooCommerce store, to sync cart, product, order, refund, and discount data.</li>
                  <li><strong>Communication Providers:</strong> WhatsApp Business API (operated by Meta) and Resend (Email) — activated as configured. Messages may be sent from a shared CartGain WhatsApp number or a merchant-supplied WhatsApp Business number. Inbound STOP replies are matched to the relevant merchant store using the recipient phone number and cart history.</li>
                  <li><strong>AI Services:</strong> OpenAI (GPT-4o / GPT-4o-mini) and, as a fallback, Groq (gpt-oss-120b) for AI-powered message generation — customer names and cart product details are processed to generate personalized recovery messages. Per OpenAI&apos;s published API data-usage policy, API inputs and outputs are not used for model training; the same applies to Groq for the OSS model used.</li>
                  <li><strong>Payment Processors:</strong> Shopify Billing for Shopify subscriptions and usage charges; Razorpay for WooCommerce subscriptions.</li>
                  <li><strong>Cloud Infrastructure:</strong> Vercel and Supabase for hosting and database.</li>
                  <li><strong>Legal Authorities:</strong> When required by law or to protect our rights.</li>
                </ul>
                <p className="mt-4">
                  Where sub-processor agreements are in place, third parties are bound by data processing terms and must comply with applicable data protection laws. CartGain maintains a sub-processor disclosure listing agreement status for each provider. See our <Link href="/dpa" className="text-cyan-400 hover:underline">Data Processing Agreement</Link> for details.
                </p>
              </section>

              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <Globe className="w-6 h-6 text-cyan-400" />
                  International Data Transfers
                </h2>
                <p className="leading-relaxed">
                  Your data may be transferred to and processed in countries other than your own. Where personal data is transferred out of your jurisdiction, we rely on available legal bases (such as the EU Standard Contractual Clauses offered by our providers, or the exemptions available under India&apos;s DPDP Act) and we contractually restrict how sub-processors use the data.
                </p>
              </section>

              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <Database className="w-6 h-6 text-cyan-400" />
                  Data Retention
                </h2>
                <p className="leading-relaxed">
                  We retain your data for as long as your account is active or as needed to provide services. Applied retention limits:
                </p>
                <ul className="list-disc pl-5 space-y-2 mt-3">
                  <li><strong>Cart data:</strong> Abandoned carts are deleted 90 days after abandonment. Carts tied to a recovered order are retained for billing integrity but their customer contact details, cart contents, platform customer id, coupon identifiers and any stored checkout recovery URL are anonymized or cleared, and the cart token is replaced with an opaque identifier.</li>
                  <li><strong>Bargain sessions:</strong> AI negotiation sessions and messages are deleted 90 days after they start.</li>
                  <li><strong>Negotiation learning:</strong> Learning outcomes and session-linked learning data are pruned after 90 days; detailed learning events follow the store&apos;s retention setting (180 days by default).</li>
                  <li><strong>Storefront experience events:</strong> Invitation impressions, clicks, and chat-open events are retained for 180 days and then pruned.</li>
                  <li><strong>Communication logs:</strong> Individual message records (including bodies and provider message ids) are deleted 90 days after the cart is abandoned; aggregate delivery counts are retained for reporting.</li>
                  <li><strong>Access logs:</strong> Internal audit logs of data access are deleted after 180 days.</li>
                  <li><strong>Verification tokens:</strong> Password-reset / verification tokens are deleted shortly after expiry.</li>
                  <li><strong>Opt-out / suppression records:</strong> kept for as long as needed to honor your customers&apos; choices.</li>
                </ul>
                <p className="leading-relaxed mt-4">
                  Automated schedules enforce these limits on a daily basis. Data is either irreversibly deleted or anonymized so it can no longer identify a person.
                </p>
              </section>

              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <Sparkles className="w-6 h-6 text-cyan-400" />
                  Automated Decision-Making
                </h2>
                <p className="leading-relaxed">
                  CartGain&apos;s optional <strong>AI Bargain</strong> feature uses automated decision-making to negotiate product prices with customers. If enabled for your store, the AI may accept, counter, or reject a customer&apos;s offer and generate a discount code — decisions that determine the final purchase price.
                </p>
                <ul className="list-disc pl-5 space-y-2 mt-3">
                  <li><strong>Human override:</strong> You set a floor price, so the AI can never sell below the price you approve.</li>
                  <li><strong>Customer opt-out:</strong> Customers are shown a clear &ldquo;Skip AI, buy at full price&rdquo; option that ends AI negotiation immediately and takes them to normal checkout.</li>
                  <li><strong>Merchant control:</strong> You can disable the AI bargain system entirely at any time from your dashboard.</li>
                  <li><strong>Bounded learning:</strong> Optional negotiation learning can run in shadow mode, is limited to merchant-approved strategies, and can only adjust within the existing engine rules. It never lowers the hard price floor.</li>
                </ul>
              </section>

              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <Shield className="w-6 h-6 text-cyan-400" />
                  Your Data Protection Rights
                </h2>
                <p className="mb-4">Depending on your location, you have the following rights:</p>
                <ul className="list-disc pl-5 space-y-2">
                  <li><strong>Access:</strong> Request a copy of your personal data.</li>
                  <li><strong>Rectification:</strong> Correct inaccurate or incomplete data.</li>
                  <li><strong>Erasure:</strong> Request deletion of your data (&ldquo;right to be forgotten&rdquo;).</li>
                  <li><strong>Restriction:</strong> Limit how we process your data.</li>
                  <li><strong>Data Portability:</strong> Receive your data in a structured, machine-readable format.</li>
                  <li><strong>Objection:</strong> Object to certain processing activities.</li>
                  <li><strong>Withdraw Consent:</strong> Withdraw consent at any time (where processing is consent-based).</li>
                </ul>
                <p className="mt-4">
                  To exercise these rights, contact us at <a href="mailto:support@cart-gain.com" className="text-cyan-400 hover:underline">support@cart-gain.com</a>.
                </p>
              </section>

              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <Phone className="w-6 h-6 text-cyan-400" />
                  WhatsApp &amp; Email Communications (Compliance)
                </h2>
                <div className="bg-blue-900/30 border border-blue-700/40 rounded-lg p-6">
                  <p className="font-semibold text-white mb-3">By using CartGain, you agree to the following:</p>
                  <ul className="list-disc pl-5 space-y-2">
                    <li><strong>Consent:</strong> You confirm that you have obtained explicit consent from your customers to receive WhatsApp and email messages on your behalf.</li>
                    <li><strong>Opt-out:</strong> All messages include clear instructions to opt-out (e.g., an unsubscribe link or WhatsApp opt-out).</li>
                    <li><strong>Message Frequency:</strong> Messages are sent based on cart abandonment events or your explicit opt-in, not exceeding reasonable frequency. Opt-in reminders do not require a START reply.</li>
                    <li><strong>Message &amp; Data Rates:</strong> Standard messaging and data rates may apply to recipients.</li>
                    <li><strong>Shared sender:</strong> CartGain may send messages from a shared WhatsApp Business number. A STOP reply is applied to the store identified by the recipient&apos;s phone number and cart history; merchants remain responsible for their own customer communications.</li>
                    <li><strong>Support:</strong> For help, recipients can contact your support team.</li>
                  </ul>
                </div>
              </section>

              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <Lock className="w-6 h-6 text-cyan-400" />
                  Data Security
                </h2>
                <p className="leading-relaxed">
                  We implement security measures including encryption in transit (TLS/SSL), app-level encryption of sensitive stored values (AES-256-GCM), access controls, rate limiting, audit logging of protected-data access, and provider-managed encryption for data at rest and backups. However, no system is 100% secure, and we cannot guarantee absolute security.
                </p>
              </section>

              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <Shield className="w-6 h-6 text-cyan-400" />
                  Children&apos;s Privacy
                </h2>
                <p className="leading-relaxed">
                  Our services are not directed to individuals under 18. We do not knowingly collect personal data from children. If you believe we have collected data from a child, please contact us immediately.
                </p>
              </section>

              <section>
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <Eye className="w-6 h-6 text-cyan-400" />
                  Changes to This Policy
                </h2>
                <p className="leading-relaxed">
                  We may update this Privacy Policy from time to time. We will notify you of material changes via email or prominent notice on our website. Continued use after changes constitutes acceptance.
                </p>
              </section>

              <section className="bg-gradient-to-r from-cyan-900/30 to-blue-900/30 border border-cyan-700/40 rounded-lg p-6">
                <h2 className="text-2xl font-bold text-white mb-4 flex items-center gap-3">
                  <Mail className="w-6 h-6 text-cyan-400" />
                  Contact Us
                </h2>
                <p className="mb-4">If you have questions about this Privacy Policy or our data practices:</p>
                <div className="space-y-2">
                  <p><strong>Email:</strong> <a href="mailto:support@cart-gain.com" className="text-cyan-400 hover:underline">support@cart-gain.com</a></p>
                  <p><strong>Legal:</strong> <a href="mailto:support@cart-gain.com" className="text-cyan-400 hover:underline">support@cart-gain.com</a></p>
                  <p><strong>Grievance Officer:</strong> <a href="mailto:support@cart-gain.com" className="text-cyan-400 hover:underline">support@cart-gain.com</a></p>
                  <p><strong>Address:</strong> Street No. 3, Line Par, Shanker Garden, Bahadurgarh, Haryana - 124507</p>
                  <p className="mt-3"><Link href="/dpa" className="text-cyan-400 hover:underline">View our Data Processing Agreement (DPA) &rarr;</Link></p>
                </div>
              </section>
            </div>
          </div>
        </div>

        <div className="mt-8 text-center">
          <div className="flex justify-center gap-6 text-sm text-blue-300">
            <Link href="/terms" className="hover:text-white transition">Terms of Service</Link>
            <span>&bull;</span>
            <Link href="/dpa" className="hover:text-white transition">DPA</Link>
            <span>&bull;</span>
            <Link href="/" className="hover:text-white transition">Home</Link>
          </div>
          <p className="mt-4 text-xs text-blue-400/60">
            &copy; 2026 CartGain. All rights reserved.
          </p>
        </div>
      </div>
    </div>
  )
}
