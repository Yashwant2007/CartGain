import { formatINRAmount, formatPeriodChange } from '@/lib/dashboard-format'

describe('dashboard formatting', () => {
  it('formats INR without mojibake and without inventing decimals', () => {
    expect(formatINRAmount(1234567)).toBe('\u20B912,34,567')
    expect(formatINRAmount(0)).toBe('\u20B90')
    expect(formatINRAmount(12.5, { decimals: 2 })).toBe('\u20B912.50')
    expect(formatINRAmount(Number.NaN)).toBe('\u20B90')
  })

  it('uses explicit signs for comparison rows', () => {
    expect(formatINRAmount(250, { sign: 'always' })).toBe('+\u20B9250')
    expect(formatINRAmount(-250, { sign: 'always' })).toBe('-\u20B9250')
    expect(formatINRAmount(-250)).toBe('-\u20B9250')
  })

  it('does not claim a change when both periods have no comparable data', () => {
    expect(formatPeriodChange(0, 0)).toEqual({ label: null, trend: 'flat', comparable: false })
    expect(formatPeriodChange(undefined, 5)).toEqual({ label: null, trend: 'flat', comparable: false })
    expect(formatPeriodChange(5, undefined)).toEqual({ label: null, trend: 'flat', comparable: false })
  })

  it('reports a real zero change without an arrow', () => {
    expect(formatPeriodChange(100, 100)).toEqual({ label: '0.0%', trend: 'flat', comparable: true })
  })

  it('reports positive and negative percentage changes', () => {
    expect(formatPeriodChange(100, 50)).toEqual({ label: '+100.0%', trend: 'up', comparable: true })
    expect(formatPeriodChange(80, 100)).toEqual({ label: '-20.0%', trend: 'down', comparable: true })
    expect(formatPeriodChange(5, 0)).toEqual({ label: '+100%', trend: 'up', comparable: true })
  })
})
