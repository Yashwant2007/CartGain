'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { shopifySessionFetch } from '@/lib/shopify-session-fetch'
import { cacheKey, clearCached, getCached, setCached } from '@/lib/dashboard-cache'

/**
 * Hook that fetches data via shopifySessionFetch with client-side caching.
 *
 * - On first call: fetches from the network, caches the result, and persists
 *   it for 30 seconds.
 *   On subsequent calls with the same key: returns cached data immediately,
 *     then refetches in the background (stale-while-revalidate pattern).
 *
 * Perfect for dashboard tab switching — cached data shows instantly while
 * fresh data loads in the background.
 *
 * @param url - The API URL to fetch
 * @param storeId - Store ID for cache scoping (optional)
 * @param ttlMs - Cache TTL in milliseconds (default 30s)
 * @returns { data, loading, error, refetch }
 */
export function useCachedShopifyFetch(
  url: string | null,
  storeId?: string | null,
  ttlMs: number = 30 * 1000,
) {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string | null>(null)
  const mountedRef = useRef(true)

  const fetchData = useCallback(
    async (useCache: boolean = true) => {
      if (!url) {
        setData(null)
        setLoading(false)
        setError(null)
        return
      }

      const key = cacheKey(url, storeId)

      // Try cache first for instant display
      if (useCache) {
        const cached = getCached<any>(key)
        if (cached !== null && mountedRef.current) {
          setData(cached)
          setLoading(false)
        }
      }

      // Fetch fresh data in background
      try {
        const res = await shopifySessionFetch(url)
        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          throw new Error(body.message || `Status ${res.status}`)
        }
        const json = await res.json()

        if (!mountedRef.current) return

        // Cache the result
        setCached(key, json, ttlMs)
        setData(json)
        setError(null)
        setLoading(false)
      } catch (err: any) {
        if (!mountedRef.current) return
        // If we had cached data, keep showing it and just log the error
        if (getCached(key) !== null) {
          setError(err instanceof Error ? err.message : 'Network error')
        } else {
          setError(err instanceof Error ? err.message : 'Network error')
          setLoading(false)
        }
      }
    },
    [url, storeId, ttlMs],
  )

  useEffect(() => {
    mountedRef.current = true
    setLoading(true)
    fetchData(true)

    return () => {
      mountedRef.current = false
    }
  }, [url, storeId, ttlMs, fetchData])

  const refetch = useCallback(() => {
    return fetchData(true)
  }, [fetchData])

  return { data, loading, error, refetch }
}
