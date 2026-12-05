/**
 * Client-side cache for dashboard API responses.
 *
 * Provides a short-lived in-memory cache so that navigating between dashboard
 * tabs is instant — cached data is shown immediately while a fresh fetch runs
 * in the background (stale-while-revalidate pattern).
 *
 * Default TTL is 30 seconds. Use setCached() with a custom ttlMs for data that
 * changes more or less frequently.
 */

interface CacheEntry<T> {
  data: T
  expiry: number
}

const cache = new Map<string, CacheEntry<any>>()

// Default TTL: 30 seconds. Dashboard data doesn't change that fast, and
// merchants care more about instant tab switches than real-time freshness.
const DEFAULT_TTL_MS = 30 * 1000

export function getCached<T>(key: string): T | null {
  const entry = cache.get(key)
  if (!entry || Date.now() > entry.expiry) {
    cache.delete(key)
    return null
  }
  return entry.data as T
}

export function setCached<T>(key: string, data: T, ttlMs: number = DEFAULT_TTL_MS) {
  cache.set(key, { data, expiry: Date.now() + ttlMs })
}

export function clearCached(key: string) {
  cache.delete(key)
}

export function clearAllCached() {
  cache.clear()
}

/**
 * Key builder for API cache keys. Includes storeId when provided so data is
 * scoped per store.
 */
export function cacheKey(path: string, storeId?: string | null) {
  if (!storeId) return `api:${path}`
  // The caller may already have put the store id in the query string.
  if (path.includes('storeId=')) return `api:${path}`
  return `api:${path}${path.includes('?') ? '&' : '?'}storeId=${storeId}`
}