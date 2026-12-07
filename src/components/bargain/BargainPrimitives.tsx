'use client'

// Presentational primitives for the Bargain chat. These components only render
// server-approved state — they never fetch, never negotiate, and never accept.
// Money displayed here is supplied by the parent controller (already server-
// clamped); the merchant floor never reaches these components.

import type { ReactNode } from 'react'
import { Tag, Zap, ShieldCheck, Loader2, ShoppingBag, CheckCheck, Clock3, Sparkles } from 'lucide-react'
import { uiText, type UiKey } from '@/lib/bargain/i18n'
import type {
  BargainDecision,
  BargainMessage,
  BargainPaymentView,
  BargainRecommendation,
  BargainDemoGoal,
  BargainGoalView,
  BargainShippingView,
} from '@/lib/bargain/api-types'

export type UiText = (key: UiKey, vars?: Record<string, string | number>) => string

// ── Product thumb ─────────────────────────────────────────────────────────
export function ProductThumb({ image, title, size }: { image?: string | null; title?: string | null; size: number }) {
  if (image) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={image}
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size, borderRadius: size / 4, objectFit: 'cover', border: '1px solid #e2e8f0', background: '#f8fafc', flexShrink: 0 }}
      />
    )
  }
  return (
    <div style={{
      width: size, height: size, borderRadius: size / 4,
      background: 'linear-gradient(135deg, #eef2ff, #e0e7ff)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
      color: '#6366f1',
    }}>
      <Tag size={Math.round(size * 0.44)} />
    </div>
  )
}

// ── Product context card ──────────────────────────────────────────────────
// Only facts the storefront already shows (image, name, listed price).
// Never internal merchant data.
export function ProductContextCard({ image, title, currencySymbol, price, mode, compact = false, dense = false }: {
  image?: string | null
  title?: string | null
  currencySymbol: string
  price: number
  mode?: 'item' | 'cart'
  compact?: boolean
  dense?: boolean
}) {
  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      gap: dense ? 8 : compact ? 11 : 10,
      background: '#ffffff',
      border: '1px solid #eef2f7',
      borderRadius: dense ? 12 : compact ? 16 : 14,
      padding: dense ? '6px 10px' : compact ? '9px 12px' : '10px 12px',
      boxShadow: dense ? '0 1px 4px rgba(15,23,42,0.05)' : compact ? '0 2px 8px rgba(15,23,42,0.06)' : '0 1px 3px rgba(15,23,42,0.04)',
      animation: 'cgMsgIn 0.2s ease-out',
    }}>
      <ProductThumb image={image} title={title} size={dense ? 38 : compact ? 54 : 42} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 800, fontSize: dense ? 12.5 : compact ? 15 : 13, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {title ? title : 'This item'}
        </div>
        <div style={{ fontSize: dense ? 11 : compact ? 13 : 11.5, color: '#64748b', marginTop: dense ? 1 : compact ? 3 : 1 }}>
          <span style={{ fontWeight: 700, color: '#475569' }}>Listed price</span>{' '}
          <span style={{ fontWeight: 800, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>{currencySymbol}{price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
        </div>
      </div>
      {mode === 'cart' && (
        <span style={{
          display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0,
          background: '#eef2ff', color: '#4f46e5', border: '1px solid #e0e7ff',
          borderRadius: 999, padding: dense ? '2px 8px' : compact ? '4px 10px' : '3px 10px', fontSize: dense ? 10.5 : compact ? 11.5 : 10.5, fontWeight: 700, whiteSpace: 'nowrap',
        }}>
          <Zap size={dense ? 10 : compact ? 12 : 11} />
          Whole cart
        </span>
      )}
    </div>
  )
}

// ── Message bubble ────────────────────────────────────────────────────────
// Offers within a message are visually emphasized (YOU OFFERED / COUNTER
// OFFER / FINAL OFFER) so the negotiation scans at a glance.
export function MessageBubble({ m, t, currencySymbol, personaChip, isFinal, showSender = true }: {
  m: BargainMessage
  t: UiText
  currencySymbol: string
  personaChip?: { label: string; emoji: string }
  isFinal: boolean
  showSender?: boolean
}) {
  const isCustomer = m.role === 'customer'
  const label = isCustomer
    ? m.offeredPrice != null ? t('youOffered') : ''
    : isFinal
    ? t('finalOffer')
    : m.offeredPrice != null
    ? t('counterOffer')
    : ''

  const avatarInit = isCustomer
    ? 'ℹ'
    : personaChip ? personaChip.label.charAt(0) : t('assistant').charAt(0)

  return (
    <div
      style={{
        alignSelf: isCustomer ? 'flex-end' : 'flex-start',
        maxWidth: isCustomer ? '90%' : '88%',
        animation: 'cgMsgIn 0.22s cubic-bezier(0.34,1.56,0.64,1) ease-out',
        borderRadius: isCustomer ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
      }}
    >
      {!isCustomer && showSender && (
        <div style={{
          fontSize: 12,
          fontWeight: 600,
          color: '#475569',
          marginBottom: 2,
          paddingLeft: 3,
          display: 'flex',
          alignItems: 'center',
          gap: 5,
        }}>
          <span style={{
            width: 16, height: 16, borderRadius: '50%', flexShrink: 0,
            background: m.role === 'ai' ? 'linear-gradient(135deg,#818cf8,#4f46e5)' : '#e2e8f0',
            color: m.role === 'ai' ? '#ffffff' : '#475569',
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <span style={{ fontSize: 9, lineHeight: 1 }}>
              {avatarInit}
            </span>
          </span>
          <span style={{ fontSize: 11, fontWeight: 600, color: '#64748b' }}>
            {m.role === 'ai'
              ? (personaChip ? personaChip.label : t('assistant'))
              : t('notice')}
          </span>
        </div>
      )}
      <div
        style={{
          background:
            isCustomer
              ? 'linear-gradient(135deg, #6366f1, #0891b2)'
              : m.role === 'system'
              ? '#f8fafc'
              : { '#ffffff': '#ffffff', '#f0fdf4': '#f0fdf4', '#e0fbfc': '#e0fbfc' }[m.role] ?? '#ffffff',
          color: isCustomer ? '#ffffff' : m.role === 'system' ? '#334155' : '#334155',
          padding: '14px 18px',
          borderRadius: isCustomer ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
          fontSize: 15,
          lineHeight: 1.55,
          border: m.role !== 'customer' ? '1px solid #e2e8f0' : 'none',
          boxShadow: m.role !== 'customer' ? '0 2px 12px rgba(79,70,229,0.18)' : '0 2px 12px rgba(79,70,229,0.22)',
          wordBreak: 'break-word',
          transition: 'background 0.2s ease, box-shadow 0.2s ease',
        }}
      >
        {m.content}
        {isCustomer && (
          <span
            className={m.delivery === 'delivered' ? 'cg-tick cg-tick-in' : 'cg-tick'}
            role="img"
            aria-label={m.delivery === 'delivered' ? 'Delivered' : 'Sending'}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 8, verticalAlign: -1 }}
          >
            {m.delivery === 'delivered'
              ? <CheckCheck size={14} strokeWidth={3} />
              : <Clock3 size={11} />}
          </span>
        )}
        {m.offeredPrice != null && (
          <div style={{
            marginTop: 6,
            fontSize: 11,
            fontWeight: 700,
            color: isCustomer ? 'rgba(255,255,255,0.82)' : '#64748b',
            fontVariantNumeric: 'tabular-nums',
          }}>
            {label ? `${label}: ` : ''}{currencySymbol}{m.offeredPrice.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
          </div>
        )}
      </div>
    </div>
  )
}

// ── Typing indicator ──────────────────────────────────────────────────────
export function TypingIndicator({ personaChip, t, showSender = true }: {
  personaChip?: { label: string; emoji: string }
  t: UiText
  showSender?: boolean
}) {
  return (
    <div style={{ alignSelf: 'flex-start', animation: 'cgMsgIn 0.18s ease-out' }}>
      {showSender && <div style={{ fontSize: 12, fontWeight: 700, color: '#475569', marginBottom: 3, paddingLeft: 2, display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{
          width: 18, height: 18, borderRadius: '50%', flexShrink: 0,
          background: 'linear-gradient(135deg,#818cf8,#4f46e5)', color: '#ffffff',
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <span style={{ fontSize: 10, lineHeight: 1 }}>{personaChip ? personaChip.label.charAt(0) : t('assistant').charAt(0)}</span>
        </span>
        {personaChip ? personaChip.label : t('assistant')}
      </div>}
      <div style={{
        background: '#ffffff',
        border: '1px solid #e9e4f9',
        padding: '12px 16px',
        borderRadius: '16px 16px 16px 4px',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        boxShadow: '0 1px 3px rgba(15,23,42,0.05)',
      }}>
        <span className="cg-dot" style={{ width: 6, height: 6, borderRadius: '50%', background: '#6366f1' }} />
        <span className="cg-dot" style={{ width: 6, height: 6, borderRadius: '50%', background: '#6366f1', animationDelay: '0.15s' }} />
        <span className="cg-dot" style={{ width: 6, height: 6, borderRadius: '50%', background: '#6366f1', animationDelay: '0.3s' }} />
        <span style={{ fontSize: 13, color: '#64748b', marginLeft: 4 }}>{t('checking')}</span>
      </div>
    </div>
  )
}

// ── Calm state / notice card ──────────────────────────────────────────────
// Copy never leaks merchant internals.
export function StateCard({ icon, tone, title, body, children }: {
  icon: ReactNode
  tone: 'slate' | 'amber' | 'rose' | 'indigo' | 'green'
  title: string
  body?: string
  children?: ReactNode
}) {
  const toneStyles: Record<string, { bg: string; border: string; fg: string; iconBg: string }> = {
    slate: { bg: 'linear-gradient(180deg, #f8fafc, #f1f5f9)', border: '#e2e8f0', fg: '#334155', iconBg: '#e2e8f0' },
    amber: { bg: 'linear-gradient(180deg, #fffbeb, #fef9ed)', border: '#fde68a', fg: '#92400e', iconBg: '#fef3c7' },
    rose: { bg: 'linear-gradient(180deg, #fff7f7, #fef2f2)', border: '#fecaca', fg: '#b91c1c', iconBg: '#fee2e2' },
    indigo: { bg: 'linear-gradient(180deg, #eef2ff, #f8faff)', border: '#e0e7ff', fg: '#4338ca', iconBg: '#e0e7ff' },
    green: { bg: 'linear-gradient(180deg, #f0fdf4, #ecfdf5)', border: '#bbf7d0', fg: '#15803d', iconBg: '#dcfce7' },
  }
  const s = toneStyles[tone]
  return (
    <div style={{
      padding: '16px 18px',
      fontSize: 13.5,
      color: s.fg,
      background: s.bg,
      borderRadius: 14,
      border: `1px solid ${s.border}`,
      textAlign: 'center',
      lineHeight: 1.55,
      animation: 'cgMsgIn 0.25s ease-out',
    }}>
      <div style={{
        width: 42, height: 42, borderRadius: '50%', background: s.iconBg,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        margin: '0 auto 10px', color: s.fg,
      }}>
        {icon}
      </div>
      <div style={{ fontWeight: 800, fontSize: 14.5, marginBottom: 4 }}>{title}</div>
      {body && <div style={{ opacity: 0.92 }}>{body}</div>}
      {children}
    </div>
  )
}

export function PriceBreakdown({
  t,
  currencySymbol,
  listedPrice,
  currentPrice,
  priceLabel = 'counterOffer',
  shipping,
  payment,
}: {
  t: UiText
  currencySymbol: string
  listedPrice: number
  currentPrice: number | null
  priceLabel?: UiKey
  shipping?: BargainShippingView | null
  payment?: BargainPaymentView | null
}) {
  const round2 = (n: number) => Math.round(n * 100) / 100
  const fmt = (n: number) => `${currencySymbol}${round2(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
  const effective = currentPrice ?? listedPrice
  const subtotal = round2(effective)
  const shippingCost = shipping?.shippingCost ?? 0
  const total = round2(subtotal + shippingCost)

  return (
    <div role="group" aria-label={t('dealAtGlance')} style={{
      display: 'flex', flexDirection: 'column', gap: 5,
      padding: '10px 12px', borderRadius: 12,
      border: '1px solid #dbe2f5', background: 'linear-gradient(135deg,#f8faff,#f1f5ff)',
    }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
        <span style={{ fontSize: 11.5, fontWeight: 700, color: '#64748b' }}>{t('listedItemPrice')}</span>
        <strong style={{ fontSize: 12.5, color: '#475569' }}>{fmt(listedPrice)}</strong>
      </div>
      {currentPrice != null && (
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
          <span style={{ fontSize: 11.5, fontWeight: 700, color: '#4f46e5' }}>{t(priceLabel)}</span>
          <strong style={{ fontSize: 14, color: '#4f46e5' }}>{fmt(currentPrice)}</strong>
        </div>
      )}
      {shipping && (
        <div style={{ borderTop: '1px dashed #cbd5e1', paddingTop: 5, display: 'flex', flexDirection: 'column', gap: 3 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
            <span style={{ fontSize: 11.5, fontWeight: 700, color: '#64748b' }}>{t('shippingSetByStore')}</span>
            <strong style={{ fontSize: 12.5, color: shipping.freeShipping ? '#15803d' : '#475569' }}>
              {shipping.freeShipping ? t('freeShipping') : fmt(shippingCost)}
            </strong>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
            <span style={{ fontSize: 12, fontWeight: 800, color: '#0f172a' }}>{t('itemPlusShipping')}</span>
            <strong style={{ fontSize: 15, color: '#0f172a' }}>{fmt(total)}</strong>
          </div>
          {shipping.upsell && (
            <div style={{ fontSize: 11, color: '#4f46e5', fontWeight: 600 }}>{shipping.upsell}</div>
          )}
          <div style={{ fontSize: 10.5, color: '#94a3b8' }}>{t('beforeTaxNote')}</div>
        </div>
      )}
      {payment?.intent !== 'prepaid' && (
        <div style={{ fontSize: 11, color: '#0f766e', fontWeight: 600 }}>
          {payment && payment.prepaidSaving != null
            ? t('onlinePaymentSaving', { amount: fmt(payment.prepaidSaving) })
            : t('onlinePaymentBenefit')}
        </div>
      )}
    </div>
  )
}

// ── Deal details tab ──────────────────────────────────────────────────────
// Mirrors the merchant's own pricing levers without ever revealing the floor.
export function DealInfoPanel({ t, currencySymbol, originalPrice, finalPrice, decision, discountCode, productTitle, sessEnded, bestCounter, bestCustomerOffer }: {
  t: UiText
  currencySymbol: string
  originalPrice: number
  finalPrice: number | null
  decision: BargainDecision
  discountCode: string | null
  productTitle?: string | null
  sessEnded: boolean
  bestCounter?: number | null
  bestCustomerOffer?: number | null
}) {
  const savings = decision === 'accept' && finalPrice != null ? originalPrice - finalPrice : null
  const discountPct = finalPrice != null && finalPrice > 0 ? Math.round((1 - finalPrice / originalPrice) * 100) : null
  const rows: { label: string; value: ReactNode; tint?: 'green' | 'indigo' | 'neutral' }[] = [
    {
      label: t('listedItemPrice'),
      value: <span style={{ fontWeight: 800 }}>{currencySymbol}{originalPrice.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>,
    },
    decision === 'accept' && finalPrice != null
      ? {
          label: t('yourFinalPrice'),
          value: <span style={{ fontWeight: 800, color: '#15803d' }}>{currencySymbol}{finalPrice.toLocaleString('en-IN', { maximumFractionDigits: 2 })}{discountPct != null ? ` (−${discountPct}%)` : ''}</span>,
          tint: 'green' as const,
        }
      : {
          label: 'Try your luck',
          value: <span style={{ fontWeight: 700, color: '#4f46e5' }}>{'name a price that feels fair and I\u2019ll consider it'}</span>,
          tint: 'indigo' as const,
        },
    {
      label: 'How it works',
      value: 'Chat with the shopkeeper, agree on a price, then get a personal discount code you apply at checkout.',
      tint: 'neutral',
    },
    decision === 'accept' && discountCode
      ? {
          label: 'Your code',
          value: <span style={{ fontWeight: 800, letterSpacing: 0.5, color: '#4f46e5' }}>{discountCode}</span>,
          tint: 'indigo' as const,
        }
      : ({
          label: 'Good to know',
          value: 'No rush — the offer window stays open all session. Agree on a price and your personal code is issued.',
          tint: 'neutral',
        } as { label: string; value: ReactNode; tint?: 'green' | 'indigo' | 'neutral' }),
  ].filter(Boolean) as { label: string; value: ReactNode; tint?: 'green' | 'indigo' | 'neutral' }[]

  // Negotiation progress rail: shows listed → best offer on table
  const fmt = (n: number) => `${currencySymbol}${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
  const best = [bestCounter, bestCustomerOffer]
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0)
    .reduce((min, v) => Math.min(min, v), Number.POSITIVE_INFINITY)

  const progressVisible = !sessEnded && (best != null && originalPrice > 0 && best < originalPrice)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 3 }}>
        <div style={{
          width: 38, height: 38, borderRadius: 10, flexShrink: 0,
          background: 'linear-gradient(135deg, #eef2ff, #e0e7ff)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <Tag size={18} style={{ color: '#4f46e5' }} />
        </div>
        <div>
          <div style={{ fontWeight: 800, fontSize: 14, color: '#0f172a' }}>Deal details</div>
          <div style={{ fontSize: 12, color: '#64748b' }}>{productTitle ? productTitle : 'This item'}</div>
        </div>
      </div>

      {progressVisible && (
        <div style={{
          marginBottom: 12,
          padding: '8px 12px',
          background: 'linear-gradient(135deg,#f0fdf4,#ecfdf5)',
          border: '1px solid #bbf7d0',
          borderRadius: 12,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: '#94a3b8' }}>
              {t('priceProgress')}
            </span>
            <span style={{ fontSize: 11.5, fontWeight: 800, color: '#15803d', fontVariantNumeric: 'tabular-nums' }}>
              −{Math.max(0, Math.min(99, Math.round((1 - best / originalPrice) * 100)))}%
            </span>
          </div>
          <div
            role="img"
aria-label={t('railLabel', { from: fmt(originalPrice), to: fmt(best) })}
            style={{ position: 'relative', height: 8, borderRadius: 999, background: '#eef2f7', overflow: 'hidden' }}
          >
            <div
              style={{
                position: 'absolute',
                inset: 0,
                width: `${Math.max(6, Math.min(100, Math.round((1 - best / originalPrice) * 100)))}%`,
                borderRadius: 999,
                background: 'linear-gradient(90deg, #a5b4fc, #6366f1 60%, #4f46e5)',
                boxShadow: '0 1px 4px rgba(79,70,229,0.35)',
                transition: 'width 0.35s ease',
              }}
            />
          </div>
        </div>
      )}

      {rows.map((r, i) => (
        <div key={i} style={{
          background: r.tint === 'green' ? 'linear-gradient(135deg,#f0fdf4,#ecfdf5)' : r.tint === 'indigo' ? '#f8faff' : '#fafbfc',
          border: r.tint === 'green' ? '1px solid #bbf7d0' : r.tint === 'indigo' ? '1px solid #e0e7ff' : '1px solid #eef2f7',
          borderRadius: 10,
          padding: '10px 12px',
        }}>
          <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, color: '#94a3b8', marginBottom: 2 }}>
            {r.label}
          </div>
          <div style={{ fontSize: 13.5, color: '#334155', lineHeight: 1.5 }}>{r.value}</div>
        </div>
      ))}

      {!sessEnded && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 7,
          fontSize: 12, color: '#64748b', padding: '3px 1px',
        }}>
          <ShieldCheck size={13} style={{ color: '#16a34a', flexShrink: 0 }} />
          Final pricing is confirmed by the store before your discount code is issued.
        </div>
      )}
    </div>
  )
}

// ── Daily goal strip ──────────────────────────────────────────────────────
// "Today's goal" for the store running the AI salesperson: the REAL target and
// the REAL ledger totals the SERVER sent (never derived client-side), plus the
// truthful close time. `internal` (merchant live preview only) additionally
// paints the pace and shows the strategy chip driving the agent — customers
// only ever see plain progress numbers.
export function GoalStrip({
  goal,
  currencySymbol,
  internal = false,
  t = (key, vars) => uiText('en', key, vars),
}: {
  goal?: BargainDemoGoal | BargainGoalView | null
  currencySymbol: string
  internal?: boolean
  t?: UiText
}) {
  if (!goal || !(goal.targetValue > 0)) return null

  const isRevenue = goal.goalType === 'revenue'
  const done = isRevenue ? goal.achievedValue : goal.orderCount
  const fmt = (n: number) =>
    isRevenue ? `${currencySymbol}${Math.round(n).toLocaleString('en-IN')}` : String(Math.round(n))
  const pct = Math.max(0, Math.min(100, goal.progressPercent || 0))

  const preview = internal ? (goal as BargainDemoGoal) : null
  let barFill = 'linear-gradient(90deg, #a5b4fc, #6366f1 60%, #4f46e5)'
  if (preview?.mode === 'behind') barFill = 'linear-gradient(90deg, #fde68a, #f59e0b)'
  else if (preview?.mode === 'ahead') barFill = 'linear-gradient(90deg, #86efac, #22c55e)'

  const closesAt = goal.closesAt ? new Date(goal.closesAt) : null
  const closeLabel =
    closesAt && !Number.isNaN(closesAt.getTime())
      ? closesAt.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
      : null
  const campaignLine = goal.campaignMessage || goal.campaignName || null
  const strategy = preview?.strategy && preview.strategy !== 'NORMAL' ? preview.strategy : null

  return (
    <div
      className="cg-goal"
      role="group"
      aria-label={`${t('todaysGoal')}: ${fmt(done)} of ${fmt(goal.targetValue)}${
        closeLabel ? `, ${t('goalCloses', { time: closeLabel })}` : ''
      }`}
      style={{
        flexShrink: 0,
        padding: '8px 16px 9px',
        background: preview ? '#fffdf5' : '#ffffff',
        borderTopLeftRadius: 12,
        borderTopRightRadius: 12,
        borderBottom: '1px solid #eef2f7',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 6,
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 10.5,
            fontWeight: 700,
            letterSpacing: '0.05em',
            textTransform: 'uppercase',
            color: '#94a3b8',
            minWidth: 0,
          }}
        >
          {t('todaysGoal')}
          {strategy && (
            <span
              style={{
                fontSize: 9,
                fontWeight: 800,
                letterSpacing: '0.04em',
                color: preview?.mode === 'behind' ? '#b45309' : '#4338ca',
                background: preview?.mode === 'behind' ? '#fef3c7' : '#eef2ff',
                border: `1px solid ${preview?.mode === 'behind' ? '#fde68a' : '#c7d2fe'}`,
                borderRadius: 999,
                padding: '1px 7px',
              }}
            >
              {strategy}
            </span>
          )}
        </span>
        <span
          style={{
            fontSize: 11.5,
            fontWeight: 800,
            color: '#4f46e5',
            fontVariantNumeric: 'tabular-nums',
            whiteSpace: 'nowrap',
          }}
        >
          {fmt(done)} / {fmt(goal.targetValue)}
          {closeLabel && (
            <span style={{ fontWeight: 700, color: '#b45309' }}>
              {' '}· {t('goalCloses', { time: closeLabel })}
            </span>
          )}
        </span>
      </div>
      <div
        role="img"
        aria-hidden="true"
        style={{ position: 'relative', height: 6, borderRadius: 999, background: '#eef2f7', overflow: 'hidden' }}
      >
        <div
          style={{
            position: 'absolute',
            inset: 0,
            width: `${pct}%`,
            borderRadius: 999,
            background: barFill,
            transition: 'width 0.35s ease',
          }}
        />
      </div>
      {campaignLine && (
        <div
          style={{
            marginTop: 5,
            fontSize: 10.5,
            color: '#94a3b8',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {campaignLine}
        </div>
      )}
    </div>
  )
}

// ── Round meter ───────────────────────────────────────────────────────────
// Shows how many negotiation rounds the shopper has spent of the store's budget.
// SAFETY: `maxAttempts` is a COUNT the merchant publishes (the assistant already
// tells the shopper how many offers they have left in its replies), never a price
// or a margin. The rail renders nothing when the budget is unknown.
export function RoundMeter({ used, max, t }: { used: number; max?: number | null; t: UiText }) {
  if (!max || max < 1) return null
  const total = Math.max(1, Math.floor(max))
  const spent = Math.min(total, Math.max(0, Math.floor(used)))
  const left = Math.max(0, total - spent)
  const last = left === 1 || left === 0
  return (
    <div
      className="cg-rounds"
      role="group"
      aria-label={t('roundOf', { n: spent + 1, m: total })}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}
    >
      <span style={{ display: 'inline-flex', gap: 3, alignItems: 'center' }} aria-hidden="true">
        {Array.from({ length: total }).map((_, i) => (
          <span
            key={i}
            style={{
              width: 14,
              height: 5,
              borderRadius: 999,
              background: i < spent ? '#c7d2fe' : 'linear-gradient(90deg, #6366f1, #4f46e5)',
              boxShadow: i < spent ? 'none' : '0 1px 3px rgba(79,70,229,0.35)',
            }}
          />
        ))}
      </span>
      <span
        style={{
          fontSize: 11,
          fontWeight: 700,
          color: last ? '#b45309' : '#64748b',
          whiteSpace: 'nowrap',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {last ? t('lastRound') : t('roundOf', { n: spent + 1, m: total })}
      </span>
    </div>
  )
}

// ── Price rail ────────────────────────────────────────────────────────────
// Where the negotiation stands, in one glance: the listed price, the best price
// the shopkeeper has actually put on the table, and the best number the shopper
// has named. Every value is either the public listed price or a number the
// SERVER sent back in a message — nothing here is derived from the floor, and
// the component renders nothing at all until there is a second data point.
export function PriceRail({
  currencySymbol,
  listedPrice,
  bestCounter,
  bestCustomerOffer,
  t,
}: {
  currencySymbol: string
  listedPrice: number
  bestCounter: number | null
  bestCustomerOffer: number | null
  t: UiText
}) {
  const fmt = (n: number) => `${currencySymbol}${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
  // Only numbers that came from the server (AI counter) or from the shopper
  // themselves. The listed price is public storefront data.
  const best = [bestCounter, bestCustomerOffer]
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0)
    .reduce((min, v) => Math.min(min, v), Number.POSITIVE_INFINITY)

  if (!Number.isFinite(best) || listedPrice <= 0 || best >= listedPrice) {
    // Nothing has moved yet — the rail would be a duplicate of the header pill.
    return null
  }

  const offPct = Math.max(0, Math.min(99, Math.round((1 - best / listedPrice) * 100)))
  const widthPct = Math.max(6, Math.min(100, offPct))

  return (
    <div
      className="cg-rail"
      style={{
        flexShrink: 0,
        padding: '9px 16px 10px',
        background: '#ffffff',
        borderBottom: '1px solid #eef2f7',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
        <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: '#94a3b8' }}>
          {t('priceProgress')}
        </span>
        <span style={{ fontSize: 11.5, fontWeight: 800, color: '#15803d', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          −{offPct}%
        </span>
      </div>
      <div
        role="img"
        aria-label={t('railLabel', { from: fmt(listedPrice), to: fmt(best) })}
        style={{ position: 'relative', height: 8, borderRadius: 999, background: '#eef2f7', overflow: 'hidden' }}
      >
        <div
          style={{
            position: 'absolute',
            inset: 0,
            width: `${widthPct}%`,
            borderRadius: 999,
            background: 'linear-gradient(90deg, #a5b4fc, #6366f1 60%, #4f46e5)',
            boxShadow: '0 1px 4px rgba(79,70,229,0.35)',
            transition: 'width 0.35s ease',
          }}
        />
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginTop: 6 }}>
        <span style={{ fontSize: 11.5, color: '#94a3b8', textDecoration: 'line-through', fontVariantNumeric: 'tabular-nums' }}>
          {fmt(listedPrice)}
        </span>
        {bestCounter != null && bestCustomerOffer != null && (
          <span style={{ fontSize: 11.5, fontWeight: 800, color: '#4f46e5', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            {t('bestSoFar')}{' '}{fmt(Math.min(bestCounter, bestCustomerOffer))}
          </span>
        )}
      </div>
    </div>
  )
}

// ── Boot / connecting skeleton ────────────────────────────────────────────
// Shown for the moment between "drawer opened" and "the assistant replied".
// A bare spinner reads as a hang; a chat-shaped placeholder reads as loading.
export function ChatSkeleton({ t }: { t: UiText }) {
  return (
    <div className="cg-skeleton" style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '4px 2px' }}>
      <div
        className="cg-skel-row"
        style={{
          alignSelf: 'flex-start',
          maxWidth: '84%',
          background: '#ffffff',
          border: '1px solid #e9e4f9',
          borderRadius: '16px 16px 16px 4px',
          padding: '12px 16px',
          boxShadow: '0 1px 3px rgba(15,23,42,0.05)',
        }}
      >
        <div className="cg-skel-bar" style={{ width: '78%' }} />
        <div className="cg-skel-bar" style={{ width: '54%', marginTop: 8 }} />
      </div>
      <div
        className="cg-skel-row"
        style={{
          alignSelf: 'flex-start',
          maxWidth: '70%',
          background: '#ffffff',
          border: '1px solid #e9e4f9',
          borderRadius: '16px 16px 16px 4px',
          padding: '12px 16px',
          boxShadow: '0 1px 3px rgba(15,23,42,0.05)',
        }}
      >
        <div className="cg-skel-bar" style={{ width: '62%' }} />
      </div>
      <div style={{ fontSize: 12.5, color: '#94a3b8', display: 'flex', alignItems: 'center', gap: 7, marginTop: 2 }}>
        <Loader2 size={14} className="spin" style={{ animation: 'spin 1s linear infinite', color: '#6366f1' }} />
        {t('connecting')}
      </div>
    </div>
  )
}

// ── Quick-chip / offer suggestions ────────────────────────────────────────
export function QuickChip({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      type="button"
      style={{
        background: '#eef2ff',
        border: '1px solid #c7d2fe',
        color: '#4338ca',
        borderRadius: 999,
        padding: '10px 18px',
        fontSize: 13,
        fontWeight: 700,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        transition: 'all 0.18s ease',
        outline: 'none',
        minHeight: 44,
        boxShadow: '0 2px 8px rgba(79,70,229,0.12)',
      }}
      onMouseEnter={(e) => { e.currentTarget.style.background = '#4f46e5'; e.currentTarget.style.borderColor = '#4f46e5'; e.currentTarget.style.color = '#ffffff'; e.currentTarget.style.transform = 'translateY(-1px)' }}
      onMouseLeave={(e) => { e.currentTarget.style.background = '#eef2ff'; e.currentTarget.style.borderColor = '#c7d2fe'; e.currentTarget.style.color = '#4338ca'; e.currentTarget.style.transform = 'none' }}
    >
      {label}
    </button>
  )
}

// ── Recommendation badges + cards ─────────────────────────────────────────
export function RecoBadge({ bg, fg, children }: { bg: string; fg: string; children: ReactNode }) {
  return (
    <span style={{
      background: bg,
      color: fg,
      fontSize: 10.5,
      fontWeight: 700,
      borderRadius: 999,
      padding: '2px 8px',
    }}>
      {children}
    </span>
  )
}

export function RecoCard({
  card,
  currencySymbol: sym,
  t,
  onView,
  onAdd,
}: {
  card: BargainRecommendation
  currencySymbol: string
  t: UiText
  onView: (card: BargainRecommendation) => void
  onAdd: (card: BargainRecommendation) => void
}) {
  const fmt = (n: number) => `${sym}${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
  return (
    <div style={{
      display: 'flex',
      gap: 10,
      padding: 10,
      background: '#fafbff',
      border: '1px solid #e2e8f0',
      borderRadius: 14,
      alignItems: 'flex-start',
    }}>
      {card.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={card.imageUrl}
          alt={card.title}
          width={62}
          height={62}
          loading="lazy"
          style={{ width: 62, height: 62, borderRadius: 10, objectFit: 'cover', background: '#eef2ff', flexShrink: 0 }}
        />
      ) : (
        <div style={{
          width: 62, height: 62, borderRadius: 10, background: '#eef2ff', flexShrink: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <ShoppingBag size={26} color="#6366f1" />
        </div>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{
          fontWeight: 700, fontSize: 13.5, color: '#1e293b', lineHeight: 1.35,
          display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden',
        }}>
          {card.title}
        </div>
        {card.reason && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: 4, marginTop: 3,
            fontSize: 11.5, fontWeight: 600, color: '#6d28d9',
          }}>
            <Sparkles size={12} color="#8b5cf6" aria-hidden="true" />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{card.reason}</span>
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginTop: 3, flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 800, fontSize: 15, color: '#15803d' }}>{fmt(card.price)}</span>
          {card.compareAtPrice != null && card.compareAtPrice > card.price && (
            <span style={{ fontSize: 12.5, color: '#94a3b8', textDecoration: 'line-through' }}>{fmt(card.compareAtPrice)}</span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 5, marginTop: 4, flexWrap: 'wrap' }}>
          {card.onSale && <RecoBadge bg="#dcfce7" fg="#166534">{t('onSale')}</RecoBadge>}
          {card.budgetFit === 'over' && <RecoBadge bg="#fef3c7" fg="#b45309">{t('overBudget')}</RecoBadge>}
          {!card.available && <RecoBadge bg="#fff1f2" fg="#be123c">{t('notice')}</RecoBadge>}
        </div>
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          <a
            href={card.productUrl ?? '#'}
            target="_blank"
            rel="noreferrer"
            onClick={() => onView(card)}
            style={{
              background: '#ffffff',
              border: '1px solid #c7d2fe',
              color: '#4338ca',
              borderRadius: 9,
              padding: '8px 12px',
              fontSize: 12.5,
              fontWeight: 700,
              textDecoration: 'none',
              outline: 'none',
            }}
          >
            {t('viewProduct')}
          </a>
          <button
            type="button"
            onClick={() => onAdd(card)}
            disabled={!card.available}
            style={{
              background: 'linear-gradient(135deg,#6366f1,#4f46e5)',
              border: 'none',
              color: '#ffffff',
              borderRadius: 9,
              padding: '8px 12px',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: card.available ? 'pointer' : 'default',
              opacity: card.available ? 1 : 0.5,
              outline: 'none',
            }}
          >
            {t('addToCart')}
          </button>
        </div>
      </div>
    </div>
  )
}
