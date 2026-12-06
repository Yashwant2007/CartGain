'use client'

import { useState } from 'react'
import { Bell, CheckCircle2, Loader2, User, Phone, Mail } from 'lucide-react'

type ReminderOptInWidgetProps = {
  shop: string
  cartToken?: string
  storeName?: string
  defaultName?: string
  defaultPhone?: string
  defaultEmail?: string
}

export default function ReminderOptInWidget({
  shop,
  cartToken,
  storeName = 'this store',
  defaultName,
  defaultPhone,
  defaultEmail,
}: ReminderOptInWidgetProps) {
  const [name, setName] = useState(defaultName || '')
  const [email, setEmail] = useState(defaultEmail || '')
  const [phone, setPhone] = useState(defaultPhone || '')
  const [consentEmail, setConsentEmail] = useState(false)
  const [consentWhatsApp, setConsentWhatsApp] = useState(false)
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const [errorMsg, setErrorMsg] = useState('')
  const [channels, setChannels] = useState<{ email: boolean; whatsapp: boolean }>({
    email: false,
    whatsapp: false,
  })

  const hasContact = Boolean(email.trim() || phone.trim())
  const hasConsent = consentEmail || consentWhatsApp
  const canSend = hasContact && hasConsent && status !== 'sending'

  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!canSend) return
    setStatus('sending')
    setErrorMsg('')
    try {
      const res = await fetch('/api/recovery/reminder-set', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shop,
          cartToken: cartToken || undefined,
          email: email.trim() || undefined,
          phone: phone.trim() || undefined,
          name: name.trim() || undefined,
          consentEmail,
          consentWhatsApp,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        setChannels({
          email: data.emailSent === true,
          whatsapp: data.whatsappSent === true,
        })
        // The preference was saved even when the immediate send could not
        // happen — the shopper still gets the scheduled reminder.
        setStatus('sent')
      } else {
        setStatus('error')
        setErrorMsg(data.message || 'Could not send the reminder. Please try again.')
      }
    } catch {
      setStatus('error')
      setErrorMsg('Could not send the reminder. Please try again.')
    }
  }

  if (status === 'sent') {
    return (
      <div className="flex flex-col items-center justify-center text-center py-8" role="status" aria-live="polite">
        <div className="w-12 h-12 rounded-full bg-green-500/20 flex items-center justify-center mb-4">
          <CheckCircle2 className="w-6 h-6 text-green-500" />
        </div>
        <h3 className="text-xl font-semibold text-white mb-2">Your reminder is on its way</h3>
        <p className="text-blue-300/70 text-sm mb-6 max-w-md">
          {channels.email && channels.whatsapp
            ? 'We sent your cart reminder by email and WhatsApp.'
            : channels.whatsapp
              ? 'We sent your cart reminder on WhatsApp.'
              : channels.email
                ? 'We sent your cart reminder by email.'
                : `We saved your preference and will message you about your cart at ${storeName}.`}
        </p>
        <p className="text-blue-300/70 text-sm mb-6 max-w-md">
          You can stop these messages at any time using the unsubscribe link in any email or WhatsApp message we send.
        </p>
        <button
          type="button"
          onClick={() => setStatus('idle')}
          className="text-xs text-blue-400 hover:text-blue-300 underline underline-offset-4"
        >
          Edit details
        </button>
      </div>
    )
  }

  return (
    <form onSubmit={handleSend} className="space-y-4 max-w-md mx-auto">
      <div className="flex flex-col items-center text-center mb-6">
        <div className="w-10 h-10 rounded-xl bg-blue-500/20 flex items-center justify-center mb-3">
          <Bell className="w-5 h-5 text-blue-400" />
        </div>
        <h2 className="text-xl font-bold text-white">Get a reminder about your cart</h2>
        <p className="text-blue-300/70 text-sm mt-2">
          Leave your details and we&rsquo;ll send it to you right away - you can name your price or check out straight
          from the message.
        </p>
      </div>

      <div className="space-y-3">
        <label className="flex flex-col gap-1.5 text-sm text-blue-300/80 font-medium">
          <span className="flex items-center gap-2">
            <User className="w-4 h-4" />
            Full name
          </span>
          <input
            id="reminder-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Priya Sharma"
            className="w-full px-4 py-3 rounded-xl bg-slate-700/50 border border-blue-700/30 text-white placeholder-blue-500/40 focus:ring-2 focus:ring-blue-400 outline-none transition-all disabled:opacity-50"
            disabled={status === 'sending'}
          />
        </label>

        <label className="flex flex-col gap-1.5 text-sm text-blue-300/80 font-medium">
          <span className="flex items-center gap-2">
            <Mail className="w-4 h-4" />
            Email address <span className="text-blue-500/60 text-xs">(optional)</span>
          </span>
          <input
            id="reminder-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="w-full px-4 py-3 rounded-xl bg-slate-700/50 border border-blue-700/30 text-white placeholder-blue-500/40 focus:ring-2 focus:ring-blue-400 outline-none transition-all disabled:opacity-50"
            disabled={status === 'sending'}
          />
        </label>

        <label className="flex flex-col gap-1.5 text-sm text-blue-300/80 font-medium">
          <span className="flex items-center gap-2">
            <Phone className="w-4 h-4" />
            WhatsApp number <span className="text-blue-500/60 text-xs">(optional)</span>
          </span>
          <input
            id="reminder-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+91 99999 99999"
            className="w-full px-4 py-3 rounded-xl bg-slate-700/50 border border-blue-700/30 text-white placeholder-blue-500/40 focus:ring-2 focus:ring-blue-400 outline-none transition-all disabled:opacity-50"
            disabled={status === 'sending'}
          />
        </label>

        <label className="flex items-center gap-3 cursor-pointer select-none group">
          <input
            type="checkbox"
            checked={consentEmail}
            onChange={(e) => setConsentEmail(e.target.checked)}
            disabled={status === 'sending'}
            className="w-5 h-5 rounded border-blue-500 bg-slate-700/50 text-blue-500 focus:ring-blue-400 accent-blue-500"
          />
          <span className="text-sm text-blue-300/90 group-hover:text-blue-300 transition-colors">
            Yes, send me email reminders for this cart
          </span>
        </label>

        <label className="flex items-center gap-3 cursor-pointer select-none group">
          <input
            type="checkbox"
            checked={consentWhatsApp}
            onChange={(e) => setConsentWhatsApp(e.target.checked)}
            disabled={status === 'sending'}
            className="w-5 h-5 rounded border-blue-500 bg-slate-700/50 text-blue-500 focus:ring-blue-400 accent-blue-500"
          />
          <span className="text-sm text-blue-300/90 group-hover:text-blue-300 transition-colors">
            Yes, send me WhatsApp reminders for this cart
          </span>
        </label>

        {errorMsg && (
          <p className="text-sm text-red-400" role="alert">
            {errorMsg}
          </p>
        )}
      </div>

      <button
        type="submit"
        disabled={!canSend}
        className="w-full py-4 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-500 text-white font-semibold disabled:opacity-50 disabled:cursor-not-allowed transition-all hover:shadow-lg hover:shadow-cyan-500/50 active:scale-95 flex items-center justify-center gap-2"
      >
        {status === 'sending' ? (
          <>
            <Loader2 className="w-5 h-5 animate-spin" />
            Sending…
          </>
        ) : (
          'Send my reminder'
        )}
      </button>

      <p className="text-xs text-blue-400/60 text-center">
        You can stop these messages at any time - every email and WhatsApp message includes an unsubscribe link, or just
        reply STOP.
      </p>
    </form>
  )
}
