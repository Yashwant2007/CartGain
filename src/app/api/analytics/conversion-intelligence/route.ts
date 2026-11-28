import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/db'

export const dynamic = 'force-dynamic'

type Evidence = 'observed' | 'attributed' | 'insufficient'

interface StageRow {
  key: string
  label: string
  count: number | null
  conversionFromPrevious: number | null
  conversionFromStart: number | null
  evidence: Evidence
  note?: string
}

interface FilterMeta {
  supported: boolean
  applied: string | null
  note?: string
}

function parseDays(value: string | null): number | null {
  if (value == null || value === '') return 30
  const days = Number(value)
  if (!Number.isFinite(days)) return null
  const rounded = Math.trunc(days)
  if (rounded < 1 || rounded > 365) return null
  return rounded
}

function rate(num: number, den: number): number {
  return den > 0 ? Math.round((num / den) * 1000) / 10 : 0
}

function pctOf(total: number, count: number): number {
  return rate(count, total)
}

function evidenceCount(count: number, min: number): 'sufficient' | 'directional' | 'insufficient' {
  if (count >= min) return 'sufficient'
  if (count > 0) return 'directional'
  return 'insufficient'
}

function topRows(map: Map<string, number>, total: number, limit = 8) {
  return Array.from(map.entries())
    .map(([key, count]) => ({
      key,
      label: key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      count,
      share: pctOf(total, count),
    }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, limit)
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

function stringProp(obj: Record<string, unknown>, key: string): string | null {
  const value = obj[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 })
  }

  const storeId = request.nextUrl.searchParams.get('storeId')
  if (!storeId) {
    return NextResponse.json({ message: 'storeId is required' }, { status: 400 })
  }

  const days = parseDays(request.nextUrl.searchParams.get('days'))
  if (days == null) {
    return NextResponse.json({ message: 'days must be between 1 and 365' }, { status: 400 })
  }

  const channelParam = request.nextUrl.searchParams.get('channel')
  const channel = channelParam && channelParam !== 'all' ? channelParam.toLowerCase() : null
  if (channel && channel !== 'email' && channel !== 'whatsapp') {
    return NextResponse.json({ message: 'channel must be email, whatsapp, or all' }, { status: 400 })
  }

  const productId = request.nextUrl.searchParams.get('productId')?.trim() || null

  const store = await prisma.store.findFirst({
    where: { id: storeId, userId: session.user.id },
    select: { id: true },
  })
  if (!store) {
    return NextResponse.json({ message: 'Store not found' }, { status: 404 })
  }

  const start = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  const sessionWhere = {
    storeId: store.id,
    startedAt: { gte: start },
    ...(productId ? { shopifyProductId: productId } : {}),
  }

  const [sessions, intelligenceRows, recoveryJourneys, recoveryReminders, optInIdentities, recoveredCarts, productRows] = await Promise.all([
    prisma.bargainSession.findMany({
      where: sessionWhere,
      select: {
        id: true,
        status: true,
        originalPrice: true,
        finalPrice: true,
        discountCode: true,
        purchasedAt: true,
        purchaseValue: true,
        purchaseRefundStatus: true,
        _count: { select: { messages: true } },
      },
    }),
    prisma.productEvent.findMany({
      where: {
        name: 'cartgain_bargain_intelligence_turn',
        storeId: store.id,
        createdAt: { gte: start },
      },
      select: { properties: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 10_000,
    }),
    prisma.recoveryJourney.findMany({
      where: {
        storeId: store.id,
        createdAt: { gte: start },
        ...(channel ? { reminders: { some: { channel } } } : {}),
      },
      select: {
        id: true,
        status: true,
        cartId: true,
        createdAt: true,
        convertedAt: true,
        reminders: {
          select: { channel: true, status: true, sentAt: true, deliveredAt: true, failedAt: true, scheduledFor: true },
        },
      },
    }),
    prisma.recoveryReminder.findMany({
      where: {
        storeId: store.id,
        createdAt: { gte: start },
        ...(channel ? { channel } : {}),
      },
      select: { channel: true, status: true, sentAt: true, deliveredAt: true, failedAt: true, scheduledFor: true },
    }),
    prisma.customerIdentity.findMany({
      where: {
        storeId: store.id,
        ...(channel === 'email'
          ? { consentEmail: true }
          : channel === 'whatsapp'
            ? { consentWhatsApp: true }
            : { OR: [{ consentEmail: true }, { consentWhatsApp: true }] }),
      },
      select: {
        consentEmail: true,
        consentWhatsApp: true,
        emailConsentAt: true,
        whatsappConsentAt: true,
        consentAt: true,
        createdAt: true,
      },
      take: 10_000,
    }),
    prisma.recoveredCart.findMany({
      where: {
        storeId: store.id,
        recoveredAt: { gte: start },
        ...(channel ? { channel } : {}),
      },
      select: { channel: true, recoveredValue: true, netRevenue: true, recoveredAt: true },
    }),
    prisma.bargainSession.findMany({
      where: { storeId: store.id, startedAt: { gte: start } },
      select: { shopifyProductId: true },
      distinct: ['shopifyProductId'],
      take: 100,
    }),
  ])

  const sessionIds = new Set(sessions.map((s) => s.id))
  const offers = sessions.length > 0
    ? await prisma.bargainMessage.findMany({
        where: { sessionId: { in: sessions.map((s) => s.id) }, offeredPrice: { not: null } },
        select: { sessionId: true },
        distinct: ['sessionId'],
      })
    : []
  const sessionsWithOffer = new Set(offers.map((o) => o.sessionId))

  const started = sessions.length
  const negotiated = sessions.filter((s) => s._count.messages > 0).length
  const offered = sessionsWithOffer.size
  const accepted = sessions.filter((s) => s.finalPrice !== null).length
  const issued = sessions.filter((s) => Boolean(s.discountCode)).length
  const purchased = sessions.filter((s) => Boolean(s.purchasedAt)).length

  const funnelStages: StageRow[] = [
    { key: 'started', label: 'Started', count: started, conversionFromPrevious: 100, conversionFromStart: 100, evidence: 'observed' },
    { key: 'negotiated', label: 'Negotiated', count: negotiated, conversionFromPrevious: rate(negotiated, started), conversionFromStart: rate(negotiated, started), evidence: 'observed' },
    { key: 'offered', label: 'Offered', count: offered, conversionFromPrevious: rate(offered, negotiated), conversionFromStart: rate(offered, started), evidence: 'observed' },
    { key: 'accepted', label: 'Accepted', count: accepted, conversionFromPrevious: rate(accepted, offered), conversionFromStart: rate(accepted, started), evidence: 'observed' },
    { key: 'issued', label: 'Issued', count: issued, conversionFromPrevious: rate(issued, accepted), conversionFromStart: rate(issued, started), evidence: 'observed' },
    { key: 'purchased', label: 'Purchased', count: purchased, conversionFromPrevious: rate(purchased, issued), conversionFromStart: rate(purchased, started), evidence: 'observed', note: 'Verified from bargain session purchase attribution.' },
  ]

  const objectionCounts = new Map<string, number>()
  const interventionCounts = new Map<string, number>()
  const objectionOutcome: Record<string, { accepted: number; purchased: number; total: number }> = {}
  let intelligenceTurns = 0
  let intelligenceSessions = 0
  const intelligenceSessionIds = new Set<string>()
  const sessionOutcome = new Map(sessions.map((s) => [s.id, { accepted: s.finalPrice !== null, purchased: Boolean(s.purchasedAt) }]))

  for (const row of intelligenceRows) {
    const props = parseJsonObject(row.properties)
    const sid = stringProp(props, 'sessionId')
    if (productId && (!sid || !sessionIds.has(sid))) continue
    intelligenceTurns++
    if (sid) intelligenceSessionIds.add(sid)
    const objection = stringProp(props, 'objectionCategory') || 'UNKNOWN'
    objectionCounts.set(objection, (objectionCounts.get(objection) || 0) + 1)
    const outcome = sid ? sessionOutcome.get(sid) : undefined
    if (!objectionOutcome[objection]) objectionOutcome[objection] = { accepted: 0, purchased: 0, total: 0 }
    objectionOutcome[objection].total++
    if (outcome?.accepted) objectionOutcome[objection].accepted++
    if (outcome?.purchased) objectionOutcome[objection].purchased++

    const rec = stringProp(props, 'recommendation')
    if (rec && rec !== 'none') interventionCounts.set(`recommendation:${rec}`, (interventionCounts.get(`recommendation:${rec}`) || 0) + 1)
    const validationReason = stringProp(props, 'validationReason')
    if (validationReason && validationReason !== 'OFFER_ACCEPTED' && validationReason !== 'NONE') {
      interventionCounts.set(`validation:${validationReason.toLowerCase()}`, (interventionCounts.get(`validation:${validationReason.toLowerCase()}`) || 0) + 1)
    }
    const clarification = props.offerClarificationNeeded === true
    if (clarification) interventionCounts.set('clarification:offer_basis', (interventionCounts.get('clarification:offer_basis') || 0) + 1)
  }
  intelligenceSessions = intelligenceSessionIds.size

  const objections = topRows(objectionCounts, intelligenceTurns).map((row) => {
    const outcome = objectionOutcome[row.key] || { accepted: 0, purchased: 0, total: 0 }
    return {
      ...row,
      outcomes: {
        accepted: outcome.accepted,
        purchased: outcome.purchased,
        acceptedRate: rate(outcome.accepted, outcome.total),
        purchaseRate: rate(outcome.purchased, outcome.total),
        evidence: 'observed' as Evidence,
        note: 'Outcome counts are observed from sessions linked by intelligence turn sessionId.',
      },
    }
  })

  const interventions = topRows(interventionCounts, intelligenceTurns)
  const objectionsAvailable = intelligenceTurns > 0

  const optInCount = optInIdentities.filter((i) => {
    const emailAt = i.emailConsentAt || i.consentAt || i.createdAt
    const waAt = i.whatsappConsentAt || i.consentAt || i.createdAt
    const inWindow = (d: Date | null | undefined) => Boolean(d && d >= start)
    if (channel === 'email') return i.consentEmail && inWindow(emailAt)
    if (channel === 'whatsapp') return i.consentWhatsApp && inWindow(waAt)
    return (i.consentEmail && inWindow(emailAt)) || (i.consentWhatsApp && inWindow(waAt))
  }).length

  const queued = recoveryReminders.filter((r) => !r.sentAt && !r.failedAt && r.status !== 'failed' && r.status !== 'skipped').length
  const sent = recoveryReminders.filter((r) => Boolean(r.sentAt) || ['sent', 'delivered', 'read'].includes(r.status)).length
  const deliveredObserved = recoveryReminders.filter((r) => Boolean(r.deliveredAt) || ['delivered', 'read'].includes(r.status)).length
  const recovered = recoveredCarts.length
  const recoveredRevenue = recoveredCarts.reduce((sum, r) => sum + (Number(r.netRevenue) || 0), 0)

  const recoveryStages: StageRow[] = [
    {
      key: 'opt_in',
      label: 'Opt-in',
      count: optInCount,
      conversionFromPrevious: null,
      conversionFromStart: 100,
      evidence: 'observed',
      note: 'Observed from CustomerIdentity consent timestamps in the selected window. Not all opted-in identities become recovery journeys.',
    },
    {
      key: 'queued',
      label: 'Queued',
      count: queued,
      conversionFromPrevious: optInCount > 0 ? rate(queued, optInCount) : null,
      conversionFromStart: optInCount > 0 ? rate(queued, optInCount) : null,
      evidence: 'observed',
      note: 'RecoveryReminder rows not yet sent/failed in the selected window.',
    },
    {
      key: 'sent',
      label: 'Sent',
      count: sent,
      conversionFromPrevious: rate(sent, queued),
      conversionFromStart: optInCount > 0 ? rate(sent, optInCount) : null,
      evidence: 'observed',
      note: 'Provider send/accepted status recorded on RecoveryReminder.',
    },
    {
      key: 'delivered',
      label: 'Delivered',
      count: deliveredObserved > 0 ? deliveredObserved : null,
      conversionFromPrevious: deliveredObserved > 0 ? rate(deliveredObserved, sent) : null,
      conversionFromStart: deliveredObserved > 0 && optInCount > 0 ? rate(deliveredObserved, optInCount) : null,
      evidence: deliveredObserved > 0 ? 'observed' : 'insufficient',
      note: deliveredObserved > 0
        ? 'Observed from RecoveryReminder delivered/read status where available.'
        : 'Insufficient evidence: recovery reminder delivery receipts are not persisted as RecoveryReminder.delivered status in this codebase; Message delivery receipts are tracked separately.',
    },
    {
      key: 'recovered',
      label: 'Recovered',
      count: recovered,
      conversionFromPrevious: deliveredObserved > 0 ? rate(recovered, deliveredObserved) : rate(recovered, sent),
      conversionFromStart: optInCount > 0 ? rate(recovered, optInCount) : null,
      evidence: 'attributed',
      note: 'Attributed from RecoveredCart records in the selected window/channel. Recovery attribution is channel-level and should not be interpreted as causal proof.',
    },
  ]

  const availableProducts = productRows
    .map((r) => r.shopifyProductId)
    .filter((id): id is string => Boolean(id))

  return NextResponse.json({
    windowDays: days,
    filters: {
      storeId: store.id,
      days,
      productId,
      channel: channel || 'all',
    },
    filterSupport: {
      dateRange: { supported: true, applied: `${days}d` },
      storeScope: { supported: true, applied: store.id, note: 'Mandatory; data is scoped to the authenticated store.' },
      product: {
        supported: true,
        applied: productId,
        note: 'Applies to bargain/session and intelligence metrics. Recovery records are not product-attributed in the current schema, so recovery stages remain unfiltered by product.',
      } as FilterMeta,
      channel: {
        supported: true,
        applied: channel || 'all',
        note: 'Applies to recovery funnel/reminders/recovered carts. Bargain funnel has no channel dimension and is reported as not channel-filtered.',
      } as FilterMeta,
    },
    bargainFunnel: {
      stages: funnelStages,
      evidence: 'observed',
      note: channel ? 'Bargain funnel is not channel-scoped; channel filter applies to recovery metrics only.' : 'Observed from BargainSession/BargainMessage records.',
    },
    objectionsAndInterventions: {
      available: objectionsAvailable,
      evidence: objectionsAvailable ? 'observed' : 'insufficient',
      turns: intelligenceTurns,
      sessions: intelligenceSessions,
      objections,
      interventions,
      note: objectionsAvailable
        ? 'Derived from cartgain_bargain_intelligence_turn ProductEvent properties. No raw prompts/messages/prices/floors are exposed.'
        : 'Insufficient evidence: no intelligence turn events recorded in the selected window/filters.',
    },
    recoveryFunnel: {
      stages: recoveryStages,
      recoveredRevenue: Math.round(recoveredRevenue * 100) / 100,
      evidence: 'mixed',
      note: productId
        ? 'Product filter is applied to bargain metrics only; recovery journey/reminder/recovered-cart records are not product-attributed in the current schema.'
        : 'Recovery stages combine observed reminder/consent records and attributed recovered-cart records. Delivery receipts may be insufficient when not persisted on RecoveryReminder.',
    },
    dataQuality: {
      observedVsAttributed: [
        { metric: 'bargain_funnel', kind: 'observed', detail: 'BargainSession/BargainMessage records.' },
        { metric: 'objections_interventions', kind: 'observed', detail: 'ProductEvent intelligence turn metadata.' },
        { metric: 'recovery_opt_in_queued_sent', kind: 'observed', detail: 'CustomerIdentity and RecoveryReminder records.' },
        { metric: 'recovery_delivered', kind: deliveredObserved > 0 ? 'observed' : 'insufficient', detail: 'RecoveryReminder delivery/read fields; may be unavailable if receipts are not persisted.' },
        { metric: 'recovery_recovered', kind: 'attributed', detail: 'RecoveredCart channel attribution; not causal proof.' },
      ],
      confidence: {
        bargainFunnel: evidenceCount(started, 30),
        objections: evidenceCount(intelligenceTurns, 50),
        recovery: evidenceCount(sent, 20),
      },
    },
    availableProducts,
  })
}

