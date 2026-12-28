'use client'

import { useEffect, useState, useRef, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useResolvedStoreId } from '@/hooks/useResolvedStoreId'
import { shopifySessionFetch } from '@/lib/shopify-session-fetch'
import {
  Sparkles,
  Save,
  Loader2,
  MessageSquare,
  TrendingUp,
  Percent,
  Users,
  ListChecks,
  Settings,
  BarChart3,
  IndianRupee,
  RotateCcw,
  PlayCircle,
  Link2,
  Target,
  Timer,
  Gauge,
  MousePointerClick,
  ShoppingBag,
  Receipt,
  Palette,
  Truck,
  Wallet,
  Package,
  AlertTriangle,
  Pause,
  Bell,
  HelpCircle,
  Plus,
  Trash2,
} from 'lucide-react'
import { DemoPanel } from './demo-panel'
import { ProductCatalogPanel } from './product-catalog'
import { BargainExperienceStudio } from './experience-studio'
import { StorefrontPerformance } from './storefront-performance'
import { isShopkeeperPersonality } from '@/lib/bargain/experience/personality'
import {
  ABUSE_STRICTNESS_LABELS,
  ABUSE_STRICTNESS_VALUES,
  NEGOTIATION_STYLE_LABELS,
  NEGOTIATION_STYLE_VALUES,
} from '@/lib/bargain/merchant-modes'
import { defaultGoalWindow, formatZonedDateTimeInput, parseZonedDateTimeInput } from '@/lib/bargain/dashboard-goal-time'
import { TREND_REGION_VALUES } from '@/lib/bargain/trend/types'
import { sanitizeTrendConfig, TREND_TOPIC_CATALOG, TREND_TOPIC_IDS } from '@/lib/bargain/trend/catalog'

export const dynamic = 'force-dynamic'

type BargainConfig = {
  id: string
  storeId: string
  enabled: boolean
  maxAttempts: number
  aiPersona: string
  shopkeeperPersonality: string
  experiencePublished?: unknown
  language: string
  minProfitPercent: number
  sessionTimeout: number
  goalEnabled: boolean
  goalType: string
  goalTarget: number
  goalStartTime: string | null
  goalEndTime: string | null
  goalTimezone: string | null
  dynamicStrategyEnabled: boolean
  campaignName: string | null
  campaignMessage: string | null
  campaignStart: string | null
  campaignEnd: string | null
  negotiationMode: string
  negotiationStyle: string | null
  abuseStrictness: string
  approvedSellingPoints: string[]
  disallowedClaims: string[]
  merchantFaq?: { question: string; answer: string }[]
  recommendationsEnabled: boolean
  alternativeRecommendationsEnabled: boolean
  couponStackingEnabled: boolean
  dwellNudgeEnabled: boolean
  dwellSeconds: number
  dwellReminderSeconds: number
  shippingAwareEnabled: boolean
  shippingFlatCost: number | null
  freeShippingThreshold: number | null
  paymentAwareEnabled: boolean
  prepaidIncentivePercent: number | null
  bundleNegotiationEnabled: boolean
  bundleDiscountPercent: number | null
  emergencyPaused: boolean
  aiPaused: boolean
  dealFollowupEnabled: boolean
  dealFollowupDelaysMinutes: number[] | null
  dealFollowupMax: number
  trendIntelligenceEnabled: boolean
  trendRegion: string | null
  trendTopics: string[]
  trendExcludedTopics: string[]
  trendHumorEnabled: boolean
}

// All supported negotiation languages (mirrors SUPPORTED_LANGUAGES in the engine).
const LANGUAGE_OPTIONS: { value: string; label: string }[] = [
  { value: 'auto', label: 'Auto · mirror the customer' },
  { value: 'en', label: 'English' },
  { value: 'hinglish', label: 'Hinglish' },
  { value: 'hi', label: 'हिन्दी (Hindi)' },
  { value: 'ta', label: 'தமிழ் (Tamil)' },
  { value: 'te', label: 'తెలుగు (Telugu)' },
  { value: 'bn', label: 'বাংলা (Bengali)' },
  { value: 'mr', label: 'मराठी (Marathi)' },
  { value: 'gu', label: 'ગુજરાતી (Gujarati)' },
  { value: 'kn', label: 'ಕನ್ನಡ (Kannada)' },
  { value: 'ml', label: 'മലയാളം (Malayalam)' },
  { value: 'pa', label: 'ਪੰਜਾਬੀ (Punjabi)' },
  { value: 'or', label: 'ଓଡ଼ିଆ (Odia)' },
]

// Shared control styling so every field in the config form looks and behaves the
// same (focus ring, disabled state, sizing).
const CONTROL_CLS =
  'w-full rounded-lg border border-blue-800/40 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder-blue-300/30 transition focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-50'

// Drop config fields the UI no longer manages (they were dead/contradictory
// options) so a stale value can never be silently re-saved from the browser.
function normalizeConfigForm(config: Partial<BargainConfig> & Record<string, unknown>): Partial<BargainConfig> {
  const rest = { ...config }
  if (!rest.experiencePublished && typeof rest.aiPersona === 'string') {
    rest.shopkeeperPersonality =
      rest.aiPersona === 'strict_negotiator'
        ? 'strict_shopkeeper'
        : rest.aiPersona === 'playful_friend'
          ? 'playful_shopkeeper'
          : 'friendly_shopkeeper'
  }
  delete rest.aiModel
  delete rest.complementRecommendationsEnabled
  delete rest.aiPersona
  const trend = sanitizeTrendConfig(rest)
  rest.trendIntelligenceEnabled = trend.enabled
  rest.trendRegion = trend.region
  rest.trendTopics = trend.topics
  rest.trendExcludedTopics = trend.excludedTopics
  rest.trendHumorEnabled = trend.humorEnabled
  return rest
}

type GoalStatus = {
  enabled: boolean
  windowState: string
  goalType: string
  targetValue: number
  achievedValue: number
  orderCount: number
  businessDate: string
  timezone: string
  progressPercent: number
  elapsedPercent: number
  strategy: string
  mode: string
  startsAtISO: string | null
  closesAtISO: string | null
  campaignName: string | null
  campaignMessage: string | null
}

type BargainSession = {
  id: string
  shopifyProductId: string
  customerEmail: string | null
  originalPrice: number
  finalPrice: number | null
  discountCode: string | null
  attemptsUsed: number
  status: string
  startedAt: string
}

type Summary = {
  totalSessions: number
  accepted: number
  rejected: number
  expired: number
  abandoned: number
  active: number
  purchased: number
  purchasedRevenue: number
  conversionRate: number
  revShareAccrued: number
  avgOriginalPrice: number | null
  avgFinalPrice: number | null
  winRate: number
  revenueSaved: number
  productBreakdown: Array<{
    productId: string
    sessions: number
    accepted: number
    winRate: number
    revenueSaved: number
    avgOriginal: number
  }>
}

type Tab = 'config' | 'products' | 'analytics' | 'logs' | 'demo' | 'goals' | 'experience'

export default function BargainDashboardPage() {
  const router = useRouter()
  const { storeId, loading: resolvingStore, error: storeError } = useResolvedStoreId()
  const [tab, setTab] = useState<Tab>('config')

  const [config, setConfig] = useState<BargainConfig | null>(null)
  const [configForm, setConfigForm] = useState<Partial<BargainConfig>>({})
  const [savingConfig, setSavingConfig] = useState(false)
  const [configMessage, setConfigMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const savedConfigForm = config ? normalizeConfigForm(config) : null
  const configDirty = savedConfigForm != null && JSON.stringify(savedConfigForm) !== JSON.stringify(configForm)

  const [sessions, setSessions] = useState<BargainSession[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [loadingSessions, setLoadingSessions] = useState(false)
  const [sessionsError, setSessionsError] = useState<string | null>(null)

  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null)
  const [sessionMessages, setSessionMessages] = useState<
    Array<{ id: string; role: string; content: string; offeredPrice: number | null; createdAt: string }>
  >([])
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [messagesError, setMessagesError] = useState<string | null>(null)
  const abortRef = useRef<(() => void)[]>([])

  const [goalStatus, setGoalStatus] = useState<GoalStatus | null>(null)

  async function fetchGoalStatus() {
    if (!storeId) return
    try {
      const res = await shopifySessionFetch(`/api/bargain/goals/status?storeId=${storeId}`)
      if (!res.ok) return
      const data = await res.json()
      setGoalStatus(data.status ?? null)
    } catch {
      // Non-fatal — the goals tab shows an empty state.
    }
  }

  useEffect(() => {
    if (!storeId || tab !== 'goals') return
    void fetchGoalStatus()
    const id = setInterval(fetchGoalStatus, 30_000)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId, tab])

  useEffect(() => {
    if (!storeError) return
    if (storeError.includes('Sign in')) router.push('/login')
    if (storeError.includes('store')) router.push('/dashboard/integrations')
  }, [storeError, router])

  useEffect(() => {
    if (!storeId) return
void fetchConfig()
      void fetchSessions()
    return () => {
      abortRef.current.forEach(abort => abort())
      abortRef.current = []
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId])

  async function fetchConfig() {
    const controller = new AbortController()
    abortRef.current.push(() => controller.abort())
    try {
      setConfigMessage(null)
      const res = await shopifySessionFetch(`/api/bargain/config?storeId=${storeId}`, { signal: controller.signal })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        if (res.status === 401) {
          router.push('/login')
          return
        }
        throw new Error(body?.message ?? `Failed to load config (HTTP ${res.status})`)
      }
      const data = await res.json()
      setConfig(data.config)
      setConfigForm(normalizeConfigForm(data.config))
    } catch (err: any) {
      if (err?.name === 'AbortError') return
      setConfigMessage({ type: 'error', text: err.message ?? 'Failed to load config' })
    }
  }

  async function saveConfig() {
    if (!storeId || !config) return
    setSavingConfig(true)
    setConfigMessage(null)
    try {
      // Drop half-filled FAQ rows so an in-progress row never blocks a save.
      const merchantFaq = (configForm.merchantFaq ?? [])
        .map(faq => ({ question: faq.question.trim(), answer: faq.answer.trim() }))
        .filter(faq => faq.question.length > 0 && faq.answer.length > 0)
      const res = await shopifySessionFetch('/api/bargain/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storeId, ...configForm, merchantFaq }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.message ?? 'Failed to save config')
      }
      const data = await res.json()
      setConfig(data.config)
      setConfigForm(normalizeConfigForm(data.config))
      setConfigMessage({ type: 'success', text: 'Config saved' })
    } catch (err: any) {
      setConfigMessage({ type: 'error', text: err.message ?? 'Failed to save config' })
    } finally {
      setSavingConfig(false)
    }
  }

  function discardConfigChanges() {
    if (!savedConfigForm) return
    setConfigForm(savedConfigForm)
    setConfigMessage(null)
  }

    async function fetchSessions() {
    if (!storeId) return
    setLoadingSessions(true)
    setSessionsError(null)
    const controller = new AbortController()
    abortRef.current.push(() => controller.abort())
    try {
      const res = await shopifySessionFetch(`/api/bargain/sessions?storeId=${storeId}&take=50`, { signal: controller.signal })
      if (!res.ok) throw new Error('Failed to load sessions')
      const data = await res.json()
      setSessions(data.sessions || [])
      setSummary(data.summary || null)
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      setSessionsError('Failed to load sessions')
    } finally {
      if (!controller.signal.aborted) setLoadingSessions(false)
    }
  }

  async function openSessionLog(id: string) {
    setSelectedSessionId(id)
    setLoadingMessages(true)
    setMessagesError(null)
    try {
      const res = await shopifySessionFetch(`/api/bargain/sessions/${id}`)
      if (!res.ok) throw new Error('Failed to load conversation')
      const data = await res.json()
      setSessionMessages(data.session?.messages || [])
    } catch {
      setMessagesError('Failed to load conversation')
      setSessionMessages([])
    } finally {
      setLoadingMessages(false)
    }
  }

  if (resolvingStore) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
        <span className="ml-3 text-blue-200">Loading bargain dashboard…</span>
      </div>
    )
  }
  if (storeError) {
    return <div className="text-amber-200">{storeError}</div>
  }
  if (!storeId) return null

  const tabs: { id: Tab; label: string; icon: any }[] = [
    { id: 'config', label: 'Config', icon: Settings },
    { id: 'demo', label: 'Live Demo', icon: PlayCircle },
    { id: 'products', label: 'Products', icon: ListChecks },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'goals', label: 'Daily Goal', icon: Target },
    { id: 'logs', label: 'Conversation Logs', icon: MessageSquare },
    { id: 'experience', label: 'Bargain Experience', icon: Palette },
  ]

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white flex items-center">
            <Sparkles className="w-6 h-6 mr-2 text-blue-400" />
            Bargain System
          </h1>
          <p className="text-blue-300/70 text-sm mt-1">
            AI-powered negotiation at checkout. Turn price-sensitive visitors into paying customers.
          </p>
        </div>
      </div>

      {/* Tab nav */}
      <div className="flex gap-2 border-b border-blue-800/30 overflow-x-auto">
        {tabs.map(t => {
          const active = tab === t.id
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex items-center px-4 py-2 text-sm font-medium border-b-2 transition whitespace-nowrap ${
                active
                  ? 'border-blue-400 text-blue-200'
                  : 'border-transparent text-blue-300/60 hover:text-blue-200'
              }`}
            >
              <t.icon className="w-4 h-4 mr-2" />
              {t.label}
            </button>
          )
        })}
      </div>

      {/* Config tab */}
      {tab === 'config' && (
        <div className="space-y-3">
          {!config ? (
            configMessage ? (
              <div className="space-y-4 rounded-2xl border border-blue-800/30 bg-slate-900/60 p-8 text-center">
                <p className="text-sm text-red-300">{configMessage.text}</p>
                <button
                  onClick={() => fetchConfig()}
                  className="inline-flex items-center rounded-lg border border-blue-800/40 bg-slate-800 px-4 py-2 text-sm font-medium text-blue-200 transition hover:bg-slate-700"
                >
                  <RotateCcw className="mr-2 h-4 w-4" /> Retry
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-center rounded-2xl border border-blue-800/30 bg-slate-900/60 py-16">
                <Loader2 className="mr-2 h-5 w-5 animate-spin text-blue-400" />
                <span className="text-sm text-blue-300/60">Loading config…</span>
              </div>
            )
          ) : (
            <>
              <div className="sticky top-16 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-800/30 bg-slate-950/80 px-4 py-2.5 backdrop-blur">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className={`inline-flex h-2.5 w-2.5 rounded-full ${config.enabled ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                  <span className="font-medium text-blue-100">Bargain is {config.enabled ? 'live' : 'paused'}</span>
                  <span className={`text-xs ${configDirty ? 'text-amber-300' : 'text-blue-300/60'}`}>
                    {configDirty ? 'Unsaved changes' : 'All changes saved'}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  {configMessage && (
                    <span className={configMessage.type === 'success' ? 'text-sm text-emerald-300' : 'text-sm text-red-300'}>
                      {configMessage.text}
                    </span>
                  )}
                  {configDirty && (
                    <button
                      onClick={discardConfigChanges}
                      disabled={savingConfig}
                      className="flex items-center rounded-lg border border-blue-800/40 px-3 py-2 text-sm text-blue-200 transition hover:bg-slate-800 disabled:opacity-50"
                    >
                      <RotateCcw className="mr-1.5 h-4 w-4" /> Discard
                    </button>
                  )}
                  <button
                    onClick={saveConfig}
                    disabled={savingConfig || !configDirty}
                    className="flex items-center rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-500 disabled:opacity-50"
                  >
                    {savingConfig ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                    Save changes
                  </button>
                </div>
              </div>

              <div className="grid gap-3 lg:grid-cols-2">
                {/* Master switch */}
                <ConfigCard
                  className="lg:col-span-2"
                  icon={Sparkles}
                  title="Bargain system"
                  description="Turn the AI salesperson on or off for this store. When live, it negotiates at checkout on products you mark as bargainable."
                >
                  <ToggleRow
                    title="Enable bargain for this store"
                    description="Customers see a Bargain option on bargainable products. Turning this off pauses every negotiation instantly."
                    checked={configForm.enabled ?? false}
                    onChange={v => setConfigForm({ ...configForm, enabled: v })}
                  />
                </ConfigCard>

                {/* Session limits */}
                <ConfigCard
                  icon={Timer}
                  title="Session limits"
                  description="How many rounds a shopper gets and how long an open offer stays valid."
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                      label="Max attempts per customer"
                      hint="Only real price offers count. Fewer rounds feels premium and protects margin."
                    >
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={configForm.maxAttempts ?? 3}
                        onChange={e => setConfigForm({ ...configForm, maxAttempts: Math.min(10, Math.max(1, parseInt(e.target.value) || 1)) })}
                        className={CONTROL_CLS}
                      />
                    </Field>
                    <Field
                      label="Session timeout (seconds)"
                      hint="Negotiations persist for 24 hours by default; an expired offer is never reused."
                    >
                      <input
                        type="number"
                        min={30}
                        max={604800}
                        value={configForm.sessionTimeout ?? 86400}
                        onChange={e => setConfigForm({ ...configForm, sessionTimeout: Math.min(604800, Math.max(30, parseInt(e.target.value) || 30)) })}
                        className={CONTROL_CLS}
                      />
                    </Field>
                  </div>
                </ConfigCard>

                {/* Voice & strategy */}
                <ConfigCard
                  icon={Sparkles}
                  title="AI voice & strategy"
                  description="How hard the AI pushes the price, how it handles pushback, and the language it speaks. Personality and avatar are set in Bargain Experience."
                >
                  <div className="rounded-xl border border-blue-800/40 bg-slate-950/40 px-3 py-2.5 text-xs leading-relaxed text-blue-300/70">
                    Shopkeeper personality, avatar and invitation design are managed once in the{' '}
                    <span className="font-medium text-blue-200">Bargain Experience</span> tab. The saved
                    personality is used by the demo and the live storefront.
                  </div>
                  <Field label="Negotiation mode" hint="How steeply the AI concedes. The hidden margin floor always holds.">
                    <select
                      value={configForm.negotiationMode ?? 'balanced'}
                      onChange={e => setConfigForm({ ...configForm, negotiationMode: e.target.value })}
                      className={CONTROL_CLS}
                    >
                      <option value="conservative">Conservative · protect margin, concede slowly</option>
                      <option value="balanced">Balanced · fair deals (recommended)</option>
                      <option value="flexible">Flexible · closing-focused, moves faster</option>
                    </select>
                  </Field>
                  <Field label="Service style" hint="Optional merchant mode for tone and pacing. Pricing limits and truthfulness rules always win.">
                    <select
                      value={configForm.negotiationStyle ?? ''}
                      onChange={e => setConfigForm({ ...configForm, negotiationStyle: e.target.value || null })}
                      className={CONTROL_CLS}
                    >
                      <option value="">Inherit from persona</option>
                      {NEGOTIATION_STYLE_VALUES.map(style => (
                        <option key={style} value={style}>{NEGOTIATION_STYLE_LABELS[style]}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Abuse tolerance" hint="How quickly the bot stops engaging with repeated disrespect. Security and floor protection never relax.">
                    <select
                      value={configForm.abuseStrictness ?? 'standard'}
                      onChange={e => setConfigForm({ ...configForm, abuseStrictness: e.target.value })}
                      className={CONTROL_CLS}
                    >
                      {ABUSE_STRICTNESS_VALUES.map(level => (
                        <option key={level} value={level}>{ABUSE_STRICTNESS_LABELS[level]}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Default language" hint="Auto mirrors the customer’s language. Pick one to always reply in that language.">
                    <select
                      value={configForm.language ?? 'auto'}
                      onChange={e => setConfigForm({ ...configForm, language: e.target.value })}
                      className={CONTROL_CLS}
                    >
                      {LANGUAGE_OPTIONS.map(o => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  </Field>
                </ConfigCard>

                {/* Margin protection */}
                <ConfigCard
                  icon={Percent}
                  title="Margin protection"
                  description="The hard floor the AI can never cross. Customers never see this number."
                >
                  <Field
                    label="Minimum profit % (global fallback)"
                    hint="The AI will never agree to a price below this % margin of the listed price. Per-product floors can override it."
                  >
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.5}
                      value={configForm.minProfitPercent ?? 20}
                      onChange={e => setConfigForm({ ...configForm, minProfitPercent: Math.min(100, Math.max(0, parseFloat(e.target.value) || 0)) })}
                      className={CONTROL_CLS}
                    />
                  </Field>
                  <button
                    onClick={() => setTab('products')}
                    className="inline-flex items-center gap-1.5 text-sm text-blue-300/80 transition hover:text-blue-200"
                  >
                    <Link2 className="h-4 w-4" /> Set a different floor per product
                  </button>
                </ConfigCard>

                {/* Brand knowledge */}
                <ConfigCard
                  className="lg:col-span-2"
                  icon={ListChecks}
                  title="Brand knowledge"
                  description="Teach the AI what your brand stands for — selling points it can confidently share and claims it must never repeat. These apply across all your products."
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                      label="Approved selling points"
                      hint="One per line. These brand-level claims reach the AI for every product."
                    >
                      <textarea
                        rows={5}
                        value={(configForm.approvedSellingPoints ?? []).join('\n')}
                        onChange={e => setConfigForm({ ...configForm, approvedSellingPoints: e.target.value.split('\n').map(s => s.trim()).filter(Boolean) })}
                        className={CONTROL_CLS}
                        placeholder={'100% cotton\nHandmade in India\n7-day replacement warranty'}
                      />
                    </Field>
                    <Field
                      label="Claims the AI must never repeat"
                      hint="One per line. These phrases are scrubbed from every product context entirely."
                    >
                      <textarea
                        rows={5}
                        value={(configForm.disallowedClaims ?? []).join('\n')}
                        onChange={e => setConfigForm({ ...configForm, disallowedClaims: e.target.value.split('\n').map(s => s.trim()).filter(Boolean) })}
                        className={CONTROL_CLS}
                        placeholder={'cures skin problems\nworld #1 brand\nbest-selling ever'}
                      />
                    </Field>
                  </div>

                  {/* Merchant-approved brand FAQ / answer bank */}
                  <div className="mt-4 rounded-xl border border-blue-800/30 bg-slate-950/40 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-medium text-blue-200">
                          <HelpCircle className="h-4 w-4 text-blue-400" aria-hidden="true" />
                          Brand answer bank (FAQ)
                        </div>
                        <p className="mt-1 text-sm text-blue-300/60">
                          Answers the AI may give word-for-word when a shopper asks about your brand. It answers only from these and never invents beyond them.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setConfigForm({
                            ...configForm,
                            merchantFaq: [...(configForm.merchantFaq ?? []), { question: '', answer: '' }],
                          })
                        }
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-blue-700/50 bg-blue-900/30 px-3 py-1.5 text-sm font-medium text-blue-200 transition hover:border-blue-500 hover:bg-blue-900/50 hover:text-white"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" /> Add Q&amp;A
                      </button>
                    </div>

                    {(configForm.merchantFaq ?? []).length === 0 ? (
                      <p className="mt-3 rounded-lg border border-dashed border-blue-800/40 px-3 py-4 text-center text-sm text-blue-300/50">
                        No brand FAQ yet. Add one so the shopkeeper can answer brand questions confidently.
                      </p>
                    ) : (
                      <div className="mt-3 space-y-3">
                        {(configForm.merchantFaq ?? []).map((faq, index) => (
                          <div
                            key={index}
                            className="grid gap-2 rounded-lg border border-blue-800/25 bg-slate-900/40 p-3 sm:grid-cols-[1fr_1.4fr_auto] sm:items-start"
                          >
                            <input
                              type="text"
                              value={faq.question}
                              maxLength={160}
                              aria-label={`Brand FAQ ${index + 1} question`}
                              onChange={e => {
                                const next = [...(configForm.merchantFaq ?? [])]
                                next[index] = { ...next[index], question: e.target.value }
                                setConfigForm({ ...configForm, merchantFaq: next })
                              }}
                              placeholder="Question (e.g. What is your return policy?)"
                              className={CONTROL_CLS}
                            />
                            <textarea
                              rows={2}
                              value={faq.answer}
                              maxLength={500}
                              aria-label={`Brand FAQ ${index + 1} answer`}
                              onChange={e => {
                                const next = [...(configForm.merchantFaq ?? [])]
                                next[index] = { ...next[index], answer: e.target.value }
                                setConfigForm({ ...configForm, merchantFaq: next })
                              }}
                              placeholder="Approved answer, exactly as the AI may say it"
                              className={CONTROL_CLS}
                            />
                            <button
                              type="button"
                              aria-label={`Remove Brand FAQ ${index + 1}`}
                              onClick={() =>
                                setConfigForm({
                                  ...configForm,
                                  merchantFaq: (configForm.merchantFaq ?? []).filter((_, i) => i !== index),
                                })
                              }
                              className="inline-flex h-10 items-center justify-center rounded-lg border border-blue-800/40 px-3 text-blue-300/70 transition hover:border-red-500/60 hover:bg-red-950/30 hover:text-red-300 sm:h-full"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </ConfigCard>

                {/* Cross-sell & discounts */}
                <ConfigCard
                  className="lg:col-span-2"
                  icon={Users}
                  title="Cross-sell & discounts"
                  description="What the AI may offer alongside the negotiation."
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <ToggleRow
                      title="Suggest similar products"
                      description="When a shopper’s budget can’t reach your floor, show matching items from your verified catalog, ranked by budget fit."
                      checked={configForm.recommendationsEnabled ?? true}
                      onChange={v => setConfigForm({ ...configForm, recommendationsEnabled: v, alternativeRecommendationsEnabled: v })}
                    />
                    <ToggleRow
                      title="Allow coupon stacking"
                      description="Off is recommended: the bargain discount can never be combined with another coupon or promo. Enforced at accept, even if the AI mentions one."
                      checked={configForm.couponStackingEnabled ?? false}
                      onChange={v => setConfigForm({ ...configForm, couponStackingEnabled: v })}
                    />
                  </div>
                </ConfigCard>

                {/* Product-page dwell nudge */}
                <ConfigCard
                  className="lg:col-span-2"
                  icon={MousePointerClick}
                  title="Product-page nudge"
                  description="Gently invite shoppers who linger on a product page to make an offer. Soft and dismissible — it never opens the drawer on its own."
                >
                  <ToggleRow
                    title="Nudge shoppers who linger on a product page"
                    description="After the dwell time, pulse the Bargain button and show a small “want a better price?” hint. The shopper must click to start a negotiation. Counts visible time only and stops as soon as they engage or dismiss."
                    checked={configForm.dwellNudgeEnabled ?? false}
                    onChange={v => setConfigForm({ ...configForm, dwellNudgeEnabled: v })}
                  />
                  {configForm.dwellNudgeEnabled && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field
                        label="Dwell time (seconds)"
                        hint="Visible seconds on the product page before the first gentle nudge."
                      >
                        <input
                          type="number"
                          min={5}
                          max={600}
                          value={configForm.dwellSeconds ?? 60}
                          onChange={e => setConfigForm({ ...configForm, dwellSeconds: Math.min(600, Math.max(5, parseInt(e.target.value) || 60)) })}
                          className={CONTROL_CLS}
                        />
                      </Field>
                      <Field
                        label="Reminder delay (seconds)"
                        hint="If the first nudge is ignored, how long until one gentle reminder. After that it stays quiet for the visit."
                      >
                        <input
                          type="number"
                          min={5}
                          max={600}
                          value={configForm.dwellReminderSeconds ?? 60}
                          onChange={e => setConfigForm({ ...configForm, dwellReminderSeconds: Math.min(600, Math.max(5, parseInt(e.target.value) || 60)) })}
                          className={CONTROL_CLS}
                        />
                      </Field>
                    </div>
                  )}
                </ConfigCard>

                {/* Shipping-aware negotiation */}
                <ConfigCard
                  className="lg:col-span-2"
                  icon={Truck}
                  title="Shipping & delivery"
                  description="Let the AI show the real total (item + shipping) and use your free-shipping threshold as a value-add instead of a deeper discount. It never reveals your margin floor."
                >
                  <ToggleRow
                    title="Negotiate with shipping awareness"
                    description="The agent tells shoppers the honest shipping charge and, when they’re close, that a little more unlocks free shipping. Totals are always item + shipping — no surprises at checkout."
                    checked={configForm.shippingAwareEnabled ?? false}
                    onChange={v => setConfigForm({ ...configForm, shippingAwareEnabled: v })}
                  />
                  {configForm.shippingAwareEnabled && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field
                        label="Flat shipping charge"
                        hint="What you charge for shipping below the free threshold. Enter 0 if you always ship free."
                      >
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={configForm.shippingFlatCost ?? 0}
                          onChange={e => setConfigForm({ ...configForm, shippingFlatCost: Math.max(0, parseFloat(e.target.value) || 0) })}
                          className={CONTROL_CLS}
                        />
                      </Field>
                      <Field
                        label="Free shipping over (optional)"
                        hint="Order subtotal at or above which shipping is free. Leave blank for no free-shipping offer."
                      >
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          placeholder="No free-shipping offer"
                          value={configForm.freeShippingThreshold ?? ''}
                          onChange={e => {
                            const raw = e.target.value.trim()
                            setConfigForm({ ...configForm, freeShippingThreshold: raw === '' ? null : Math.max(0, parseFloat(raw) || 0) })
                          }}
                          className={CONTROL_CLS}
                        />
                      </Field>
                    </div>
                  )}
                </ConfigCard>

                {/* Payment-method-aware negotiation */}
                <ConfigCard
                  className="lg:col-span-2"
                  icon={Wallet}
                  title="Payment method"
                  description="Detect whether the shopper intends to pay online or Cash on Delivery, then steer COD toward prepaid to cut return-to-origin risk. It never reveals your margin floor."
                >
                  <ToggleRow
                    title="Negotiate with payment awareness"
                    description="When a shopper signals COD, the AI warmly offers your COD→prepaid saving (set under RTO settings) to switch to prepaid. Prepaid buyers are acknowledged and closed faster."
                    checked={configForm.paymentAwareEnabled ?? false}
                    onChange={v => setConfigForm({ ...configForm, paymentAwareEnabled: v })}
                  />
                  {configForm.paymentAwareEnabled && (
                    <Field
                      label="Extra prepaid incentive (optional)"
                      hint="An extra % the AI may pass on for a prepaid close. 0 = none. Always clamped above your floor. The COD→prepaid saving itself is configured in your RTO settings."
                    >
                      <input
                        type="number"
                        min={0}
                        max={30}
                        step="0.5"
                        value={configForm.prepaidIncentivePercent ?? 0}
                        onChange={e => setConfigForm({ ...configForm, prepaidIncentivePercent: Math.min(30, Math.max(0, parseFloat(e.target.value) || 0)) })}
                        className={CONTROL_CLS}
                      />
                    </Field>
                  )}
                </ConfigCard>

                {/* Bundle / multi-item negotiation */}
                <ConfigCard
                  className="lg:col-span-2"
                  icon={Package}
                  title="Bundle & multi-item deals"
                  description="When a shopper asks for several products together, offer one deterministic bundle price instead of redirecting them. The server computes a single discount that keeps every item at or above its own floor — the AI never invents a combined number."
                >
                  <ToggleRow
                    title="Offer bundle prices"
                    description="Detects multi-product requests and resolves the distinct products (from the shopper's cart or by name). Each item stays at or above its own floor."
                    checked={configForm.bundleNegotiationEnabled ?? false}
                    onChange={v => setConfigForm({ ...configForm, bundleNegotiationEnabled: v })}
                  />
                  {configForm.bundleNegotiationEnabled && (
                    <Field
                      label="Desired bundle discount (%)"
                      hint="The % off the combined list total. Clamped down to the tightest per-item floor, so it can never breach a merchant floor."
                    >
                      <input
                        type="number"
                        min={0}
                        max={90}
                        step="1"
                        value={configForm.bundleDiscountPercent ?? 10}
                        onChange={e => setConfigForm({ ...configForm, bundleDiscountPercent: Math.min(90, Math.max(0, parseFloat(e.target.value) || 0)) })}
                        className={CONTROL_CLS}
                      />
                    </Field>
                  )}
                </ConfigCard>

                <ConfigCard
                  className="lg:col-span-2"
                  icon={TrendingUp}
                  title="Trend intelligence"
                  description="Optionally let the agent use cached public-interest context when it is genuinely relevant to what the shopper says. Data refreshes once daily from public page views; it is never treated as local demand, price evidence, or a reason for a discount."
                >
                  <ToggleRow
                    title="Enable trend intelligence"
                    description="Adds a bounded, source-tagged context block to the agent. No extra AI call is made and sensitive topics stay blocked."
                    checked={configForm.trendIntelligenceEnabled ?? false}
                    onChange={v => setConfigForm({ ...configForm, trendIntelligenceEnabled: v })}
                  />
                  {configForm.trendIntelligenceEnabled && (
                    <>
                      <Field
                        label="Region"
                        hint="Chooses the public-interest edition used for the daily cache."
                      >
                        <select
                          value={configForm.trendRegion ?? 'US'}
                          onChange={e => setConfigForm({ ...configForm, trendRegion: e.target.value })}
                          className={CONTROL_CLS}
                        >
                          {TREND_REGION_VALUES.map(region => (
                            <option key={region} value={region}>{region}</option>
                          ))}
                        </select>
                      </Field>
                      <Field
                        label="Allowed topics (up to 8)"
                        hint="Leave empty to infer relevant, non-sensitive topics from the product being bought."
                      >
                        <div className="flex flex-wrap gap-2">
                          {TREND_TOPIC_CATALOG.filter(topic => !topic.sensitive).map(topic => {
                            const selected = (configForm.trendTopics ?? []).includes(topic.id)
                            return (
                              <label
                                key={topic.id}
                                className={`rounded-full border px-3 py-1.5 text-xs transition ${
                                  selected
                                    ? 'border-blue-400 bg-blue-600/30 text-blue-100'
                                    : 'border-blue-800/40 bg-slate-950/60 text-blue-300/70'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  className="sr-only"
                                  checked={selected}
                                  onChange={e => {
                                    const current = configForm.trendTopics ?? []
                                    const next = e.target.checked
                                      ? [...current, topic.id].slice(0, 8)
                                      : current.filter(id => id !== topic.id)
                                    setConfigForm({ ...configForm, trendTopics: next })
                                  }}
                                />
                                {topic.label}
                              </label>
                            )
                          })}
                        </div>
                      </Field>
                      <Field
                        label="Excluded topics"
                        hint="These are removed even when the product or allowed-topic list would match them."
                      >
                        <div className="flex flex-wrap gap-2">
                          {TREND_TOPIC_IDS.map(id => {
                            const topic = TREND_TOPIC_CATALOG.find(entry => entry.id === id)
                            const excluded = (configForm.trendExcludedTopics ?? []).includes(id)
                            return (
                              <label
                                key={id}
                                className={`rounded-full border px-3 py-1.5 text-xs transition ${
                                  excluded
                                    ? 'border-amber-400 bg-amber-600/20 text-amber-100'
                                    : 'border-blue-800/40 bg-slate-950/60 text-blue-300/70'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  className="sr-only"
                                  checked={excluded}
                                  onChange={e => {
                                    const current = configForm.trendExcludedTopics ?? []
                                    const next = e.target.checked
                                      ? [...current, id].slice(0, 26)
                                      : current.filter(entry => entry !== id)
                                    setConfigForm({ ...configForm, trendExcludedTopics: next })
                                  }}
                                />
                                {topic?.label ?? id}
                              </label>
                            )
                          })}
                        </div>
                      </Field>
                      <ToggleRow
                        title="Allow tasteful references"
                        description="Permits one light, kind reference only when the shopper already cares about the topic. Off keeps every reply strictly factual."
                        checked={configForm.trendHumorEnabled ?? false}
                        onChange={v => setConfigForm({ ...configForm, trendHumorEnabled: v })}
                      />
                    </>
                  )}
                </ConfigCard>

                {/* Emergency controls */}
                <ConfigCard
                  className="lg:col-span-2"
                  icon={AlertTriangle}
                  title="Emergency controls"
                  description="Pause bargaining or the AI agent instantly, server-side. Save a snapshot of the current config before risky changes so you can restore it in one click."
                >
                  <ToggleRow
                    title="Pause all bargaining"
                    description="Immediately stops every active negotiation with a 'temporarily paused' message. Use during incidents or maintenance."
                    checked={configForm.emergencyPaused ?? false}
                    onChange={v => setConfigForm({ ...configForm, emergencyPaused: v })}
                  />
                  <ToggleRow
                    title="Pause AI agent (rule-based only)"
                    description="Forces the deterministic rule-based engine; the AI model is not called. Use if the provider is misbehaving."
                    checked={configForm.aiPaused ?? false}
                    onChange={v => setConfigForm({ ...configForm, aiPaused: v })}
                  />
                </ConfigCard>

                {/* Accepted-deal follow-up */}
                <ConfigCard
                  className="lg:col-span-2"
                  icon={Bell}
                  title="Accepted-deal follow-up"
                  description="When a shopper accepts a bargain but never pays, gently remind them while their locked price is still valid. Consent is always required; a completed purchase stops all reminders."
                >
                  <ToggleRow
                    title="Remind shoppers who accepted but didn't pay"
                    description="Sends a short, honest reminder at each delay below. Stops automatically on purchase, expiry, or opt-out."
                    checked={configForm.dealFollowupEnabled ?? false}
                    onChange={v => setConfigForm({ ...configForm, dealFollowupEnabled: v })}
                  />
                  {configForm.dealFollowupEnabled && (
                    <Field
                      label="Reminder delays (minutes, comma-separated)"
                      hint="Up to 5 delays after acceptance. Default: 15, 180, 1200 (15 min, 3 h, 20 h)."
                    >
                      <input
                        type="text"
                        value={(configForm.dealFollowupDelaysMinutes ?? [15, 180, 1200]).join(', ')}
                        onChange={e => setConfigForm({
                          ...configForm,
                          dealFollowupDelaysMinutes: e.target.value
                            .split(',')
                            .map(s => parseInt(s.trim(), 10))
                            .filter(n => Number.isFinite(n) && n > 0)
                            .slice(0, 5),
                        })}
                        className={CONTROL_CLS}
                      />
                    </Field>
                  )}
                </ConfigCard>

                {/* Daily goal & campaign */}
                <ConfigCard
                  className="lg:col-span-2"
                  icon={Target}
                  title="Daily goal & campaign"
                  description="Set a real daily target. CartGain paces the negotiation toward it — always inside your margin floor. Customers never see this."
                >
                  <ToggleRow
                    title="Enable daily goal"
                    description="When on, negotiation intensity follows your progress automatically."
                    checked={configForm.goalEnabled ?? false}
                    onChange={v => {
                      const timeZone = configForm.goalTimezone ?? 'Asia/Kolkata'
                      const defaults = v && !configForm.goalStartTime && !configForm.goalEndTime
                        ? defaultGoalWindow(timeZone)
                        : null
                      setConfigForm({
                        ...configForm,
                        goalEnabled: v,
                        ...(v
                          ? {
                              goalTimezone: timeZone,
                              goalTarget: configForm.goalTarget ?? 10,
                              ...(defaults
                                ? {
                                    goalStartTime: parseZonedDateTimeInput(defaults.start, timeZone),
                                    goalEndTime: parseZonedDateTimeInput(defaults.end, timeZone),
                                  }
                                : {}),
                            }
                          : {}),
                      })
                    }}
                  />

                  {configForm.goalEnabled && (
                    <div className="space-y-3 rounded-xl border border-blue-800/30 bg-slate-950/30 p-4">
                      <div className="grid gap-4 sm:grid-cols-3">
                        <Field label="Goal measures">
                          <select
                            value={configForm.goalType ?? 'orders'}
                            onChange={e => setConfigForm({ ...configForm, goalType: e.target.value })}
                            className={CONTROL_CLS}
                          >
                            <option value="orders">Orders placed</option>
                            <option value="revenue">Revenue (₹)</option>
                          </select>
                        </Field>
                        <Field
                          className="sm:col-span-2"
                          label="Daily target"
                          hint={configForm.goalType === 'revenue'
                            ? 'Revenue (order net) to recognise by the end of the window.'
                            : 'Confirmed orders to recognise by the end of the window.'}
                        >
                          <input
                            type="number"
                            min={1}
                            step={configForm.goalType === 'revenue' ? 100 : 1}
                            value={configForm.goalTarget ?? 10}
                            onChange={e => setConfigForm({ ...configForm, goalTarget: Math.max(1, parseFloat(e.target.value) || 1) })}
                            className={CONTROL_CLS}
                          />
                        </Field>
                      </div>

                      <div className="grid gap-4 sm:grid-cols-3">
                        <Field label="Window starts" hint="Shown in the store timezone.">
                          <input
                            type="datetime-local"
                            value={formatZonedDateTimeInput(configForm.goalStartTime ?? null, configForm.goalTimezone ?? 'Asia/Kolkata')}
                            onChange={e => setConfigForm({
                              ...configForm,
                              goalStartTime: parseZonedDateTimeInput(e.target.value, configForm.goalTimezone ?? 'Asia/Kolkata'),
                            })}
                            className={CONTROL_CLS}
                          />
                        </Field>
                        <Field label="Window ends" hint="Orders placed in this window count toward the goal.">
                          <input
                            type="datetime-local"
                            value={formatZonedDateTimeInput(configForm.goalEndTime ?? null, configForm.goalTimezone ?? 'Asia/Kolkata')}
                            onChange={e => setConfigForm({
                              ...configForm,
                              goalEndTime: parseZonedDateTimeInput(e.target.value, configForm.goalTimezone ?? 'Asia/Kolkata'),
                            })}
                            className={CONTROL_CLS}
                          />
                        </Field>
                        <Field label="Store timezone" hint="Used to bucket the day and display the window.">
                          <select
                            value={configForm.goalTimezone ?? 'Asia/Kolkata'}
                            onChange={e => setConfigForm({ ...configForm, goalTimezone: e.target.value })}
                            className={CONTROL_CLS}
                          >
                            <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                            <option value="Asia/Karachi">Asia/Karachi (PKT)</option>
                            <option value="Asia/Dubai">Asia/Dubai (GST)</option>
                            <option value="Asia/Singapore">Asia/Singapore (SGT)</option>
                            <option value="Asia/Dhaka">Asia/Dhaka (BST)</option>
                            <option value="Africa/Nairobi">Africa/Nairobi (EAT)</option>
                            <option value="Europe/London">Europe/London (GMT/BST)</option>
                            <option value="America/New_York">America/New_York (EST/EDT)</option>
                            <option value="America/Los_Angeles">America/Los_Angeles (PST/PDT)</option>
                            <option value="UTC">UTC</option>
                          </select>
                        </Field>
                      </div>

                      <ToggleRow
                        title="Auto dynamic strategy"
                        description="Let CartGain switch between Conservative / Normal / Aggressive / Closing based on your progress."
                        checked={configForm.dynamicStrategyEnabled ?? false}
                        onChange={v => setConfigForm({ ...configForm, dynamicStrategyEnabled: v })}
                      />

                      <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Campaign name (optional)">
                          <input
                            type="text"
                            maxLength={60}
                            value={configForm.campaignName ?? ''}
                            onChange={e => setConfigForm({ ...configForm, campaignName: e.target.value || null })}
                            className={CONTROL_CLS}
                            placeholder="e.g. Diwali sale"
                          />
                        </Field>
                        <Field label="Campaign message (optional)" hint="Only truthful context you want the AI to reference.">
                          <input
                            type="text"
                            maxLength={250}
                            value={configForm.campaignMessage ?? ''}
                            onChange={e => setConfigForm({ ...configForm, campaignMessage: e.target.value || null })}
                            className={CONTROL_CLS}
                            placeholder="e.g. Festive week — free shipping"
                          />
                        </Field>
                        <Field label="Campaign starts" hint="Leave empty to run for the whole goal window.">
                          <input
                            type="datetime-local"
                            value={formatZonedDateTimeInput(configForm.campaignStart ?? null, configForm.goalTimezone ?? 'Asia/Kolkata')}
                            onChange={e => setConfigForm({
                              ...configForm,
                              campaignStart: parseZonedDateTimeInput(e.target.value, configForm.goalTimezone ?? 'Asia/Kolkata'),
                            })}
                            className={CONTROL_CLS}
                          />
                        </Field>
                        <Field label="Campaign ends" hint="The AI only references the campaign while it is live.">
                          <input
                            type="datetime-local"
                            value={formatZonedDateTimeInput(configForm.campaignEnd ?? null, configForm.goalTimezone ?? 'Asia/Kolkata')}
                            onChange={e => setConfigForm({
                              ...configForm,
                              campaignEnd: parseZonedDateTimeInput(e.target.value, configForm.goalTimezone ?? 'Asia/Kolkata'),
                            })}
                            className={CONTROL_CLS}
                          />
                        </Field>
                      </div>

                      <button
                        onClick={() => setTab('goals')}
                        className="inline-flex items-center gap-1.5 text-sm text-blue-300/80 transition hover:text-blue-200"
                      >
                        <Gauge className="h-4 w-4" /> View live goal progress
                      </button>
                    </div>
                  )}
                </ConfigCard>
              </div>

            </>
          )}
        </div>
      )}

      {/* Demo tab */}
      {tab === 'demo' && (
        <DemoPanel
          defaultPersona={isShopkeeperPersonality(config?.shopkeeperPersonality) ? config.shopkeeperPersonality : 'friendly_shopkeeper'}
          defaultLanguage={config?.language ?? 'auto'}
          maxAttempts={config?.maxAttempts ?? 3}
          minProfitPercent={config?.minProfitPercent ?? 20}
        />
      )}

      {/* Products tab */}
      {tab === 'products' && storeId && (
        <ProductCatalogPanel
          storeId={storeId}
          globalMinProfitPercent={configForm.minProfitPercent ?? 20}
        />
      )}

      {/* Analytics tab */}
      {tab === 'analytics' && (
        <div className="space-y-5">
          {sessionsError ? (
            <div className="text-red-300 text-sm">{sessionsError}</div>
          ) : summary ? (
            <div className="space-y-5">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <MetricCard icon={Users} label="Total Sessions" value={summary.totalSessions} color="text-blue-300" />
              <MetricCard icon={TrendingUp} label="Win Rate" value={`${summary.winRate}%`} color="text-emerald-300" />
              <MetricCard icon={Percent} label="Accepted" value={summary.accepted} color="text-emerald-300" />
              <MetricCard icon={ShoppingBag} label="Bargain Sales" value={summary.purchased} color="text-emerald-300" />
              <MetricCard icon={TrendingUp} label="Conversion" value={`${summary.conversionRate}%`} color="text-emerald-300" />
              <MetricCard icon={IndianRupee} label="Revenue Saved" value={`₹${summary.revenueSaved.toLocaleString('en-IN')}`} color="text-emerald-300" />
              <MetricCard icon={Receipt} label="Rev Share Accrued" value={`₹${summary.revShareAccrued.toLocaleString('en-IN')}`} color="text-amber-300" />
              <MetricCard icon={BarChart3} label="Abandoned" value={summary.abandoned} color="text-amber-300" />
              </div>

            {summary.productBreakdown.length > 0 && (
              <div className="bg-slate-900/60 border border-blue-800/30 rounded-xl overflow-hidden">
                <div className="px-5 py-3 border-b border-blue-800/30 text-blue-100 font-semibold">
                  Revenue by Product
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-950/60 text-blue-300/80">
                      <tr>
                        <th className="text-left px-4 py-2">Product ID</th>
                        <th className="text-right px-4 py-2">Sessions</th>
                        <th className="text-right px-4 py-2">Win Rate</th>
                        <th className="text-right px-4 py-2">Avg Original</th>
                        <th className="text-right px-4 py-2">Revenue Saved</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.productBreakdown.map(p => (
                        <tr key={p.productId} className="border-t border-blue-800/20 text-blue-100">
                          <td className="px-4 py-2 font-mono text-xs">{p.productId}</td>
                          <td className="px-4 py-2 text-right">{p.sessions}</td>
                          <td className="px-4 py-2 text-right">{p.winRate}%</td>
                          <td className="px-4 py-2 text-right">₹{p.avgOriginal.toFixed(2)}</td>
                          <td className="px-4 py-2 text-right text-emerald-300">₹{p.revenueSaved.toLocaleString('en-IN')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            </div>
          ) : (
            <div className="text-blue-300/60 text-sm">No analytics yet.</div>
          )}

          <StorefrontPerformance />

          <div className="bg-slate-900/60 border border-blue-800/30 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-blue-800/30 text-blue-100 font-semibold">Recent Sessions</div>
            {loadingSessions ? (
              <div className="p-5"><Loader2 className="w-4 h-4 animate-spin mr-2 inline text-blue-300" /> Loading…</div>
            ) : sessionsError ? (
              <div className="p-5 text-red-300 text-sm">{sessionsError}</div>
            ) : sessions.length === 0 ? (
              <div className="p-5 text-blue-300/60 text-sm">No bargain sessions yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-950/60 text-blue-300/80">
                    <tr>
                      <th className="text-left px-4 py-2">Product ID</th>
                      <th className="text-left px-4 py-2">Customer</th>
                      <th className="text-left px-4 py-2">Original</th>
                      <th className="text-left px-4 py-2">Final</th>
                      <th className="text-left px-4 py-2">Attempts</th>
                      <th className="text-left px-4 py-2">Status</th>
                      <th className="text-left px-4 py-2">Started</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessions.map(s => (
                      <tr key={s.id} className="border-t border-blue-800/20 text-blue-100">
                        <td className="px-4 py-2 font-mono text-xs">{s.shopifyProductId}</td>
                        <td className="px-4 py-2 text-xs text-blue-300/70">{s.customerEmail ?? '—'}</td>
                        <td className="px-4 py-2">₹{s.originalPrice.toFixed(2)}</td>
                        <td className="px-4 py-2">{s.finalPrice != null ? `₹${s.finalPrice.toFixed(2)}` : '—'}</td>
                        <td className="px-4 py-2">{s.attemptsUsed}</td>
                        <td className="px-4 py-2">
                          <StatusPill status={s.status} />
                        </td>
                        <td className="px-4 py-2 text-xs text-blue-300/70">{new Date(s.startedAt).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Conversation logs tab */}
      {tab === 'logs' && (
        <div className="grid lg:grid-cols-3 gap-5">
          <div className="bg-slate-900/60 border border-blue-800/30 rounded-xl overflow-hidden lg:col-span-1">
            <div className="px-5 py-3 border-b border-blue-800/30 text-blue-100 font-semibold">Sessions</div>
            {loadingSessions ? (
              <div className="p-5"><Loader2 className="w-4 h-4 animate-spin mr-2 inline text-blue-300" /> Loading…</div>
            ) : sessionsError ? (
              <div className="p-5 text-red-300 text-sm">{sessionsError}</div>
            ) : sessions.length === 0 ? (
              <div className="p-5 text-blue-300/60 text-sm">No sessions to inspect.</div>
            ) : (
              <div className="max-h-[70vh] overflow-y-auto">
                {sessions.map(s => (
                  <button
                    key={s.id}
                    onClick={() => openSessionLog(s.id)}
                    className={`w-full text-left px-4 py-3 border-b border-blue-800/10 hover:bg-slate-800/40 transition ${
                      selectedSessionId === s.id ? 'bg-blue-900/30' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs text-blue-200">{s.shopifyProductId}</span>
                      <StatusPill status={s.status} />
                    </div>
                    <div className="text-xs text-blue-300/60 mt-1">
                      {new Date(s.startedAt).toLocaleString()}
                      {s.finalPrice != null && ` · ₹${s.finalPrice.toFixed(2)}`}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-2 bg-slate-900/60 border border-blue-800/30 rounded-xl p-5 min-h-[300px]">
            {!selectedSessionId ? (
              <div className="text-blue-300/60 text-sm">Select a session to view the conversation.</div>
            ) : loadingMessages ? (
              <div><Loader2 className="w-4 h-4 animate-spin mr-2 inline text-blue-300" /> Loading conversation…</div>
            ) : messagesError ? (
              <div className="text-red-300 text-sm">{messagesError}</div>
            ) : sessionMessages.length === 0 ? (
              <div className="text-blue-300/60 text-sm">No messages.</div>
            ) : (
              <div className="space-y-4">
                {sessionMessages.map(m => (
                  <div
                    key={m.id}
                    className={`flex ${m.role === 'customer' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[80%] rounded-lg px-4 py-2 text-sm ${
                        m.role === 'customer'
                          ? 'bg-blue-600 text-white'
                          : m.role === 'system'
                          ? 'bg-slate-700 text-slate-200 italic'
                          : 'bg-slate-800 text-blue-100'
                      }`}
                    >
                      {m.content}
                      {m.offeredPrice != null && (
                        <div className="text-xs opacity-70 mt-1">Offered: ₹{m.offeredPrice.toFixed(2)}</div>
                      )}
                      <div className="text-[10px] opacity-50 mt-1">
                        {m.role} · {new Date(m.createdAt).toLocaleTimeString()}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bargain Experience tab */}
      {storeId && (
        <div className={tab === 'experience' ? '' : 'hidden'}>
          <BargainExperienceStudio />
        </div>
      )}

      {/* Daily Goal tab */}
      {tab === 'goals' && (
        <div className="space-y-5">
          {!goalStatus ? (
            <div className="bg-slate-900/60 border border-blue-800/30 rounded-xl p-6 text-blue-300/60 text-sm">
              No goal data yet. Open the Config tab, enable a daily goal and pick a window.
            </div>
          ) : !goalStatus.enabled ? (
            <div className="bg-slate-900/60 border border-blue-800/30 rounded-xl p-6 text-blue-300/60 text-sm">
              The daily goal is currently disabled. Enable it in the Config tab to see live progress here.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-slate-900/60 border border-blue-800/30 rounded-xl p-4">
                  <div className="flex items-center mb-2">
                    <Target className="w-5 h-5 mr-2 text-blue-300" />
                    <span className="text-xs text-blue-300/70">Daily {goalStatus.goalType}</span>
                  </div>
                  <div className="text-2xl font-bold text-white">
                    {goalStatus.goalType === 'revenue'
                      ? `₹${goalStatus.achievedValue.toLocaleString('en-IN')}`
                      : goalStatus.orderCount}
                  </div>
                  <div className="text-xs text-blue-300/60 mt-1">
                    of {goalStatus.goalType === 'revenue'
                      ? `₹${goalStatus.targetValue.toLocaleString('en-IN')}`
                      : goalStatus.targetValue}{' '}
                    target
                  </div>
                </div>
                <div className="bg-slate-900/60 border border-blue-800/30 rounded-xl p-4">
                  <div className="flex items-center mb-2">
                    <TrendingUp className="w-5 h-5 mr-2 text-emerald-300" />
                    <span className="text-xs text-blue-300/70">Progress</span>
                  </div>
                  <div className="text-2xl font-bold text-white">{goalStatus.progressPercent.toFixed(0)}%</div>
                  <div className="text-xs text-blue-300/60 mt-1">of target reached</div>
                </div>
                <div className="bg-slate-900/60 border border-blue-800/30 rounded-xl p-4">
                  <div className="flex items-center mb-2">
                    <Gauge className="w-5 h-5 mr-2 text-blue-300" />
                    <span className="text-xs text-blue-300/70">Strategy</span>
                  </div>
                  <div className="text-xl font-bold text-white">{goalStatus.strategy}</div>
                  <div className="text-xs text-blue-300/60 mt-1">
                    {goalStatus.mode.charAt(0).toUpperCase() + goalStatus.mode.slice(1)} pace
                  </div>
                </div>
                <div className="bg-slate-900/60 border border-blue-800/30 rounded-xl p-4">
                  <div className="flex items-center mb-2">
                    <Timer className="w-5 h-5 mr-2 text-amber-300" />
                    <span className="text-xs text-blue-300/70">Window</span>
                  </div>
                  <div className="text-xl font-bold text-white">{goalStatus.elapsedPercent.toFixed(0)}%</div>
                  <div className="text-xs text-blue-300/60 mt-1">elapsed · <GoalStatusPill status={goalStatus.windowState} /></div>
                </div>
                <div className="bg-slate-900/60 border border-blue-800/30 rounded-xl p-4">
                  <div className="flex items-center mb-2">
                    <TrendingUp className="w-5 h-5 mr-2 text-amber-300" />
                    <span className="text-xs text-blue-300/70">Remaining</span>
                  </div>
                  <div className="text-xl font-bold text-white">
                    {goalStatus.goalType === 'revenue'
                      ? `₹${Math.max(0, goalStatus.targetValue - goalStatus.achievedValue).toLocaleString('en-IN')}`
                      : Math.max(0, goalStatus.targetValue - goalStatus.orderCount)}
                  </div>
                  <div className="text-xs text-blue-300/60 mt-1">still needed to reach target</div>
                </div>
                <div className="bg-slate-900/60 border border-blue-800/30 rounded-xl p-4">
                  <div className="flex items-center mb-2">
                    <Timer className="w-5 h-5 mr-2 text-emerald-300" />
                    <span className="text-xs text-blue-300/70">Time Remaining</span>
                  </div>
                  <div className="text-xl font-bold text-white">{formatTimeRemaining(goalStatus.closesAtISO)}</div>
                  <div className="text-xs text-blue-300/60 mt-1">until the window closes</div>
                </div>
              </div>

              <div className="bg-slate-900/60 border border-blue-800/30 rounded-xl p-5">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm text-blue-100 font-semibold">
                    {goalStatus.goalType === 'revenue' ? 'Revenue recognized' : 'Confirmed orders'} — {goalStatus.businessDate}
                  </span>
                </div>
                <div className="w-full h-3 bg-slate-950 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      goalStatus.progressPercent >= 100
                        ? 'bg-emerald-500'
                        : goalStatus.mode === 'behind'
                        ? 'bg-amber-500'
                        : 'bg-blue-500'
                    }`}
                    style={{ width: `${Math.min(100, goalStatus.progressPercent)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between mt-2 text-xs text-blue-300/60">
                  <span>
                    {goalStatus.startsAtISO ? new Date(goalStatus.startsAtISO).toLocaleString() : '—'}
                  </span>
                  <span>
                    {goalStatus.closesAtISO ? new Date(goalStatus.closesAtISO).toLocaleString() : '—'}
                  </span>
                </div>
                <p className="text-xs text-blue-300/60 mt-2">
                  Timezone: {goalStatus.timezone} · Only confirmed bargain orders (not refunded) count · Strategy and pacing
                  are merchant-only — customers never see them.
                </p>
              </div>

              {(goalStatus.campaignName || goalStatus.campaignMessage) && (
                <div className="bg-slate-900/60 border border-blue-800/30 rounded-xl p-4 text-sm text-blue-100">
                  <span className="text-blue-300/70 font-medium">Campaign:</span>{' '}
                  {goalStatus.campaignName ?? 'Untitled'}{' '}
                  {goalStatus.campaignMessage && <span className="text-blue-300/60">- {goalStatus.campaignMessage}</span>}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
// "4h 32m" style countdown to the window close (client clock), else '—'.
function formatTimeRemaining(iso: string | null): string {
  if (!iso) return '—'
  const end = new Date(iso).getTime()
  if (Number.isNaN(end)) return '—'
  const ms = Math.max(0, end - Date.now())
  const totalMinutes = Math.floor(ms / 60_000)
  const h = Math.floor(totalMinutes / 60)
  const m = totalMinutes % 60
  if (h <= 0 && m <= 0) return 'Closed'
  if (h <= 0) return `${m}m`
  return `${h}h ${m}m`
}

function GoalStatusPill({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    active: { label: 'Active now', cls: 'bg-emerald-900/40 text-emerald-300' },
    not_started: { label: 'Not started', cls: 'bg-slate-800 text-slate-300' },
    ended: { label: 'Window ended', cls: 'bg-slate-800 text-slate-300' },
    disabled: { label: 'Disabled', cls: 'bg-slate-800 text-slate-300' },
  }
  const m = map[status] ?? { label: status, cls: 'bg-slate-800 text-slate-300' }
  return <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${m.cls}`}>{m.label}</span>
}

function ConfigCard({
  icon: Icon,
  title,
  description,
  className = '',
  children,
}: {
  icon: any
  title: string
  description: string
  className?: string
  children: ReactNode
}) {
  return (
    <section className={`rounded-xl border border-blue-800/30 bg-slate-900/60 p-4 sm:p-5 ${className}`}>
      <div className="mb-4 flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-900/40">
          <Icon className="h-5 w-5 text-blue-300" />
        </span>
        <div>
          <h3 className="text-base font-semibold text-blue-50">{title}</h3>
          <p className="mt-0.5 text-sm text-blue-300/60">{description}</p>
        </div>
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  )
}

function ToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string
  description: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-blue-800/40 bg-slate-950/40 p-4">
      <span>
        <span className="block font-medium text-blue-100">{title}</span>
        <span className="mt-0.5 block text-sm text-blue-300/60">{description}</span>
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={e => onChange(e.target.checked)}
        className="mt-1 h-5 w-5 shrink-0 accent-blue-500"
      />
    </label>
  )
}

function Field({
  label,
  hint,
  className = '',
  children,
}: {
  label: string
  hint?: string
  className?: string
  children: ReactNode
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-sm font-medium text-blue-200">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-sm text-blue-300/60">{hint}</span>}
    </label>
  )
}

function StatusPill({ status }: { status: string }) {
  const colors: Record<string, string> = {
    active: 'bg-blue-900/40 text-blue-300',
    accepted: 'bg-emerald-900/40 text-emerald-300',
    rejected: 'bg-red-900/40 text-red-300',
    expired: 'bg-slate-800 text-slate-300',
    abandoned: 'bg-amber-900/40 text-amber-300',
  }
  return (
    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${colors[status] ?? 'bg-slate-800 text-slate-300'}`}>
      {status}
    </span>
  )
}

function MetricCard({
  icon: Icon,
  label,
  value,
  color,
}: {
  icon: any
  label: string
  value: string | number
  color: string
}) {
  return (
    <div className="bg-slate-900/60 border border-blue-800/30 rounded-xl p-4">
      <div className="flex items-center mb-2">
        <Icon className={`w-5 h-5 mr-2 ${color}`} />
        <span className="text-xs text-blue-300/70">{label}</span>
      </div>
      <div className="text-2xl font-bold text-white">{value}</div>
    </div>
  )
}
