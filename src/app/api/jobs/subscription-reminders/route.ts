import { NextRequest, NextResponse } from 'next/server'
import { processSubscriptionReminders } from '@/lib/jobs/processSubscriptionReminders'
import { sendAlertOnError } from '@/lib/alerter'
import { requireJobAuth } from '@/lib/job-auth'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: NextRequest) {
  const authError = await requireJobAuth(request)
  if (authError) return authError

  try {
    const result = await processSubscriptionReminders()
    return NextResponse.json({
      message: 'Subscription reminders processed',
      status: 'processed',
      result,
    })
  } catch (error) {
    console.error('Subscription reminder cron error:', error)
    sendAlertOnError('Subscription reminder cron', error).catch(() => {})
    return NextResponse.json(
      { message: 'Something went wrong' },
      { status: 500 },
    )
  }
}

export async function POST(request: NextRequest) {
  return GET(request)
}
