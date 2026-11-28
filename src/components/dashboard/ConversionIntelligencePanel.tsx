'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, Filter, Info, Loader2, RefreshCw } from 'lucide-react'
import { shopifySessionFetch } from '@/lib/shopify-session-fetch'
import { useResolvedStoreId } from '@/hooks/useResolvedStoreId'

type Evidence = 'observed' | 'attributed' | 'insufficient' | 'mixed' | 'sufficient' | 'directional'

type Stage = {
  key: string
  label: string
  count: number | null
  conversionFromPrevious: number | null
  conversionFromStart: number | null
  evidence: string
  note?: string
}

type FilterMeta = { supported: boolean; applied: string | null; note?: string }

type Data = {
  windowDays: number
  filters: { storeId: string; days: number; productId: string | null; channel: string }
  filterSupport: { dateRange: FilterMeta; storeScope: FilterMeta; product: FilterMeta; channel: FilterMeta }
  bargainFunnel: { stages: Stage[]; evidence: string; note?: string }
  objectionsAndInterventions: {
    available: boolean
    evidence: string
    turns: number
    sessions: number
    objections: Array<{ key: string; label: string; count: number; share: number; outcomes: { accepted: number; purchased: number; acceptedRate: number; purchaseRate: number; evidence: string; note?: string } }>
    interventions: Array<{ key: string; label: string; count: number; share: number }>
    note?: string
  }
  recoveryFunnel: { stages: Stage[]; recoveredRevenue: number; evidence: string; note?: string }
  dataQuality: {
    observedVsAttributed: Array<{ metric: string; kind: string; detail: string }>
    confidence: { bargainFunnel: string; objections: string; recovery: string }
  }
  availableProducts: string[]
}

const CHANNELS = [
  { value: 'all', label: 'All channels' },
  { value: 'email', label: 'Email' },
  { value: 'whatsapp', label: 'WhatsApp' },
]

export function ConversionIntelligencePanel({ days }: { days: number }) {
  const { storeId } = useResolvedStoreId()
  const [data, setData] = useState<Data | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [productId, setProductId] = useState('')
  const [channel, setChannel] = useState('all')

  const load = useCallback(async () => {
    if (!storeId) return
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ storeId: storeId as string, days: String(days), channel })
      if (productId.trim()) params.set('productId', productId.trim())
      const res = await shopifySessionFetch(`/api/analytics/conversion-intelligence?${params.toString()}`)
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.message || `Failed to load conversion intelligence (HTTP ${res.status})`)
      setData(body)
    } catch (e: any) {
      setError(e?.message || 'Failed to load conversion intelligence')
    } finally {
      setLoading(false)
    }
  }, [storeId, days, channel, productId])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-6 backdrop-blur-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
        <div>
          <h3 className="text-lg font-semibold text-white">Conversion Intelligence</h3>
          <p className="text-sm text-blue-300/60">Observed and attributed metrics only. Insufficient or unavailable signals are labeled explicitly.</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => void load()} disabled={loading} className="p-2 rounded-lg border border-blue-700/40 text-blue-200 hover:text-white disabled:opacity-50" aria-label="Refresh conversion intelligence">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-3 mb-5">
        <label className="text-xs text-blue-300/70 flex items-center gap-2">
          <Filter className="w-3.5 h-3.5" /> Channel
          <select value={channel} onChange={(e) => setChannel(e.target.value)} className="bg-slate-900/60 border border-blue-700/40 rounded px-2 py-1 text-blue-100 text-xs">
            {CHANNELS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </label>
        <label className="text-xs text-blue-300/70 flex items-center gap-2">
          Product
          <select value={productId} onChange={(e) => setProductId(e.target.value)} className="bg-slate-900/60 border border-blue-700/40 rounded px-2 py-1 text-blue-100 text-xs max-w-[220px]">
            <option value="">All products</option>
            {(data?.availableProducts || []).map((id) => <option key={id} value={id}>{id}</option>)}
          </select>
        </label>
        <div className="text-xs text-blue-300/50 self-center">Date range: last {days} days (from dashboard filter)</div>
      </div>

      {loading && !data ? (
        <div className="text-blue-300/70 text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading conversion intelligence...</div>
      ) : error ? (
        <div className="text-red-300 text-sm flex items-center gap-2"><AlertCircle className="w-4 h-4" /> {error}</div>
      ) : !data ? (
        <div className="text-blue-300/50 text-sm">No conversion intelligence data.</div>
      ) : (
        <div className="space-y-6">
          <FilterSupport support={data.filterSupport} />

          <section>
            <SectionTitle title="Bargain stage conversion" evidence={data.bargainFunnel.evidence} note={data.bargainFunnel.note} />
            <StageTable stages={data.bargainFunnel.stages} />
          </section>

          <section>
            <SectionTitle title="Objections and interventions" evidence={data.objectionsAndInterventions.evidence} note={data.objectionsAndInterventions.note} />
            {!data.objectionsAndInterventions.available ? (
              <EmptyState text="Insufficient evidence: no intelligence turn events were recorded for the selected filters." />
            ) : (
              <div className="grid lg:grid-cols-2 gap-4">
                <div className="bg-slate-900/40 border border-blue-700/20 rounded-lg p-4">
                  <div className="text-sm text-white font-medium mb-3">Objection counts and outcomes</div>
                  <div className="space-y-2">
                    {data.objectionsAndInterventions.objections.length === 0 ? <div className="text-xs text-blue-300/50">No objections recorded.</div> : data.objectionsAndInterventions.objections.map((o) => (
                      <div key={o.key} className="text-xs border-b border-blue-800/20 pb-2 last:border-b-0">
                        <div className="flex justify-between text-blue-100"><span>{o.label}</span><span>{o.count} ({o.share}%)</span></div>
                        <div className="text-blue-300/60 mt-1">Observed outcomes: accepted {o.outcomes.accepted} ({o.outcomes.acceptedRate}%), purchased {o.outcomes.purchased} ({o.outcomes.purchaseRate}%)</div>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="bg-slate-900/40 border border-blue-700/20 rounded-lg p-4">
                  <div className="text-sm text-white font-medium mb-3">Intervention counts</div>
                  <div className="space-y-2">
                    {data.objectionsAndInterventions.interventions.length === 0 ? <div className="text-xs text-blue-300/50">No interventions recorded.</div> : data.objectionsAndInterventions.interventions.map((i) => (
                      <div key={i.key} className="flex justify-between text-xs text-blue-100 border-b border-blue-800/20 pb-2 last:border-b-0">
                        <span>{i.label}</span><span>{i.count} ({i.share}%)</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </section>

          <section>
            <SectionTitle title="Recovery channel funnel" evidence={data.recoveryFunnel.evidence} note={data.recoveryFunnel.note} />
            <StageTable stages={data.recoveryFunnel.stages} />
            <div className="text-xs text-blue-300/60 mt-2">Attributed recovered revenue: <span className="text-emerald-300 font-medium">&#8377;{data.recoveryFunnel.recoveredRevenue.toLocaleString('en-IN')}</span></div>
          </section>

          <section className="bg-slate-900/40 border border-blue-700/20 rounded-lg p-4">
            <div className="text-sm text-white font-medium mb-2">Observed vs attributed</div>
            <div className="space-y-1">
              {data.dataQuality.observedVsAttributed.map((row) => (
                <div key={row.metric} className="text-xs text-blue-200/80 flex gap-2">
                  <span className="uppercase text-[10px] px-1.5 py-0.5 rounded bg-slate-800 border border-blue-800/40 text-blue-300">{row.kind}</span>
                  <span><span className="text-blue-100">{row.metric.replace(/_/g, ' ')}</span>: {row.detail}</span>
                </div>
              ))}
            </div>
            <div className="text-xs text-blue-300/50 mt-3">Confidence: bargain {data.dataQuality.confidence.bargainFunnel}, objections {data.dataQuality.confidence.objections}, recovery {data.dataQuality.confidence.recovery}.</div>
          </section>
        </div>
      )}
    </div>
  )
}

function SectionTitle({ title, evidence, note }: { title: string; evidence: string; note?: string }) {
  return (
    <div className="mb-3">
      <div className="flex items-center gap-2">
        <h4 className="text-sm font-semibold text-white">{title}</h4>
        <EvidenceBadge evidence={evidence} />
      </div>
      {note ? <p className="text-xs text-blue-300/60 mt-1 flex gap-1.5"><Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />{note}</p> : null}
    </div>
  )
}

function EvidenceBadge({ evidence }: { evidence: string }) {
  const styles: Record<string, string> = {
    observed: 'bg-emerald-900/40 text-emerald-300 border-emerald-700/40',
    attributed: 'bg-amber-900/40 text-amber-300 border-amber-700/40',
    insufficient: 'bg-slate-800 text-slate-300 border-slate-600/40',
    mixed: 'bg-cyan-900/40 text-cyan-300 border-cyan-700/40',
  }
  return <span className={`text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded border ${styles[evidence] || styles.insufficient}`}>{evidence}</span>
}

function FilterSupport({ support }: { support: Data['filterSupport'] }) {
  const rows = [
    ['Date range', support.dateRange],
    ['Store scope', support.storeScope],
    ['Product', support.product],
    ['Channel', support.channel],
  ] as const
  return (
    <div className="bg-slate-900/30 border border-blue-800/20 rounded-lg p-3 text-xs text-blue-300/70">
      <div className="font-medium text-blue-200 mb-1">Filter support</div>
      {rows.map(([label, meta]) => (
        <div key={label}><span className="text-blue-100">{label}:</span> {meta.supported ? 'supported' : 'unsupported'}{meta.applied ? ` (applied: ${meta.applied})` : ''}{meta.note ? ` - ${meta.note}` : ''}</div>
      ))}
    </div>
  )
}

function StageTable({ stages }: { stages: Stage[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-blue-300/60 border-b border-blue-800/30">
            <th className="text-left py-2 pr-3">Stage</th>
            <th className="text-right py-2 px-3">Count</th>
            <th className="text-right py-2 px-3">From previous</th>
            <th className="text-right py-2 px-3">From start</th>
            <th className="text-left py-2 pl-3">Evidence</th>
          </tr>
        </thead>
        <tbody>
          {stages.map((s) => (
            <tr key={s.key} className="border-b border-blue-900/20 last:border-b-0">
              <td className="py-2 pr-3 text-blue-100">{s.label}{s.note ? <div className="text-[11px] text-blue-300/50">{s.note}</div> : null}</td>
              <td className="py-2 px-3 text-right text-white">{s.count == null ? 'Insufficient' : s.count.toLocaleString('en-IN')}</td>
              <td className="py-2 px-3 text-right text-blue-200">{s.conversionFromPrevious == null ? 'N/A' : `${s.conversionFromPrevious}%`}</td>
              <td className="py-2 px-3 text-right text-blue-200">{s.conversionFromStart == null ? 'N/A' : `${s.conversionFromStart}%`}</td>
              <td className="py-2 pl-3"><EvidenceBadge evidence={s.evidence} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function EmptyState({ text }: { text: string }) {
  return <div className="bg-slate-900/30 border border-blue-800/20 rounded-lg p-4 text-sm text-blue-300/60">{text}</div>
}




