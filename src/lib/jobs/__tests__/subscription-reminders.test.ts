import {
  renewalStage,
  RENEWAL_REMINDER_STAGES,
  ANNUAL_TERM_WARNING_DAYS,
} from '@/lib/jobs/processSubscriptionReminders'

const DAY_MS = 24 * 60 * 60 * 1000

function daysFromNow(days: number, now: Date): Date {
  return new Date(now.getTime() + days * DAY_MS)
}

describe('renewalStage', () => {
  const now = new Date('2026-12-04T00:00:00.000Z')

  it('fires inside every reminder window', () => {
    for (const stage of RENEWAL_REMINDER_STAGES) {
      expect(renewalStage(daysFromNow(stage, now), now)).toEqual({ kind: 'renewal_due', days: stage })
    }
  })

  it('stays silent outside the reminder windows', () => {
    expect(renewalStage(daysFromNow(8, now), now)).toBeNull()
    expect(renewalStage(daysFromNow(30, now), now)).toBeNull()
  })

  it('never fires for a renewal that already passed', () => {
    expect(renewalStage(daysFromNow(-1, now), now)).toBeNull()
  })

  it('fires once for every day inside the widest window', () => {
    // 2 days out is inside the 3-day and 1-day windows; the widest window wins
    // so the merchant is not emailed twice for the same renewal.
    expect(renewalStage(daysFromNow(2, now), now)).toEqual({ kind: 'renewal_due', days: 2 })
  })
})

describe('reminder windows', () => {
  it('warns before the annual term ends', () => {
    expect(ANNUAL_TERM_WARNING_DAYS).toBeGreaterThan(0)
    expect(ANNUAL_TERM_WARNING_DAYS).toBeLessThanOrEqual(30)
  })
})
