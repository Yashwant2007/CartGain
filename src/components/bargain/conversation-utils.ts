'use client'

import { useCallback, useEffect, useRef, useState, type RefObject, type UIEvent } from 'react'

export const TICK_MS = 50
export const THINKING_DELAY_MS = 0
export const REQUEST_TIMEOUT_MS = 12_000
export function minThinkingMs(reply: string): number {
  return Math.min(30, Math.max(0, Math.round(reply.length * 0.15)))
}
export function wait(ms: number): Promise<void> {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms))
}

export function createConversationId(prefix = 'cg'): string {
  const uuid = globalThis.crypto?.randomUUID?.()
  return `${prefix}-${uuid ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`}`
}

export type ConversationAutoScrollOptions = {
  scrollRef: RefObject<HTMLElement | null>
  messageCount: number
  activityKey?: unknown
  threshold?: number
  suppressMs?: number
}

export function useConversationAutoScroll({
  scrollRef,
  messageCount,
  threshold = 80,
}: ConversationAutoScrollOptions) {
  const [atBottom, setAtBottom] = useState(true)
  const [unread, setUnread] = useState(0)
  const atBottomRef = useRef(true)
  const forcedRef = useRef(false)
  const lastCountRef = useRef(0)

  const scrollToLatest = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    atBottomRef.current = true
    setAtBottom(true)
    setUnread(0)
  }, [scrollRef])

  const jumpToLatest = useCallback(() => {
    forcedRef.current = true
    const frame = requestAnimationFrame(scrollToLatest)
    return () => cancelAnimationFrame(frame)
  }, [scrollToLatest])

  const noteSent = useCallback(() => {
    forcedRef.current = true
    const frame = requestAnimationFrame(scrollToLatest)
    return () => cancelAnimationFrame(frame)
  }, [scrollToLatest])

  const handleScroll = useCallback((event: UIEvent<HTMLElement>) => {
    const el = event.currentTarget
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < threshold
    atBottomRef.current = nearBottom
    setAtBottom(nearBottom)
    if (nearBottom) setUnread(0)
  }, [threshold])

  useEffect(() => {
    const added = Math.max(0, messageCount - lastCountRef.current)
    lastCountRef.current = messageCount
    const forced = forcedRef.current
    if (forced || (added > 0 && atBottomRef.current)) {
      forcedRef.current = false
      const frame = requestAnimationFrame(scrollToLatest)
      return () => cancelAnimationFrame(frame)
    }
    if (added > 0) setUnread((count) => count + added)
  }, [messageCount, scrollToLatest])

  return { atBottom, unread, handleScroll, noteSent, jumpToLatest }
}

export function useCompactChatLayout(): boolean {
  const [compact, setCompact] = useState(false)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const query = window.matchMedia('(max-width: 480px), (pointer: coarse)')
    const update = () => setCompact(query.matches)
    update()
    query.addEventListener?.('change', update)
    return () => query.removeEventListener?.('change', update)
  }, [])
  return compact
}

export type VisualViewportMetrics = {
  height: number | null
  keyboardOpen: boolean
  inset: number
}

export function useVisualViewportMetrics(): VisualViewportMetrics {
  const [metrics, setMetrics] = useState<VisualViewportMetrics>({ height: null, keyboardOpen: false, inset: 0 })
  useEffect(() => {
    const viewport = typeof window === 'undefined' ? null : window.visualViewport
    if (!viewport) return
    const update = () => {
      const height = Math.round(viewport.height)
      const keyboardHeight = window.innerHeight - viewport.height
      const next: VisualViewportMetrics = {
        height,
        keyboardOpen: keyboardHeight > 120,
        inset: Math.max(0, Math.round(keyboardHeight - viewport.offsetTop)),
      }
      setMetrics((prev) =>
        prev.height === next.height && prev.keyboardOpen === next.keyboardOpen && prev.inset === next.inset
          ? prev
          : next,
      )
    }
    update()
    viewport.addEventListener?.('resize', update)
    viewport.addEventListener?.('scroll', update)
    return () => {
      viewport.removeEventListener?.('resize', update)
      viewport.removeEventListener?.('scroll', update)
    }
  }, [])
  return metrics
}
