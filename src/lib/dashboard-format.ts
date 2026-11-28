export type Trend = 'up' | 'down' | 'flat'

export type PeriodChange = {
  label: string | null
  trend: Trend
  comparable: boolean
}

const INR_SYMBOL = '\u20B9'

export function formatINRAmount(
  amount: number,
  options: { decimals?: number; sign?: 'auto' | 'always' } = {}
): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0
  const decimals = Number.isInteger(options.decimals)
    ? Math.max(0, Math.min(2, options.decimals as number))
    : 0
  const formatted = Math.abs(safeAmount).toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
  const sign = safeAmount < 0 ? '-' : options.sign === 'always' ? '+' : ''
  return `${sign}${INR_SYMBOL}${formatted}`
}

export function formatPeriodChange(
  current: number | undefined,
  previous: number | undefined
): PeriodChange {
  if (
    current === undefined ||
    previous === undefined ||
    !Number.isFinite(current) ||
    !Number.isFinite(previous)
  ) {
    return { label: null, trend: 'flat', comparable: false }
  }

  if (previous === 0) {
    if (current === 0) return { label: null, trend: 'flat', comparable: false }
    return { label: '+100%', trend: 'up', comparable: true }
  }

  const pct = ((current - previous) / previous) * 100
  if (!Number.isFinite(pct)) {
    return { label: null, trend: 'flat', comparable: false }
  }

  return {
    label: `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`,
    trend: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat',
    comparable: true,
  }
}
