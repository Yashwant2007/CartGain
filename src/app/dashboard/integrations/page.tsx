'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import { CheckCircle2, XCircle, Settings, ExternalLink, Copy, Key, Webhook } from 'lucide-react'
import { useResolvedStoreId } from '@/hooks/useResolvedStoreId'
import { shopifySessionFetch } from '@/lib/shopify-session-fetch'
import { getShopifyEmbedParams, isInShopifyEmbed } from '@/lib/shopify-embed'

type IntegrationItem = {
  id: string
  name: string
  description: string
  icon: string
  connected: boolean
  status: string
  storeName?: string
  lastSync?: string
  credits?: number
  webhookConfigured?: boolean
  healthStatus?: string | null
  healthDetail?: string | null
  lastHealthCheckAt?: string | null
  credentialFingerprint?: string | null
  counts?: { products: number; orders: number }
}

type IntegrationStatus = {
  store: {
    id: string
    name: string
    domain: string
    platform: string
    connected: boolean
    lastSync: string
    apiKey?: string | null
    apiSecret?: string | null
  }
  integrations: IntegrationItem[]
  messagingServices: IntegrationItem[]
}

type CredentialModal = {
  type: 'woocommerce' | 'magento' | 'bigcommerce' | 'custom' | 'whatsapp' | 'resend' | 'onesignal'
  name: string
  icon: string
} | null

export default function IntegrationsPage() {
  const { storeId, loading: resolvingStore, error: storeError } = useResolvedStoreId()
  const [status, setStatus] = useState<IntegrationStatus | null>(null)
  const [loadingData, setLoadingData] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionMsg, setActionMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [credentialModal, setCredentialModal] = useState<CredentialModal>(null)
  const [wooModal, setWooModal] = useState(false)
  const [wooConnecting, setWooConnecting] = useState(false)
  const [wooCode, setWooCode] = useState<{ code: string; expiresAt: string } | null>(null)
  const [wooError, setWooError] = useState<string | null>(null)
  const [shopifyModal, setShopifyModal] = useState(false)
  const [shopifyDomain, setShopifyDomain] = useState('')
  const [shopifyEmbedded, setShopifyEmbedded] = useState(false)
  const [embeddedShop, setEmbeddedShop] = useState('')
  const [shopifyConnecting, setShopifyConnecting] = useState(false)
  const [shopifyInputError, setShopifyInputError] = useState<string | null>(null)
  const [shopifyHealth, setShopifyHealth] = useState<{ connected: boolean; error?: string; reauthRequired?: boolean; shopName?: string } | null>(null)
  const popupRef = useRef<Window | null>(null)

  const loadStatus = useCallback(async () => {
    if (!storeId) return
    try {
      setLoadingData(true)
      setLoadError(null)
      const res = await shopifySessionFetch('/api/integrations/status')
      if (!res.ok) throw new Error('Failed to load integrations')
      const data = await res.json()
      setStatus(data)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Failed to load integrations')
    } finally {
      setLoadingData(false)
    }
  }, [storeId])

  useEffect(() => { loadStatus() }, [loadStatus])

  useEffect(() => {
    if (!isInShopifyEmbed()) return
    const { shop } = getShopifyEmbedParams()
    setShopifyEmbedded(true)
    if (shop) setEmbeddedShop(shop)
  }, [])

  // Listen for the shopify-connected page to signal back when OAuth completes
  useEffect(() => {
    const handler = (e: MessageEvent) => {
      if (e.data === 'shopify_connected') {
        setActionMsg({ type: 'success', text: 'Shopify store connected successfully!' })
        loadStatus()
        if (popupRef.current) {
          popupRef.current.close()
          popupRef.current = null
        }
      }
    }
    window.addEventListener('message', handler)
    return () => window.removeEventListener('message', handler)
  }, [loadStatus])

  // Safety net for the OAuth popup: if the popup closes without delivering its
  // postMessage (blocked message, browser quirk), refresh the connection state
  // as soon as the merchant returns to this tab so the page never keeps showing
  // the store as "not connected" after a successful connect.
  useEffect(() => {
    const onFocus = () => { if (popupRef.current) { popupRef.current = null; loadStatus() } }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [loadStatus])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('shopify_connected') === 'true') {
      setActionMsg({ type: 'success', text: 'Shopify store connected successfully!' })
      window.history.replaceState({}, '', window.location.pathname)
      loadStatus()
    }
    if (params.get('shopify_error')) {
      setActionMsg({ type: 'error', text: decodeURIComponent(params.get('shopify_error')!) })
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [loadStatus])

  // Check Shopify connection health when store is connected via Shopify
  useEffect(() => {
    const shopifyIntegration = status?.integrations.find(i => i.id === 'shopify')
    if (!shopifyIntegration?.connected) return
    setShopifyHealth(null)
    shopifySessionFetch('/api/shopify/health')
      .then(async r => {
        if (!r.ok) return
        const data = await r.json()
        setShopifyHealth(data)
      })
      .catch(() => {})
  }, [status])

  // Auto-trigger Shopify OAuth if the merchant arrived from a Shopify install flow
  useEffect(() => {
    if (!status?.store || status.integrations.find(i => i.id === 'shopify')?.connected) return

    shopifySessionFetch('/api/shopify/pending-install')
      .then(async r => {
        if (!r.ok) return
        const { shop }: { shop: string | null } = await r.json()
        if (!shop) return
        const res = await shopifySessionFetch('/api/shopify/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ shop, storeId: status.store.id }),
        })
        if (!res.ok) {
          const data = await res.json().catch(() => null)
          setActionMsg({ type: 'error', text: data?.error || data?.message || 'Failed to initiate Shopify connection. Please try again.' })
          return
        }
        const data = await res.json()
        if (!data.authUrl) return
        // Auto-install: merchant came from Shopify install flow, not inside admin iframe
        window.location.href = data.authUrl
      })
      .catch(() => {
        setActionMsg({ type: 'error', text: 'Failed to initiate Shopify connection. Please try again.' })
      })
  }, [status])

  // Close the Shopify modal on Escape
  useEffect(() => {
    if (!shopifyModal) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShopifyModal(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shopifyModal])

  useEffect(() => {
    if (!wooModal) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setWooModal(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [wooModal])

  const updatePlatform = async (platform: string, data: Record<string, string>) => {
    const res = await shopifySessionFetch('/api/stores/current', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform, ...data }),
    })
    if (!res.ok) throw new Error('Failed to update store')
    await loadStatus()
  }

  const handleShopifyConnect = async (rawDomain: string) => {
    if (!status?.store) return
    setShopifyConnecting(true)
    setShopifyInputError(null)

    // Open popup BEFORE await to preserve browser's user-gesture context.
    // window.open after an await is blocked by most browsers as a popup.
    const popup = window.open('', '_blank')

    try {
      const source = shopifyEmbedded ? embeddedShop : rawDomain
      let domain = source.trim().toLowerCase()
      if (!domain) throw new Error('Shopify store was not detected in this embedded session.')
      if (domain.startsWith('http://') || domain.startsWith('https://')) {
        domain = new URL(domain).hostname
      }
      domain = domain.split('/')[0]
      domain = domain.replace(/\.myshopify\.com$/, '')
      if (!domain) throw new Error('Please enter your Shopify store name.')
      domain = `${domain}.myshopify.com`

      const res = await shopifySessionFetch('/api/shopify/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shop: domain, storeId: status.store.id }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || data.message || 'Failed to initiate connection')

      setShopifyModal(false)

      if (popup) {
        popup.location.href = data.authUrl
        popupRef.current = popup
        setActionMsg({ type: 'success', text: 'A new tab has opened for Shopify authorization — complete the steps there, then come back here.' })
      } else {
        window.location.href = data.authUrl
      }
    } catch (error) {
      if (popup) popup.close()
      setShopifyInputError(error instanceof Error ? error.message : 'Connection failed')
    } finally {
      setShopifyConnecting(false)
    }
  }

  const handleDisconnect = async (integration: IntegrationItem) => {
    try {
      if (integration.id === 'woocommerce') {
        const res = await shopifySessionFetch('/api/integrations/woocommerce/disconnect', { method: 'POST' })
        if (!res.ok) throw new Error('Failed to disconnect WooCommerce')
      } else {
        await updatePlatform('custom', { apiKey: '', apiSecret: '' })
      }
      setActionMsg({ type: 'success', text: `${integration.name} disconnected successfully` })
      await loadStatus()
    } catch (error) {
      setActionMsg({ type: 'error', text: `Failed to disconnect ${integration.name}` })
    }
  }

  const handleCredentialConnect = async (platform: string, credentials: Record<string, string>) => {
    try {
      await updatePlatform(platform, credentials)
      setCredentialModal(null)
      setActionMsg({ type: 'success', text: `${platform.charAt(0).toUpperCase() + platform.slice(1)} connected successfully` })
    } catch (error) {
      setActionMsg({ type: 'error', text: `Failed to connect ${platform}` })
    }
  }

  const startWooConnect = async () => {
    setWooModal(true)
    setWooConnecting(true)
    setWooError(null)
    setWooCode(null)
    try {
      const res = await shopifySessionFetch('/api/integrations/woocommerce/connect', {
        method: 'POST',
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not start WooCommerce connection')
      setWooCode({ code: data.code, expiresAt: data.expiresAt })
    } catch (error) {
      setWooError(error instanceof Error ? error.message : 'Could not start WooCommerce connection')
    } finally {
      setWooConnecting(false)
    }
  }

  const checkWooConnection = async () => {
    setWooConnecting(true)
    setWooError(null)
    try {
      const res = await shopifySessionFetch('/api/integrations/woocommerce/status')
      const data = await res.json()
      if (!res.ok || !data.connected) {
        throw new Error(data.error || 'Not connected yet. Finish the steps in WordPress, then check again.')
      }
      setWooModal(false)
      setActionMsg({ type: 'success', text: 'WooCommerce store connected successfully!' })
      await loadStatus()
    } catch (error) {
      setWooError(error instanceof Error ? error.message : 'Could not check the connection')
    } finally {
      setWooConnecting(false)
    }
  }

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setActionMsg({ type: 'success', text: 'Copied to clipboard' })
    } catch {
      setActionMsg({ type: 'error', text: 'Failed to copy' })
    }
  }

  const integrations = status?.integrations ?? []
  const messagingServices = status?.messagingServices ?? []
  const isLoading = resolvingStore || loadingData
  const error = storeError || loadError

  const platformActions: Record<string, { onConnect: () => void; onDisconnect: () => void }> = {
    shopify: {
      onConnect: () => {
        setShopifyDomain('')
        if (!shopifyEmbedded) setEmbeddedShop('')
        setShopifyInputError(null)
        setShopifyModal(true)
      },
      onDisconnect: () => handleDisconnect(integrations.find(i => i.id === 'shopify')!),
    },
    woocommerce: {
      onConnect: startWooConnect,
      onDisconnect: () => handleDisconnect(integrations.find(i => i.id === 'woocommerce')!),
    },
    magento: {
      onConnect: () => setCredentialModal({ type: 'magento', name: 'Magento', icon: '🔷' }),
      onDisconnect: () => handleDisconnect(integrations.find(i => i.id === 'magento')!),
    },
    bigcommerce: {
      onConnect: () => setCredentialModal({ type: 'bigcommerce', name: 'BigCommerce', icon: '🏪' }),
      onDisconnect: () => handleDisconnect(integrations.find(i => i.id === 'bigcommerce')!),
    },
    custom: {
      onConnect: () => setCredentialModal({ type: 'custom', name: 'Custom API', icon: '⚡' }),
      onDisconnect: () => handleDisconnect(integrations.find(i => i.id === 'custom')!),
    },
  }

  const messagingActions: Record<string, { onConnect: () => void }> = {
    whatsapp: { onConnect: () => setCredentialModal({ type: 'whatsapp', name: 'WhatsApp Business', icon: '📱' }) },
    resend: { onConnect: () => setCredentialModal({ type: 'resend', name: 'Resend', icon: '📧' }) },
    onesignal: { onConnect: () => setCredentialModal({ type: 'onesignal', name: 'OneSignal', icon: '🔔' }) },
  }

  return (
    <div className="space-y-6">
      {actionMsg && (
        <div className={`px-4 py-3 rounded-lg text-sm font-medium ${
          actionMsg.type === 'success' ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/40' : 'bg-red-600/20 text-red-300 border border-red-500/40'
        }`}>
          {actionMsg.text}
          <button onClick={() => setActionMsg(null)} aria-label="Dismiss message" className="float-right ml-4 opacity-60 hover:opacity-100">&times;</button>
        </div>
      )}

      {shopifyHealth && !shopifyHealth.connected && shopifyHealth.error && (
        <div className="bg-amber-600/20 border border-amber-500/40 rounded-xl p-4 flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-amber-300">Shopify connection issue</p>
            <p className="text-xs text-amber-300/70 mt-1">{shopifyHealth.error}</p>
          </div>
          <button
            onClick={() => { setShopifyDomain(''); setShopifyInputError(null); setShopifyModal(true) }}
            className="shrink-0 px-4 py-1.5 text-xs font-medium bg-gradient-to-r from-cyan-500 to-blue-500 text-white rounded-lg hover:shadow-lg hover:shadow-cyan-500/50 transition-all"
          >
            Reconnect
          </button>
        </div>
      )}

      <div>
        <h1 className="text-2xl font-bold text-white">Integrations</h1>
        <p className="text-blue-300/80 mt-1">
          {status?.store
            ? `Connected store: ${status.store.name} (${status.store.platform})`
            : 'Connect your store and messaging services'}
        </p>
      </div>

      {isLoading && <div className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-6 text-sm text-blue-300/80">Loading integrations...</div>}
      {error && <div className="bg-slate-800/50 border border-red-700/30 rounded-xl p-6 text-sm text-red-300/80">{error}</div>}

      <section>
        <h2 className="text-lg font-semibold text-white mb-4">E-commerce Platforms</h2>
        <div className="grid gap-4">
          {integrations.map((integration) => {
            const actions = platformActions[integration.id]
            return (
              <IntegrationCard
                key={integration.id}
                integration={integration}
                onConnect={actions?.onConnect ?? (() => {})}
                onDisconnect={actions?.onDisconnect ?? (() => {})}
              />
            )
          })}
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white mb-4">Messaging Services</h2>
        <div className="grid gap-4">
          {messagingServices.map((service) => {
            const actions = messagingActions[service.id]
            return (
              <IntegrationCard
                key={service.id}
                integration={service}
                onConnect={actions?.onConnect ?? (() => {})}
                onDisconnect={() => {}}
                isMessaging
              />
            )
          })}
        </div>
      </section>

      <section className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-6 backdrop-blur-sm">
        <h2 className="text-lg font-semibold text-white mb-4">API Access</h2>
        <div className="space-y-4">
          <div className="flex items-center justify-between p-4 bg-slate-700/40 border border-blue-700/30 rounded-lg hover:border-blue-700/60 transition-all">
            <div className="flex items-start space-x-3">
              <Key className="w-5 h-5 text-cyan-400 mt-0.5" />
              <div>
                <h3 className="font-medium text-white">REST API Key</h3>
                <p className="text-sm text-blue-300/60">Programmatic access to CartGain data</p>
                {status?.store.apiKey ? (
                  <div className="mt-2 flex items-center space-x-2">
                    <code className="px-2 py-1 bg-slate-900/60 rounded text-xs font-mono text-cyan-300">
                      {status.store.apiKey}
                    </code>
                    <span className="text-xs text-blue-300/40">Stored securely server-side</span>
                  </div>
                ) : (
                  <p className="text-xs text-blue-300/40 mt-1">Connect an e-commerce platform to generate an API key</p>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between p-4 bg-slate-700/40 border border-blue-700/30 rounded-lg hover:border-blue-700/60 transition-all">
            <div className="flex items-start space-x-3">
              <Webhook className="w-5 h-5 text-cyan-400 mt-0.5" />
              <div>
                <h3 className="font-medium text-white">Webhook Endpoint</h3>
                <p className="text-sm text-blue-300/60">Receive real-time cart events</p>
                <p className="text-xs text-blue-300/40 mt-1">POST to this URL to receive cart recovery events</p>
              </div>
            </div>
            <button onClick={() => {
              const webhookUrl = `${window.location.origin}/api/webhooks/shopify`
              handleCopy(webhookUrl)
            }} className="px-4 py-2 text-sm bg-gradient-to-r from-cyan-500 to-blue-500 text-white rounded-lg hover:shadow-lg hover:shadow-cyan-500/50 transition-all">
              Copy Webhook URL
            </button>
          </div>
        </div>
      </section>

      {credentialModal && (
        <CredentialModalComponent
          modal={credentialModal}
          onConnect={handleCredentialConnect}
          onClose={() => setCredentialModal(null)}
        />
      )}

      {wooModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="woocommerce-modal-title"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={() => setWooModal(false)}
        >
          <div className="bg-slate-800 border border-blue-700/50 rounded-xl p-4 sm:p-6 w-full max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto shadow-2xl shadow-cyan-500/10" onClick={e => e.stopPropagation()}>
            <h3 id="woocommerce-modal-title" className="text-lg font-semibold text-white mb-2">Connect WooCommerce</h3>
            <p className="text-sm text-blue-300/70 mb-4">
              Generate a one-time code here, then finish the connection inside the CartGain plugin on your WordPress site.
            </p>

            <ol className="list-decimal list-inside space-y-2 text-sm text-blue-200/80 mb-5">
              <li>Install and activate the CartGain WooCommerce plugin on your site.</li>
              <li>In WooCommerce, go to Settings → Advanced → REST API and create a Read/Write key.</li>
              <li>Open CartGain in WordPress, paste the code below with your store URL, Consumer Key and Consumer Secret, then click Connect.</li>
              <li>Return here and check the connection.</li>
            </ol>

            {wooError && (
              <div className="mb-4 p-3 bg-red-600/20 border border-red-500/40 rounded-lg text-sm text-red-300">{wooError}</div>
            )}

            <div className="bg-slate-700/40 border border-blue-700/30 rounded-lg p-4 mb-5">
              <p className="text-xs text-blue-300/60 mb-2">One-time connection code</p>
              <div className="flex items-center gap-2">
                <code className="flex-1 p-2 bg-slate-900/70 rounded text-cyan-300 text-sm break-all">
                  {wooCode?.code ?? (wooConnecting ? 'Generating...' : '')}
                </code>
                <button
                  onClick={() => wooCode && handleCopy(wooCode.code)}
                  disabled={!wooCode}
                  className="px-3 py-2 text-sm rounded-lg border border-blue-700/40 text-blue-200 hover:bg-slate-700/50 disabled:opacity-50"
                >
                  Copy
                </button>
              </div>
              {wooCode && (
                <p className="text-xs text-blue-300/40 mt-2">
                  Expires {new Date(wooCode.expiresAt).toLocaleString()}
                </p>
              )}
            </div>

            <div className="flex space-x-3">
              <button
                onClick={() => setWooModal(false)}
                className="flex-1 py-2.5 text-sm text-blue-300/60 hover:text-white border border-blue-700/40 rounded-lg transition-colors"
              >
                Close
              </button>
              <button
                onClick={checkWooConnection}
                disabled={wooConnecting || !wooCode}
                className="flex-1 py-2.5 bg-gradient-to-r from-cyan-500 to-blue-500 text-white font-medium rounded-lg hover:shadow-lg hover:shadow-cyan-500/50 disabled:opacity-50 transition-all"
              >
                {wooConnecting && wooCode ? 'Checking...' : 'Check connection'}
              </button>
            </div>
          </div>
        </div>
      )}

      {shopifyModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="shopify-modal-title"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={() => setShopifyModal(false)}
        >
          <div className="bg-slate-800 border border-blue-700/50 rounded-xl p-4 sm:p-6 w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto shadow-2xl shadow-cyan-500/10" onClick={e => e.stopPropagation()}>
            <div className="flex items-center space-x-3 mb-4">
              <span className="text-2xl">🛍️</span>
              <h3 id="shopify-modal-title" className="text-lg font-semibold text-white">Connect Shopify Store</h3>
            </div>

            {shopifyInputError && (
              <div className="mb-4 p-3 bg-red-600/20 border border-red-500/40 rounded-lg text-sm text-red-300">{shopifyInputError}</div>
            )}

            <div className="space-y-4">
              {shopifyEmbedded ? (
                <div>
                  <label className="block text-sm font-medium text-blue-200 mb-1">Shopify store</label>
                  <div className="px-3 py-2 bg-slate-700/50 border border-blue-700/50 rounded-lg text-sm text-white">
                    {embeddedShop || 'Detecting store from your Shopify admin session…'}
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-sm font-medium text-blue-200 mb-1">Store name</label>
                  <p className="text-xs text-blue-300/60 mb-2">Found in your Shopify admin URL:</p>
                  <div className="flex items-center bg-slate-700/50 border border-blue-700/50 rounded-lg overflow-hidden focus-within:border-cyan-400/70 focus-within:ring-1 focus-within:ring-cyan-400/30">
                    <input
                      type="text"
                      value={shopifyDomain}
                      onChange={e => setShopifyDomain(e.target.value)}
                      placeholder="your-store-name"
                      className="flex-1 px-3 py-2 bg-transparent text-white text-sm focus:outline-none placeholder-blue-400/40"
                      autoFocus
                      required
                    />
                    <span className="pr-3 text-sm text-blue-400/60 select-none">.myshopify.com</span>
                  </div>
                </div>
              )}

              <div className="bg-slate-700/40 border border-blue-700/30 rounded-lg p-4 space-y-3">
                <p className="text-sm font-medium text-cyan-300">Permissions requested</p>
                <div className="space-y-1.5 text-sm text-blue-300/70">
                  <div className="flex items-start space-x-2">
                    <span className="text-emerald-400 mt-0.5">✓</span>
                    <span><strong className="text-blue-200">Orders</strong> — read</span>
                  </div>
                  <div className="flex items-start space-x-2">
                    <span className="text-emerald-400 mt-0.5">✓</span>
                    <span><strong className="text-blue-200">Customers</strong> — read</span>
                  </div>
                  <div className="flex items-start space-x-2">
                    <span className="text-emerald-400 mt-0.5">✓</span>
                    <span><strong className="text-blue-200">Products</strong> — read</span>
                  </div>
                  <div className="flex items-start space-x-2">
                    <span className="text-emerald-400 mt-0.5">✓</span>
                    <span><strong className="text-blue-200">Discounts</strong> — write</span>
                  </div>
                </div>
                <p className="text-xs text-blue-300/40 mt-2">
                  CartGain uses these permissions to track abandoned carts, send recovery messages, and attribute revenue. We never share your data.
                </p>
              </div>

              <p className="text-xs text-blue-300/50 text-center">
                By connecting, you agree to CartGain&apos;s{' '}
                <a href="/terms" target="_blank" rel="noopener noreferrer" className="text-cyan-400 hover:text-cyan-300 underline">Terms of Service</a>
                {' '}and{' '}
                <a href="/privacy" target="_blank" rel="noopener noreferrer" className="text-cyan-400 hover:text-cyan-300 underline">Privacy Policy</a>.
              </p>

              <div className="flex space-x-3">
                <button
                  onClick={() => setShopifyModal(false)}
                  className="flex-1 py-2.5 text-sm text-blue-300/60 hover:text-white border border-blue-700/40 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() => handleShopifyConnect(shopifyDomain)}
                  disabled={shopifyConnecting || (shopifyEmbedded ? !embeddedShop : !shopifyDomain.trim())}
                  className="flex-1 py-2.5 bg-gradient-to-r from-cyan-500 to-blue-500 text-white font-medium rounded-lg hover:shadow-lg hover:shadow-cyan-500/50 disabled:opacity-50 transition-all"
                >
                  {shopifyConnecting ? 'Connecting...' : 'Continue to Shopify →'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function IntegrationCard({
  integration,
  onConnect,
  onDisconnect,
  isMessaging = false,
}: {
  integration: IntegrationItem
  onConnect: () => void
  onDisconnect: () => void
  isMessaging?: boolean
}) {
  const [busy, setBusy] = useState(false)

  const handleConnect = async () => {
    setBusy(true)
    await onConnect()
    setBusy(false)
  }

  return (
    <div className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-5 backdrop-blur-sm">
      <div className="flex items-start justify-between">
        <div className="flex items-start space-x-3">
          <div className="text-2xl leading-none mt-0.5">{integration.icon}</div>
          <div>
            <div className="flex items-center space-x-2">
              <h3 className="font-semibold text-white text-sm">{integration.name}</h3>
              {integration.connected ? (
                <span className="flex items-center text-xs text-emerald-400"><CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Connected</span>
              ) : (
                <span className="flex items-center text-xs text-blue-300/40"><XCircle className="w-3.5 h-3.5 mr-1" /> Disconnected</span>
              )}
            </div>
            <p className="text-sm text-blue-300/70 mt-1">{integration.description}</p>
            {integration.connected && integration.storeName && (
              <p className="text-xs text-emerald-400/80 mt-1.5">Store: {integration.storeName}</p>
            )}
            {integration.connected && integration.lastSync && (
              <p className="text-xs text-blue-300/50 mt-0.5">Last sync: {new Date(integration.lastSync).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
            )}
            {integration.id === 'woocommerce' && integration.connected && (
              <p className={`text-xs mt-1 ${integration.healthStatus === 'healthy' ? 'text-emerald-400/80' : 'text-amber-300/90'}`}>
                Webhook: {integration.webhookConfigured ? 'configured' : 'missing'} · Health: {integration.healthStatus || 'not checked'} · {integration.counts?.products ?? 0} products · {integration.counts?.orders ?? 0} orders
              </p>
            )}
            {isMessaging && integration.credits !== undefined && (
              <p className="text-xs text-cyan-400/80 mt-1.5">
                {integration.connected ? `${integration.credits.toLocaleString('en-IN')} credits available` : 'Configure to start using'}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-col items-end space-y-2 shrink-0 ml-4">
          {integration.connected ? (
            <>
              <button onClick={onDisconnect} className="px-3 py-1.5 text-xs text-red-400 hover:bg-red-600/20 rounded-lg transition-colors border border-red-500/30 hover:border-red-500/50">
                Disconnect
              </button>
              <button aria-label={`${integration.name} settings`} className="p-1.5 hover:bg-slate-700/50 rounded-lg transition-colors">
                <Settings className="w-4 h-4 text-blue-300/60" />
              </button>
            </>
          ) : (
            <button onClick={handleConnect} disabled={busy} className="px-4 py-2 text-sm rounded-lg bg-gradient-to-r from-cyan-500 to-blue-500 text-white font-medium hover:shadow-lg hover:shadow-cyan-500/50 disabled:opacity-50 transition-all">
              {busy ? 'Connecting...' : 'Connect'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

const CREDENTIAL_FORMS: Record<string, {
  title: string
  fields: Array<{ key: string; label: string; placeholder: string; type?: string }>
  docUrl: string
  description: string
}> = {
  woocommerce: {
    title: 'Connect WooCommerce',
    description: 'Enter your WooCommerce API credentials from WordPress admin > WooCommerce > Settings > Advanced > REST API.',
    fields: [
      { key: 'domain', label: 'Store URL', placeholder: 'https://yourstore.com', type: 'url' },
      { key: 'apiKey', label: 'Consumer Key', placeholder: 'ck_...' },
      { key: 'apiSecret', label: 'Consumer Secret', placeholder: 'cs_...' },
    ],
    docUrl: 'https://woocommerce.com/document/rest-api/',
  },
  magento: {
    title: 'Connect Magento',
    description: 'Enter your Magento integration credentials from System > Extensions > Integrations.',
    fields: [
      { key: 'domain', label: 'Store URL', placeholder: 'https://yourstore.com', type: 'url' },
      { key: 'apiKey', label: 'Integration Access Token', placeholder: 'Enter access token' },
      { key: 'apiSecret', label: 'Integration Secret', placeholder: 'Enter secret key' },
    ],
    docUrl: 'https://devdocs.magento.com/guides/v2.4/get-started/authentication/gs-authentication-token.html',
  },
  bigcommerce: {
    title: 'Connect BigCommerce',
    description: 'Enter your BigCommerce API credentials from Advanced Settings > API Accounts.',
    fields: [
      { key: 'domain', label: 'Store URL', placeholder: 'https://yourstore.com', type: 'url' },
      { key: 'apiKey', label: 'Client ID', placeholder: 'Enter client ID' },
      { key: 'apiSecret', label: 'Client Secret', placeholder: 'Enter client secret' },
    ],
    docUrl: 'https://developer.bigcommerce.com/api-docs/getting-started/authentication',
  },
  custom: {
    title: 'Custom API Integration',
    description: 'Connect via our REST API. Enter your store details and we will generate API credentials.',
    fields: [
      { key: 'domain', label: 'Store URL', placeholder: 'https://yourstore.com', type: 'url' },
      { key: 'apiKey', label: 'API Key', placeholder: 'Create a unique API key' },
      { key: 'apiSecret', label: 'API Secret', placeholder: 'Create a secret key' },
    ],
    docUrl: '/dashboard/integrations',
  },
  whatsapp: {
    title: 'WhatsApp Business Configuration',
    description: 'WhatsApp Business API is configured via environment variables. Add these to your Vercel project dashboard.',
    fields: [
      { key: 'WHATSAPP_BUSINESS_TOKEN', label: 'WHATSAPP_BUSINESS_TOKEN', placeholder: 'EAxxxxxxxxxxxxxxxx' },
      { key: 'WHATSAPP_PHONE_NUMBER_ID', label: 'WHATSAPP_PHONE_NUMBER_ID', placeholder: '123456789' },
    ],
    docUrl: 'https://developers.facebook.com/docs/whatsapp/cloud-api',
  },
  resend: {
    title: 'Resend Configuration',
    description: 'Resend is configured via environment variable. Add this to your Vercel project dashboard.',
    fields: [
      { key: 'RESEND_API_KEY', label: 'RESEND_API_KEY', placeholder: 're_xxxxx' },
    ],
    docUrl: 'https://resend.com/docs/api-reference/introduction',
  },
  onesignal: {
    title: 'OneSignal Configuration',
    description: 'OneSignal is configured via environment variables. Add these to your Vercel project dashboard.',
    fields: [
      { key: 'ONESIGNAL_APP_ID', label: 'ONESIGNAL_APP_ID', placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx' },
      { key: 'ONESIGNAL_API_KEY', label: 'ONESIGNAL_API_KEY', placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx' },
    ],
    docUrl: 'https://documentation.onesignal.com/docs',
  },
}

function CredentialModalComponent({
  modal,
  onConnect,
  onClose,
}: {
  modal: CredentialModal
  onConnect: (platform: string, credentials: Record<string, string>) => Promise<void>
  onClose: () => void
}) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!modal) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modal, onClose])

  if (!modal) return null
  const form = CREDENTIAL_FORMS[modal.type]
  const isMessaging = ['whatsapp', 'resend', 'onesignal'].includes(modal.type)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isMessaging) {
      const envList = form.fields.map((f) => f.key).join(', ')
      setError(`Set these environment variables in your Vercel dashboard: ${envList}. After deployment, refresh this page.`)
      return
    }

    setVerifying(true)
    setError(null)

    try {
      const verifyRes = await shopifySessionFetch('/api/integrations/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: modal.type, ...values }),
      })
      const verifyData = await verifyRes.json()
      if (!verifyRes.ok || !verifyData.verified) {
        throw new Error(verifyData.error || 'Verification failed. Check your credentials.')
      }

      setVerifying(false)
      setSaving(true)
      await onConnect(modal.type, values)
    } catch (err) {
      setVerifying(false)
      setSaving(false)
      setError(err instanceof Error ? err.message : 'Connection failed')
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="credential-modal-title"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div className="bg-slate-800 border border-blue-700/50 rounded-xl p-4 sm:p-6 w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto shadow-2xl shadow-cyan-500/10" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center space-x-3 mb-4">
          <span className="text-2xl">{modal.icon}</span>
          <h3 id="credential-modal-title" className="text-lg font-semibold text-white">{form.title}</h3>
        </div>

        <p className="text-sm text-blue-300/70 mb-5">{form.description}</p>

        {error && (
          <div className="mb-4 p-3 bg-red-600/20 border border-red-500/40 rounded-lg text-sm text-red-300">{error}</div>
        )}

        {isMessaging ? (
          <div className="space-y-3 mb-5">
            {form.fields.map((field) => (
              <div key={field.key} className="p-3 bg-slate-700/40 border border-blue-700/30 rounded-lg">
                <p className="text-xs text-blue-300/60 font-mono mb-1">{field.key}</p>
                <p className="text-xs text-blue-300/40 font-mono break-all">{field.placeholder}</p>
              </div>
            ))}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 mb-5">
            {form.fields.map((field) => (
              <div key={field.key}>
                <label className="block text-sm font-medium text-blue-200 mb-1">{field.label}</label>
                <input
                  type={field.type || 'text'}
                  value={values[field.key] || ''}
                  onChange={(e) => setValues({ ...values, [field.key]: e.target.value })}
                  placeholder={field.placeholder}
                  className="w-full px-3 py-2 bg-slate-700/50 border border-blue-700/50 text-white rounded-lg text-sm focus:outline-none focus:border-cyan-400/70 focus:ring-1 focus:ring-cyan-400/30"
                  required
                />
              </div>
            ))}
            <button
              type="submit"
              disabled={saving || verifying}
              className="w-full py-2.5 bg-gradient-to-r from-cyan-500 to-blue-500 text-white font-medium rounded-lg hover:shadow-lg hover:shadow-cyan-500/50 disabled:opacity-50 transition-all"
            >
              {verifying ? 'Verifying...' : saving ? 'Connecting...' : 'Save & Connect'}
            </button>
          </form>
        )}

        <a href={form.docUrl} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center text-sm text-cyan-400 hover:text-cyan-300 transition-colors mb-4">
          <ExternalLink className="w-4 h-4 mr-1.5" />
          View Documentation
        </a>

        <button onClick={onClose} className="w-full py-2 text-sm text-blue-300/60 hover:text-white transition-colors">
          Cancel
        </button>
      </div>
    </div>
  )
}
