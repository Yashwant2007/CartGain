// The selling bridge.
//
// The storefront shopkeeper used to answer a greeting, a joke or a "convince
// me" with a canned template that mentioned nothing about the product. This
// module builds a SMALL, bounded, server-derived block that ties three things
// together for the model:
//
//   1. what the shopper actually said they need (their own words),
//   2. the verified product anchors (catalog facts + merchant-approved points),
//   3. how to serve that need - one concrete benefit, then ONE next step.
//
// Everything in the block comes from the verified ProductContext or from the
// shopper's own message. Nothing is invented, and the block never contains the
// hidden floor, the attempt budget or any internal rule.

import type { ProductContext } from './product-context'

export interface SellingBridgeInput {
  product?: ProductContext | null
  productTitle?: string | null
  /** The shopper's own words about what they need ("for oily skin"). */
  need?: string | null
  persona?: string | null
  liveTurnMode?: string | null
}

const MAX_BRIDGE_CHARS = 700
const MAX_ANCHOR_CHARS = 110
const MAX_TITLE_CHARS = 80
const MAX_NEED_CHARS = 90

function clean(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.replace(/\s+/g, ' ').trim()
  if (!trimmed) return null
  return trimmed.length > max ? `${trimmed.slice(0, max).trimEnd()}…` : trimmed
}

function listOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((entry): entry is string => typeof entry === 'string')
  if (typeof value === 'string' && value.trim()) return [value]
  return []
}

/**
 * The verified anchors the shopkeeper is allowed to sell with, most
 * persuasive first: the merchant's own approved selling points, then the
 * catalog identity, then a real compare-at saving.
 */
export function sellingBridgeAnchors(product?: ProductContext | null): string[] {
  if (!product || product.fetchFailed) return []
  const anchors: string[] = []
  const seen = new Set<string>()

  const push = (value: string | null) => {
    if (!value) return
    const key = value.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    anchors.push(value)
  }

  for (const point of listOf(product.merchantApprovedSellingPoints)) {
    push(clean(point, MAX_ANCHOR_CHARS))
  }
  const type = clean(product.productType, 60)
  const vendor = clean(product.vendor, 60)
  if (type && vendor) push(`${type} by ${vendor}`)
  else push(type ?? vendor)
  const tags = listOf(product.tags).map((tag) => clean(tag, 40)).filter((tag): tag is string => !!tag).slice(0, 3)
  if (tags.length > 0) push(tags.join(', '))
  if (product.compareAtPrice != null && product.compareAtPrice > product.price && product.price > 0) {
    push(`normally ${product.currency} ${product.compareAtPrice.toFixed(0)}, now ${product.currency} ${product.price.toFixed(0)}`)
  }

  return anchors.slice(0, 3)
}

/**
 * Build the bounded selling bridge. Returns '' when there is nothing verified
 * to sell, so the caller never pushes an empty block into the prompt.
 */
export function buildSellingBridge(input: SellingBridgeInput): string {
  const product = input.product ?? null
  const title = clean(product?.title || input.productTitle, MAX_TITLE_CHARS)
  const need = clean(input.need, MAX_NEED_CHARS)
  const anchors = sellingBridgeAnchors(product)

  if (!title && anchors.length === 0) {
    return [
      'SELLING BRIDGE (internal): No verified product facts are available for this item yet.',
      'Ask ONE short question about what the shopper needs (use, size, budget or delivery), then answer from the store page.',
      'Never invent a spec, benefit, review, popularity or scarcity to fill the gap.',
    ].join(' ')
  }

  const lines: string[] = ['SELLING BRIDGE (internal; use it on every turn):']
  if (need) {
    lines.push(`- Shopper need (their own words): ${need}.`)
  }
  lines.push(`- Product: ${title ?? 'this item'}.`)
  lines.push(
    anchors.length > 0
      ? `- Verified anchors you may sell with: ${anchors.join('; ')}.`
      : '- Verified anchors: none verified yet - do not describe features you have not been told about.',
  )
  lines.push(
    '- Sell it like a shopkeeper: connect ONE anchor to the shopper\'s need in plain words (no jargon, no filler, no catalogue dump), then ask ONE question that moves the deal forward (fit, use case, budget or delivery).',
  )
  lines.push(
    '- Never invent: no specs, reviews, popularity, scarcity, competitor prices or discounts you were not told about. If nothing fits, ask one clarifying question instead of guessing.',
  )

  const block = lines.join(' ')
  return block.length > MAX_BRIDGE_CHARS ? `${block.slice(0, MAX_BRIDGE_CHARS).trimEnd()}…` : block
}
