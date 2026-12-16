'use client'

import { Suspense, useState, useEffect } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { usePathname, useRouter } from 'next/navigation'
import { signOut, useSession } from 'next-auth/react'
import { shopifySessionFetch } from '@/lib/shopify-session-fetch'
import {
  LayoutDashboard,
  Megaphone,
  BarChart3,
  Settings,
  Plug,
  CreditCard,
  LogOut,
  Zap,
  Menu,
  X,
  Home,
  AlertTriangle,
  XCircle,
  BrainCircuit,
  ShoppingCart,
  Sparkles,
  ShieldCheck,
  Users,
} from 'lucide-react'
import StatusBadge from '@/components/dashboard/StatusBadge'
import { PAID_PLAN_IDS, FREE_CARTS_THRESHOLD } from '@/lib/plan-constants'
import { getShopifyEmbedParams } from '@/lib/shopify-embed'

function DashboardLayoutInner({
  children,
}: {
  children: React.ReactNode
}) {
  const pathname = usePathname()
  const router = useRouter()
  const { data: session, status } = useSession()
  const [sidebarOpen, setSidebarOpen] = useState(false)

  // Keep the Shopify embed context (?shop=…&host=…) on internal links so a
  // hard reload of any dashboard page is still recognised as an embedded
  // request — that is what makes the server render the App Bridge runtime.
  // Resolved after mount to keep server and client markup identical.
  const [embedParams, setEmbedParams] = useState<{ shop?: string; host?: string }>({})

  useEffect(() => {
    setEmbedParams(getShopifyEmbedParams())
  }, [])

  const [subStatus, setSubStatus] = useState<{
    isFree: boolean
    isExhausted: boolean
    isExpired: boolean
    renewalDueSoon: boolean
    daysRemaining: number | null
    cartsUsed: number
    cartsRemaining: number
  } | null>(null)
  const [subLoading, setSubLoading] = useState(true)

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login')
    }
  }, [status, router])

  useEffect(() => {
    if (status !== 'authenticated') return
    // The plan banner is billing state, so it is never served from the client
    // cache: a plan change must show up immediately, not 30 seconds later.
    const controller = new AbortController()
    shopifySessionFetch('/api/subscription', { signal: controller.signal })
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (!data?.subscription) {
          if (!controller.signal.aborted) setSubLoading(false)
          return
        }
        const sub = data.subscription
        const processed = data.store?.cartsProcessed ?? 0
        // Resolve legacy ids (starter → growth) so the banner agrees with the
        // server-side gate instead of a duplicated, drifty hardcode.
        const plan = typeof sub.plan === 'string'
          ? (sub.plan === 'starter' ? 'growth' : sub.plan)
          : 'free'
        const entitlement = sub.entitlement as
          | { isPaid?: boolean; isExpired?: boolean; renewalDueSoon?: boolean; daysRemaining?: number | null }
          | undefined
        const isFree = entitlement ? !entitlement.isPaid : !PAID_PLAN_IDS.includes(plan)
        setSubStatus({
          isFree,
          isExhausted: isFree && processed >= FREE_CARTS_THRESHOLD,
          isExpired: entitlement?.isExpired ?? false,
          renewalDueSoon: entitlement?.renewalDueSoon ?? false,
          daysRemaining: entitlement?.daysRemaining ?? null,
          cartsUsed: processed,
          cartsRemaining: Math.max(0, FREE_CARTS_THRESHOLD - processed),
        })
        if (!controller.signal.aborted) setSubLoading(false)
      })
      .catch(err => {
        if (err?.name === 'AbortError') return
        setSubLoading(false)
      })
    return () => controller.abort()
  }, [status])

  if (status === 'loading') {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-950 via-blue-950 to-slate-900 flex items-center justify-center">
        <div className="text-blue-300/60 text-sm">Loading...</div>
      </div>
    )
  }

  if (status === 'unauthenticated') {
    return null
  }

  const navigation = [
    { name: 'Overview', href: '/dashboard', icon: LayoutDashboard },
    { name: 'Campaigns', href: '/dashboard/campaigns', icon: Megaphone },
    { name: 'Bargain', href: '/dashboard/bargain', icon: Sparkles },
    { name: 'Carts', href: '/dashboard/carts', icon: ShoppingCart },
    { name: 'Recipients', href: '/dashboard/recipients', icon: Users },
    { name: 'AI Insights', href: '/dashboard/ai', icon: BrainCircuit },
    { name: 'Analytics', href: '/dashboard/analytics', icon: BarChart3 },
    { name: 'Integrations', href: '/dashboard/integrations', icon: Plug },
    { name: 'Data & Privacy', href: '/dashboard/data', icon: ShieldCheck },
    { name: 'Subscription', href: '/dashboard/subscription', icon: CreditCard },
    { name: 'Settings', href: '/dashboard/settings', icon: Settings },
  ]

  const closeSidebar = () => setSidebarOpen(false)

  const embedHref = (href: string) => {
    if (!embedParams.shop && !embedParams.host) return href
    const params = new URLSearchParams()
    if (embedParams.shop) params.set('shop', embedParams.shop)
    if (embedParams.host) params.set('host', embedParams.host)
    const qs = params.toString()
    return qs ? `${href}${href.includes('?') ? '&' : '?'}${qs}` : href
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-blue-950 to-slate-900">
      {/* Mobile sidebar backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-[55] lg:hidden"
          onClick={closeSidebar}
          role="presentation"
        />
      )}

      {/* Sidebar - hidden on mobile, shown on lg and up */}
      <aside className={`fixed inset-y-0 left-0 z-[60] w-72 sm:w-64 bg-slate-900/95 border-r border-blue-800/30 transform transition-transform duration-150 lg:translate-x-0 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex flex-col h-full">
          {/* Logo */}
          <div className="flex items-center justify-between h-14 sm:h-16 px-4 sm:px-6 border-b border-blue-800/30">
            <Link href={embedHref('/dashboard')} className="flex items-center space-x-2 group min-h-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 rounded" onClick={closeSidebar}>
              <Image
                src="/favicon-32x32.png"
                alt="CartGain"
                width={32}
                height={32}
                className="w-8 h-8 rounded-lg flex-shrink-0 group-hover:shadow-lg group-hover:shadow-primary-600/50 transition-all"
              />
              <span className="text-base sm:text-lg font-bold text-white group-hover:text-blue-200 transition truncate">CartGain</span>
            </Link>
            <button
              className="lg:hidden p-1 rounded-md hover:bg-slate-800/40 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
              onClick={closeSidebar}
              aria-label="Close sidebar"
            >
              <X className="w-5 h-5 sm:w-6 sm:h-6 text-blue-300" />
            </button>
          </div>

          {/* Navigation */}
          <nav className="flex-1 px-3 sm:px-4 py-4 sm:py-6 space-y-1 overflow-y-auto">
            {navigation.map((item) => {
              const isActive = pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href))
              return (
                <Link
                  key={item.name}
                  href={embedHref(item.href)}
                  onClick={closeSidebar}
                  className={`flex items-center px-3 sm:px-4 py-2.5 sm:py-3 text-xs sm:text-sm font-medium rounded-lg transition-colors duration-150 min-h-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 ${
                    isActive
                      ? 'bg-blue-900/40 text-blue-300 border border-blue-700/50 shadow-md'
                      : 'text-blue-200 hover:bg-slate-800/40 hover:border hover:border-blue-700/30 active:scale-95'
                  }`}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <item.icon className={`w-4 h-4 sm:w-5 sm:h-5 mr-3 flex-shrink-0 ${isActive ? 'text-blue-400' : 'text-blue-400/60'}`} />
                  <span className="truncate">{item.name}</span>
                </Link>
              )
            })}
          </nav>

          {/* User section */}
          <div className="p-3 sm:p-4 border-t border-blue-800/30 space-y-2">
            <Link
              href="/"
              className="flex items-center px-3 sm:px-4 py-2.5 sm:py-3 text-xs sm:text-sm font-medium text-blue-200 rounded-lg hover:bg-slate-800/40 transition-all min-h-10 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
              onClick={closeSidebar}
            >
              <Home className="w-4 h-4 sm:w-5 sm:h-5 mr-3 flex-shrink-0 text-blue-400/60" />
              <span className="truncate">Back to Home</span>
            </Link>
            <button
              onClick={async () => {
                // In Shopify iframe, redirect window.top after sign-out so Shopify
                // doesn't intercept the navigation and show its own popup.
                const isInIframe = typeof window !== 'undefined' && window !== window.top
                if (isInIframe && window.top) {
                  await signOut({ redirect: false })
                  window.top.location.href = `${window.location.origin}/`
                } else {
                  signOut({ callbackUrl: '/' })
                }
              }}
              className="w-full flex items-center px-3 sm:px-4 py-2.5 sm:py-3 text-xs sm:text-sm font-medium text-blue-200 rounded-lg hover:bg-red-900/20 hover:text-red-300 transition-all min-h-10 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
            >
              <LogOut className="w-4 h-4 sm:w-5 sm:h-5 mr-3 flex-shrink-0" />
              <span className="truncate">Sign Out</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main content area */}
      <div className="lg:pl-64">
        {/* Top bar - sticky */}
        <header className="sticky top-0 z-30 h-14 sm:h-16 bg-slate-900/80 backdrop-blur-lg border-b border-blue-800/30 flex items-center justify-between px-4 sm:px-6 lg:px-8">
          {/* Mobile menu button */}
          <button
            className="lg:hidden p-2 rounded-md hover:bg-slate-800/40 transition"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open menu"
          >
            <Menu className="w-5 h-5 text-blue-300" />
          </button>
          
          {/* Spacer for desktop */}
          <div className="hidden lg:block flex-1" />
          
          {/* Status indicator */}
          <StatusBadge />
        </header>

        {/* Subscription banner */}
        {!subLoading && subStatus?.isExpired && (
          <div className="mx-3 sm:mx-4 md:mx-6 lg:mx-8 mt-3 sm:mt-4 md:mt-6 lg:mt-8">
            <div className="bg-red-900/30 border border-red-500/40 rounded-xl p-4 backdrop-blur-sm flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-4">
              <div className="flex min-w-0 items-start space-x-3">
                <XCircle className="w-5 h-5 text-red-400 mt-0.5 flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-red-200">Your paid plan has expired</p>
                  <p className="text-xs text-blue-300/70 mt-0.5">Paid features are paused. Renew now to restore your plan and usage limits.</p>
                </div>
              </div>
              <Link
                href={embedHref('/dashboard/subscription')}
                className="w-full px-4 py-2 rounded-lg text-center text-xs font-medium sm:w-auto sm:whitespace-nowrap bg-gradient-to-r from-red-500 to-orange-500 text-white hover:shadow-lg hover:shadow-red-500/50 transition-all flex-shrink-0"
              >
                Renew Now
              </Link>
            </div>
          </div>
        )}

        {!subLoading && subStatus && !subStatus.isExpired && subStatus.renewalDueSoon && !subStatus.isFree && (
          <div className="mx-3 sm:mx-4 md:mx-6 lg:mx-8 mt-3 sm:mt-4 md:mt-6 lg:mt-8">
            <div className="bg-amber-900/20 border border-amber-500/30 rounded-xl p-4 backdrop-blur-sm flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-4">
              <div className="flex min-w-0 items-start space-x-3">
                <AlertTriangle className="w-5 h-5 text-amber-400 mt-0.5 flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-amber-200">
                    Renewal due{subStatus.daysRemaining != null ? ` in ${subStatus.daysRemaining} day${subStatus.daysRemaining === 1 ? '' : 's'}` : ' soon'}
                  </p>
                  <p className="text-xs text-blue-300/70 mt-0.5">Your subscription renews automatically. Review your plan before the renewal date.</p>
                </div>
              </div>
              <Link
                href={embedHref('/dashboard/subscription')}
                className="w-full px-4 py-2 rounded-lg text-center text-xs font-medium sm:w-auto sm:whitespace-nowrap bg-gradient-to-r from-amber-500 to-orange-500 text-white hover:shadow-lg hover:shadow-amber-500/50 transition-all flex-shrink-0"
              >
                Manage Plan
              </Link>
            </div>
          </div>
        )}

        {!subLoading && subStatus?.isExhausted && !subStatus.isExpired && (
          <div className="mx-3 sm:mx-4 md:mx-6 lg:mx-8 mt-3 sm:mt-4 md:mt-6 lg:mt-8">
            <div className="bg-red-900/30 border border-red-500/40 rounded-xl p-4 backdrop-blur-sm flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-4">
              <div className="flex min-w-0 items-start space-x-3">
                <XCircle className="w-5 h-5 text-red-400 mt-0.5 flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-red-200">Free trial exhausted</p>
                  <p className="text-xs text-blue-300/70 mt-0.5">Cart recovery has been paused. Choose a plan to continue recovering abandoned carts.</p>
                </div>
              </div>
              <Link
                href={embedHref('/dashboard/subscription')}
                className="w-full px-4 py-2 rounded-lg text-center text-xs font-medium sm:w-auto sm:whitespace-nowrap bg-gradient-to-r from-red-500 to-orange-500 text-white hover:shadow-lg hover:shadow-red-500/50 transition-all flex-shrink-0"
              >
                Upgrade Now
              </Link>
            </div>
          </div>
        )}

        {!subLoading && subStatus && !subStatus.isExpired && !subStatus.isExhausted && subStatus.isFree && subStatus.cartsUsed > 0 && (
          <div className="mx-3 sm:mx-4 md:mx-6 lg:mx-8 mt-3 sm:mt-4 md:mt-6 lg:mt-8">
            <div className="bg-amber-900/20 border border-amber-500/30 rounded-xl p-4 backdrop-blur-sm flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-4">
              <div className="flex min-w-0 items-start space-x-3">
                <AlertTriangle className="w-5 h-5 text-amber-400 mt-0.5 flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-amber-200">Free trial — {subStatus.cartsRemaining} of 50 carts remaining</p>
                  <p className="text-xs text-blue-300/70 mt-0.5">Upgrade to a paid plan to unlock unlimited cart recovery.</p>
                </div>
              </div>
              <Link
                href={embedHref('/dashboard/subscription')}
                className="w-full px-4 py-2 rounded-lg text-center text-xs font-medium sm:w-auto sm:whitespace-nowrap bg-gradient-to-r from-amber-500 to-orange-500 text-white hover:shadow-lg hover:shadow-amber-500/50 transition-all flex-shrink-0"
              >
                View Plans
              </Link>
            </div>
          </div>
        )}

        {/* Page content - with responsive padding */}
        <main className="p-3 sm:p-4 md:p-6 lg:p-8 min-h-[calc(100vh-3.5rem)] sm:min-h-[calc(100vh-4rem)] pb-24 lg:pb-8">
          {children}
        </main>

        {/* Mobile Bottom Navigation */}
        <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-slate-900/95 backdrop-blur-sm border-t border-blue-800/40" style={{paddingBottom:'env(safe-area-inset-bottom)'}}>
          <div className="grid grid-cols-6 gap-1 px-1 py-1">
            {[
              { name: 'Home', href: '/dashboard', icon: LayoutDashboard },
              { name: 'Campaigns', href: '/dashboard/campaigns', icon: Megaphone },
              { name: 'Bargain', href: '/dashboard/bargain', icon: Sparkles },
              { name: 'Carts', href: '/dashboard/carts', icon: ShoppingCart },
              { name: 'Recipients', href: '/dashboard/recipients', icon: Users },
              { name: 'More', href: '#more', icon: Menu },
            ].map((item) => {
              if (item.name === 'More') {
                return (
                  <button key={item.name} onClick={() => setSidebarOpen(true)} className="flex flex-col items-center justify-center py-1.5 px-1 min-h-[56px] text-blue-300/70 hover:text-blue-300 active:scale-95 transition-all" aria-label="Open menu">
                    <item.icon className="w-5 h-5 mb-0.5" />
                    <span className="text-[10px] font-medium truncate max-w-full">{item.name}</span>
                  </button>
                )
              }
              const isActive = pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href))
              return (
                <Link key={item.name} href={embedHref(item.href)} className={"flex flex-col items-center justify-center py-1.5 px-1 min-h-[56px] transition-all active:scale-95 " + (isActive ? 'text-blue-400' : 'text-blue-300/70 hover:text-blue-300')}>
                  <item.icon className="w-5 h-5 mb-0.5" />
                  <span className="text-[10px] font-medium truncate max-w-full">{item.name}</span>
                </Link>
              )
            })}
          </div>
        </nav>
      </div>
    </div>
  )
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-gradient-to-br from-slate-950 via-blue-950 to-slate-900 flex items-center justify-center">
        <div className="text-blue-300/60 text-sm">Loading...</div>
      </div>
    }>
      <DashboardLayoutInner>{children}</DashboardLayoutInner>
    </Suspense>
  )
}
