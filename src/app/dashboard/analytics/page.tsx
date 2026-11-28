'use client'

import { useEffect, useMemo, useState } from 'react'
import { TrendingUp, DollarSign, ShoppingCart, MessageSquare, BarChart3, Lightbulb, Trophy, Clock } from 'lucide-react'
import { MetricCard } from '@/components/dashboard/MetricCard'
import { ConversionIntelligencePanel } from '@/components/dashboard/ConversionIntelligencePanel'
import { RevenueChart, ChannelPerformanceChart } from '@/components/dashboard/RevenueChart'
import { formatINRAmount, formatPeriodChange } from '@/lib/dashboard-format'
import { useResolvedStoreId } from '@/hooks/useResolvedStoreId'
import { shopifySessionFetch } from '@/lib/shopify-session-fetch'

type PeriodData = {
  overview: {
    cartsAbandoned: number
    cartsRecovered: number
    recoveryRate: number
    revenueRecovered: number
    netRevenue: number
    messagesSent: number
    messagesDelivered: number
    messagesClicked: number
    totalCosts: number
    roi: number
    avgOrderValue: number
  }
  chartData: Array<{
    date: string
    revenue: number
    recoveredCarts: number
    abandonedCarts: number
  }>
  channelStats: Array<{
    channel: string
    sent: number
    delivered: number
    clicked: number
    converted: number
    skipped?: number
    recoveredCarts?: number
    revenue: number
    deliveryRate: number
    clickRate: number
    conversionRate: number
  }>
  recoveryAttribution?: {
    byChannel: Array<{ channel: string; recoveredCarts: number; revenue: number; skipped: number }>
    skipReasons: Array<{ reasonCode: string; count: number }>
    totalSkipped: number
  }
  insights?: {
    bestChannel: { channel: string; revenue: number; conversionRate: number } | null
    avgConversionTime: number | null
    tips: string[]
  }
}

type BargainFunnel = {
  windowDays: number
  funnel: {
    started: number
    negotiated: number
    offered: number
    accepted: number
    issued: number
    purchased: number
    revenue: number
  }
  rates: {
    negotiationRate: number
    offerRate: number
    acceptRate: number
    codeRate: number
    purchaseRate: number
    endToEndRate: number
  }
  averageDiscountPercent: number
}

export default function AnalyticsPage() {
  const [dateRange, setDateRange] = useState('30d')
  const { storeId, loading: resolvingStore, error: storeError } = useResolvedStoreId()
  const [current, setCurrent] = useState<PeriodData | null>(null)
  const [previous, setPrevious] = useState<PeriodData | null>(null)
  const [bargain, setBargain] = useState<BargainFunnel | null>(null)
  const [loadingData, setLoadingData] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const days = dateRange === '7d' ? 7 : dateRange === '30d' ? 30 : 90

  useEffect(() => {
    let cancelled = false

    const loadData = async () => {
      if (!storeId) return

      try {
        setLoadingData(true)
        setLoadError(null)

        const res = await shopifySessionFetch(`/api/analytics/overview?storeId=${storeId}&days=${days}`)
        if (!res.ok) throw new Error('Failed to load analytics')

        const data = await res.json()

        if (!cancelled) {
          setCurrent(data.current)
          setPrevious(data.previous)
        }

        // Bargain funnel is a separate, independently failing endpoint.
        const bargainRes = await shopifySessionFetch(
          `/api/analytics/bargain?storeId=${storeId}&days=${days}`
        ).catch(() => null)
        if (bargainRes?.ok) {
          const funnel = await bargainRes.json().catch(() => null)
          if (!cancelled) setBargain(funnel)
        } else if (!cancelled) {
          setBargain(null)
        }
      } catch (error) {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : 'Failed to load analytics')
        }
      } finally {
        if (!cancelled) setLoadingData(false)
      }
    }

    loadData()
    return () => { cancelled = true }
  }, [storeId, days])

  const change = useMemo(() => {
    const rateOf = (data: PeriodData | null) =>
      data?.overview.messagesSent
        ? (data.overview.messagesDelivered / data.overview.messagesSent) * 100
        : undefined
    const clickRateOf = (data: PeriodData | null) =>
      data?.overview.messagesSent
        ? (data.overview.messagesClicked / data.overview.messagesSent) * 100
        : undefined

    return {
      revenue: formatPeriodChange(current?.overview.revenueRecovered, previous?.overview.revenueRecovered),
      rate: formatPeriodChange(current?.overview.recoveryRate, previous?.overview.recoveryRate),
      carts: formatPeriodChange(current?.overview.cartsRecovered, previous?.overview.cartsRecovered),
      delivered: formatPeriodChange(current?.overview.messagesDelivered, previous?.overview.messagesDelivered),
      deliveryRate: formatPeriodChange(rateOf(current), rateOf(previous)),
      clickRate: formatPeriodChange(clickRateOf(current), clickRateOf(previous)),
      abandoned: formatPeriodChange(current?.overview.cartsAbandoned, previous?.overview.cartsAbandoned),
      sent: formatPeriodChange(current?.overview.messagesSent, previous?.overview.messagesSent),
    }
  }, [current, previous])

  const isLoading = resolvingStore || loadingData
  const error = storeError || loadError

  const dateRangeLabel = dateRange === '7d' ? 'Last 7 days' : dateRange === '30d' ? 'Last 30 days' : 'Last 90 days'

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Analytics</h1>
          <p className="text-blue-300/80 mt-1">Deep dive into your recovery performance</p>
        </div>
        <div className="flex items-center space-x-2">
          <div className="flex bg-slate-700/50 border border-blue-700/50 rounded-lg p-1">
            {(['7d', '30d', '90d'] as const).map((range) => (
              <button
                key={range}
                onClick={() => setDateRange(range)}
                className={`px-3 py-1.5 text-sm font-medium rounded-md transition-all ${
                  dateRange === range
                    ? 'bg-cyan-600/40 text-cyan-300 border border-cyan-500/50'
                    : 'text-blue-300/70 hover:text-white'
                }`}
              >
                {range === '7d' ? '7D' : range === '30d' ? '30D' : '90D'}
              </button>
            ))}
          </div>
          <div className="px-4 py-2 bg-slate-700/50 border border-blue-700/50 text-blue-200 rounded-lg text-sm font-medium">
            Exports by request only
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-6">
        <MetricCard
          title="Carts Abandoned"
          value={(current?.overview.cartsAbandoned ?? 0).toLocaleString('en-IN')}
          change={change.abandoned.label}
          trend={change.abandoned.trend}
          icon={<ShoppingCart className="w-6 h-6" />}
          color="blue"
          loading={isLoading}
        />
        <MetricCard
          title="Revenue Recovered"
          value={formatINRAmount(current?.overview.revenueRecovered ?? 0)}
          change={change.revenue.label}
          trend={change.revenue.trend}
          icon={<DollarSign className="w-6 h-6" />}
          color="green"
          loading={isLoading}
        />
        <MetricCard
          title="Recovery Rate"
          value={`${current?.overview.recoveryRate ?? 0}%`}
          change={change.rate.label}
          trend={change.rate.trend}
          icon={<TrendingUp className="w-6 h-6" />}
          color="primary"
          loading={isLoading}
        />
        <MetricCard
          title="Carts Recovered"
          value={(current?.overview.cartsRecovered ?? 0).toLocaleString('en-IN')}
          change={change.carts.label}
          trend={change.carts.trend}
          icon={<ShoppingCart className="w-6 h-6" />}
          color="blue"
          loading={isLoading}
        />
        <MetricCard
          title="Message Clicks"
          value={(current?.overview.messagesClicked ?? 0).toLocaleString('en-IN')}
          change={change.clickRate.label}
          trend={change.clickRate.trend}
          icon={<MessageSquare className="w-6 h-6" />}
          color="accent"
          loading={isLoading}
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
        <MetricCard
          title="Messages Sent"
          value={(current?.overview.messagesSent ?? 0).toLocaleString('en-IN')}
          change={change.sent.label}
          trend={change.sent.trend}
          icon={<MessageSquare className="w-6 h-6" />}
          color="primary"
          loading={isLoading}
        />
        <MetricCard
          title="Messages Delivered"
          value={(current?.overview.messagesDelivered ?? 0).toLocaleString('en-IN')}
          change={change.delivered.label}
          trend={change.delivered.trend}
          icon={<MessageSquare className="w-6 h-6" />}
          color="blue"
          loading={isLoading}
        />
        <MetricCard
          title="Delivery Rate"
          value={`${current?.overview.messagesSent ? ((current.overview.messagesDelivered / current.overview.messagesSent) * 100).toFixed(1) : '0'}%`}
          change={change.deliveryRate.label}
          trend={change.deliveryRate.trend}
          icon={<TrendingUp className="w-6 h-6" />}
          color="green"
          loading={isLoading}
        />
        <MetricCard
          title="Click Rate"
          value={`${current?.overview.messagesSent ? ((current.overview.messagesClicked / current.overview.messagesSent) * 100).toFixed(1) : '0'}%`}
          change={change.clickRate.label}
          trend={change.clickRate.trend}
          icon={<TrendingUp className="w-6 h-6" />}
          color="accent"
          loading={isLoading}
        />
      </div>

      {isLoading && (
        <div className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-6 text-sm text-blue-300/80">Loading live analytics...</div>
      )}

      {error && (
        <div className="bg-slate-800/50 border border-red-700/30 rounded-xl p-6 text-sm text-red-300/80">{error}</div>
      )}

      <div className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-6 backdrop-blur-sm">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h3 className="text-lg font-semibold text-white">Revenue Trend</h3>
            <p className="text-sm text-blue-300/60">{dateRangeLabel} &bull; Daily revenue recovered</p>
          </div>
        </div>
        {current ? (
          <RevenueChart data={current.chartData} variant="composed" />
        ) : (
          <div className="h-[300px] flex items-center justify-center text-blue-300/40">No data available</div>
        )}
      </div>

      <div className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-6 backdrop-blur-sm">
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-lg font-semibold text-white">Channel Performance</h3>
        </div>
        {current && current.channelStats.some((c) => c.sent > 0) ? (
          <>
            <div className="mb-6">
              <ChannelPerformanceChart data={current.channelStats} />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-blue-700/30">
                    <th className="text-left py-3 px-4 text-sm font-semibold text-blue-300/80">Channel</th>
                    <th className="text-right py-3 px-4 text-sm font-semibold text-blue-300/80">Sent</th>
                    <th className="text-right py-3 px-4 text-sm font-semibold text-blue-300/80">Delivered</th>
                    <th className="text-right py-3 px-4 text-sm font-semibold text-blue-300/80">Clicked</th>
                    <th className="text-right py-3 px-4 text-sm font-semibold text-blue-300/80">Converted</th>
                    <th className="text-right py-3 px-4 text-sm font-semibold text-blue-300/80">Revenue</th>
                    <th className="text-right py-3 px-4 text-sm font-semibold text-blue-300/80">Delivery</th>
                    <th className="text-right py-3 px-4 text-sm font-semibold text-blue-300/80">Click</th>
                    <th className="text-right py-3 px-4 text-sm font-semibold text-blue-300/80">Conv.</th>
                  </tr>
                </thead>
                <tbody>
                  {current.channelStats.map((row, i) => {
                    return (
                      <tr key={i} className="border-b border-blue-700/20 hover:bg-slate-700/30 transition-colors">
                        <td className="py-3 px-4">
                          <ChannelBadge channel={row.channel} />
                        </td>
                        <td className="text-right py-3 px-4 text-blue-200">{row.sent.toLocaleString('en-IN')}</td>
                        <td className="text-right py-3 px-4 text-blue-200">{row.delivered.toLocaleString('en-IN')}</td>
                        <td className="text-right py-3 px-4 text-blue-200">{row.clicked.toLocaleString('en-IN')}</td>
                        <td className="text-right py-3 px-4 text-blue-200">{row.converted.toLocaleString('en-IN')}</td>
                        <td className="text-right py-3 px-4 font-medium text-emerald-300">{formatINRAmount(row.revenue)}</td>
                        <td className="text-right py-3 px-4">
                          <RateBadge value={row.deliveryRate} />
                        </td>
                        <td className="text-right py-3 px-4">
                          <RateBadge value={row.clickRate} />
                        </td>
                        <td className="text-right py-3 px-4">
                          <RateBadge value={row.conversionRate} />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : current ? (
          <div className="text-center py-12 text-blue-300/50">
            <BarChart3 className="w-12 h-12 mx-auto mb-3 opacity-40" />
            <p className="text-sm">No channel data yet. Start a campaign to see performance.</p>
          </div>
        ) : null}
      </div>

      <div className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-6 backdrop-blur-sm">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h3 className="text-lg font-semibold text-white">Bargain Funnel</h3>
            <p className="text-sm text-blue-300/60">
              {dateRangeLabel} &bull; Negotiation sessions on your storefront widget
            </p>
          </div>
          {bargain && (
            <div className="text-right">
              <div className="text-sm text-blue-300/60">Avg. discount</div>
              <div className="text-xl font-semibold text-cyan-300">{bargain.averageDiscountPercent}%</div>
            </div>
          )}
        </div>
        {bargain && bargain.funnel.started > 0 ? (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            {[
              { label: 'Started', value: bargain.funnel.started, rate: 100 },
              { label: 'Negotiated', value: bargain.funnel.negotiated, rate: bargain.rates.negotiationRate },
              { label: 'Offer made', value: bargain.funnel.offered, rate: bargain.rates.offerRate },
              { label: 'Accepted', value: bargain.funnel.accepted, rate: bargain.rates.acceptRate },
              { label: 'Code issued', value: bargain.funnel.issued, rate: bargain.rates.codeRate },
              { label: 'Purchased', value: bargain.funnel.purchased, rate: bargain.rates.purchaseRate },
            ].map((stage) => (
              <div key={stage.label} className="bg-slate-900/40 border border-blue-700/30 rounded-lg p-4">
                <div className="text-xs uppercase tracking-wide text-blue-300/60">{stage.label}</div>
                <div className="text-2xl font-bold text-white mt-1">{stage.value.toLocaleString('en-IN')}</div>
                <div className="text-xs text-cyan-300/80 mt-1">{stage.rate}% of started</div>
              </div>
            ))}
            <div className="col-span-2 md:col-span-3 lg:col-span-6 flex flex-wrap items-center justify-between gap-2 border-t border-blue-700/30 pt-4 mt-1">
              <span className="text-sm text-blue-300/70">
                Ended in a paid order: <span className="font-semibold text-emerald-300">{bargain.rates.endToEndRate}%</span>
              </span>
              <span className="text-sm text-blue-300/70">
                Bargain revenue: <span className="font-semibold text-emerald-300">{formatINRAmount(bargain.funnel.revenue)}</span>
              </span>
            </div>
          </div>
        ) : (
          <div className="text-center py-10 text-blue-300/50">
            <BarChart3 className="w-12 h-12 mx-auto mb-3 opacity-40" />
            <p className="text-sm">No bargain sessions in this period.</p>
          </div>
        )}
      </div>

      <ConversionIntelligencePanel days={days} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-6 backdrop-blur-sm">
          <h3 className="text-lg font-semibold text-cyan-300 mb-4">ROI Analysis</h3>
          {current ? (
            <div className="space-y-4">
              <div className="flex justify-between items-center py-3 border-b border-blue-700/30">
                <span className="text-blue-300/80">Revenue Recovered</span>
                <span className="font-semibold text-emerald-400">{formatINRAmount(current.overview.revenueRecovered, { sign: 'always' })}</span>
              </div>
              <div className="flex justify-between items-center py-3 border-b border-blue-700/30">
                <span className="text-blue-300/80">Total Costs</span>
                <span className="font-semibold text-red-400">{formatINRAmount(-Math.abs(current.overview.totalCosts), { decimals: 2, sign: 'always' })}</span>
              </div>
              <div className="flex justify-between items-center py-3 border-b border-blue-700/30">
                <span className="text-blue-300/80">Net Revenue</span>
                <span className={`font-semibold ${current.overview.netRevenue >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                  {formatINRAmount(current.overview.netRevenue, { sign: 'always' })}
                </span>
              </div>
              <div className="flex justify-between items-center py-3 border-b border-blue-700/30">
                <span className="text-blue-300/80">Messages Sent</span>
                <span className="font-medium text-white">{current.overview.messagesSent.toLocaleString('en-IN')}</span>
              </div>
              <div className="flex justify-between items-center py-4 bg-slate-700/40 border border-blue-700/30 -mx-4 px-4 rounded">
                <span className="font-semibold text-cyan-300">Net ROI</span>
                <span className={`font-bold text-xl ${current.overview.roi >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                  {current.overview.roi >= 0 ? '+' : ''}{current.overview.roi}%
                </span>
              </div>
            </div>
          ) : (
            <div className="h-48 flex items-center justify-center text-blue-300/40">No data available</div>
          )}
        </div>

        <div className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-6 backdrop-blur-sm">
          <h3 className="text-lg font-semibold text-cyan-300 mb-4">Recovery Funnel</h3>
          {current ? (
            <div className="space-y-4">
              <FunnelStep
                label="Carts Abandoned"
                value={current.overview.cartsAbandoned}
                percentage={100}
                caption="all abandoned carts"
                color="bg-blue-600"
              />
              <FunnelStep
                label="Cart Messages Sent"
                value={current.overview.messagesSent}
                percentage={current.overview.cartsAbandoned > 0 ? (current.overview.messagesSent / current.overview.cartsAbandoned) * 100 : 0}
                caption={current.overview.cartsAbandoned > 0
                  ? `${(current.overview.messagesSent / current.overview.cartsAbandoned).toFixed(2)} messages per abandoned cart`
                  : 'no abandoned carts in this period'}
                color="bg-blue-500"
              />
              <FunnelStep
                label="Messages Clicked"
                value={current.overview.messagesClicked}
                percentage={current.overview.messagesSent > 0 ? (current.overview.messagesClicked / current.overview.messagesSent) * 100 : 0}
                caption={current.overview.messagesSent > 0
                  ? `${((current.overview.messagesClicked / current.overview.messagesSent) * 100).toFixed(1)}% of messages sent`
                  : 'no messages sent in this period'}
                color="bg-cyan-500"
              />
              <FunnelStep
                label="Carts Recovered"
                value={current.overview.cartsRecovered}
                percentage={current.overview.recoveryRate}
                caption={`${current.overview.recoveryRate ?? 0}% of abandoned carts, counted from recovered carts`}
                color="bg-emerald-500"
              />
            </div>
          ) : (
            <div className="h-48 flex items-center justify-center text-blue-300/40">No data available</div>
          )}
        </div>
      </div>

      {current?.recoveryAttribution && current.recoveryAttribution.totalSkipped > 0 && (
        <div className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-6 backdrop-blur-sm">
          <h3 className="text-lg font-semibold text-cyan-300 mb-1">Why some reminders were skipped</h3>
          <p className="text-xs text-blue-300/50 mb-4">
            {current.recoveryAttribution.totalSkipped.toLocaleString('en-IN')} step(s) could not be
            delivered. Each cart is attributed to exactly one channel.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {current.recoveryAttribution.skipReasons.map((row) => (
              <div
                key={row.reasonCode}
                className="flex items-center justify-between gap-3 rounded-lg border border-blue-700/20 bg-slate-700/40 px-3 py-2"
              >
                <span className="text-sm text-blue-200">{skipReasonLabel(row.reasonCode)}</span>
                <span className="text-sm font-medium text-cyan-300">{row.count.toLocaleString('en-IN')}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {current?.insights && current.insights.tips.length > 0 && (
        <div className="bg-slate-800/50 border border-blue-700/30 rounded-xl p-6 backdrop-blur-sm">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-cyan-300 mb-4">
            <Lightbulb className="w-5 h-5" /> Insights &amp; Recommendations
          </h3>
          <div className="space-y-3">
            {current.insights.bestChannel && (
              <div className="flex items-start space-x-3 p-3 bg-slate-700/40 rounded-lg border border-blue-700/20">
                <Trophy className="w-5 h-5 mt-0.5 text-cyan-300" />
                <div>
                  <p className="text-sm text-white font-medium">Best Channel: {current.insights.bestChannel.channel}</p>
                  <p className="text-xs text-blue-300/60">
                    {formatINRAmount(current.insights.bestChannel.revenue)} recovered &bull; {current.insights.bestChannel.conversionRate}% conversion rate
                  </p>
                </div>
              </div>
            )}
            {current.insights.avgConversionTime !== null && (
              <div className="flex items-start space-x-3 p-3 bg-slate-700/40 rounded-lg border border-blue-700/20">
                <Clock className="w-5 h-5 mt-0.5 text-cyan-300" />
                <div>
                  <p className="text-sm text-white font-medium">Avg. Conversion Time: {current.insights.avgConversionTime} hours</p>
                  <p className="text-xs text-blue-300/60">Time from first message to completed order</p>
                </div>
              </div>
            )}
            {current.insights.tips.map((tip, i) => (
              <div key={i} className="flex items-start space-x-3 p-3 bg-slate-700/40 rounded-lg border border-blue-700/20">
                <Lightbulb className="w-5 h-5 mt-0.5 text-cyan-300" />
                <p className="text-sm text-blue-200">{tip}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

const SKIP_REASON_LABELS: Record<string, string> = {
  missing_phone: 'No WhatsApp number',
  no_email_basis: 'No email consent basis',
  no_recipient_record: 'No contact record',
  email_suppressed: 'Email unsubscribed',
  whatsapp_not_configured: 'WhatsApp not configured',
  whatsapp_no_consent: 'No WhatsApp opt-in',
  whatsapp_opted_out: 'WhatsApp opt-out',
  customer_limit_reached: 'Plan per-customer cap',
  whatsapp_engagement_limited: 'WhatsApp engagement limit',
  retry_exhausted: 'Retries exhausted',
  purchased: 'Cart purchased',
  opted_out: 'Customer opted out',
  suppressed: 'Customer suppressed',
  merchant_disabled: 'Merchant disabled',
}

function skipReasonLabel(reasonCode: string): string {
  return SKIP_REASON_LABELS[reasonCode] || reasonCode.replace(/_/g, ' ')
}

function ChannelBadge({ channel }: { channel: string }) {
  const colors: Record<string, string> = {
    WhatsApp: 'bg-green-500/20 text-green-300 border border-green-500/40',
    Email: 'bg-purple-500/20 text-purple-300 border border-purple-500/40',
    Push: 'bg-orange-500/20 text-orange-300 border border-orange-500/40',
  }

  return (
    <span className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-medium ${colors[channel] || 'bg-gray-500/20 text-gray-300 border border-gray-500/40'}`}>
      {channel}
    </span>
  )
}

function FunnelStep({ label, value, percentage, caption, color }: {
  label: string
  value: number
  percentage: number
  caption: string
  color: string
}) {
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <span className="text-sm text-blue-300/80">{label}</span>
        <span className="text-sm font-medium text-cyan-300">{value.toLocaleString('en-IN')}</span>
      </div>
      <div className="h-4 bg-slate-700/40 rounded-full overflow-hidden border border-blue-700/30">
        <div
          className={`h-full ${color} rounded-full transition-all duration-700 ease-out`}
          style={{ width: `${Math.min(percentage, 100)}%` }}
        />
      </div>
      <p className="text-xs text-blue-300/50 mt-0.5 text-right">{caption}</p>
    </div>
  )
}

function RateBadge({ value }: { value: number }) {
  return (
    <span className={`px-2 py-1 rounded-full text-xs font-medium ${
      value >= 80 ? 'bg-emerald-600/30 text-emerald-300 border border-emerald-500/50' :
      value >= 50 ? 'bg-yellow-600/30 text-yellow-300 border border-yellow-500/50' :
      value > 0 ? 'bg-red-600/30 text-red-300 border border-red-500/50' :
      'bg-slate-600/30 text-blue-300/50 border border-slate-500/30'
    }`}>
      {value}%
    </span>
  )
}
