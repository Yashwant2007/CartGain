import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/db'

export const dynamic = 'force-dynamic'

async function resolveStore(userId: string, storeId: string | null) {
  if (!storeId) return null
  return prisma.store.findFirst({ where: { id: storeId, userId }, select: { id: true } })
}

/**
 * GET /api/merchant/products?storeId=...
 *
 * Returns all products for the store with their per-product FAQ and
 * approved selling points, so the dashboard can render the management form.
 */
export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 })
  }

  const storeId = request.nextUrl.searchParams.get('storeId')
  const store = await resolveStore(session.user.id, storeId)
  if (!store) {
    return NextResponse.json({ message: 'Store not found' }, { status: 404 })
  }

  // Load store-level config for defaults
  const configRow = await prisma.bargainConfig.findUnique({
    where: { storeId: store.id },
    select: {
      approvedSellingPoints: true,
      disallowedClaims: true,
      merchantFaq: true,
    },
  })

  // Load all products with their per-product settings
  const products = await prisma.bargainProduct.findMany({
    where: { storeId: store.id },
    select: {
      id: true,
      shopifyProductId: true,
      productTitle: true,
      minPrice: true,
      maxDiscountPercent: true,
      isBargainable: true,
      approvedSellingPoints: true,
      disallowedClaims: true,
      merchantFaq: true,
      createdAt: true,
    },
    orderBy: { productTitle: 'asc' },
  })

  // Format FAQ for display
  const formattedProducts = products.map((product) => ({
    id: product.id,
    shopifyProductId: product.shopifyProductId,
    productTitle: product.productTitle,
    minPrice: product.minPrice,
    maxDiscountPercent: product.maxDiscountPercent,
    isBargainable: product.isBargainable,
    // Per-product settings (may be empty arrays/defaults)
    approvedSellingPoints: product.approvedSellingPoints || [],
    disallowedClaims: product.disallowedClaims || [],
      merchantFaq: product.merchantFaq
      ? JSON.parse(product.merchantFaq as string).map((f: { question?: string; answer?: string }) => ({
          question: f.question || '',
          answer: f.answer || '',
        }))
      : [],
    // Store-level defaults for display
    storeDefaults: {
      approvedSellingPoints: configRow?.approvedSellingPoints || [],
      disallowedClaims: configRow?.disallowedClaims || [],
      merchantFaq: configRow?.merchantFaq != null
      ? JSON.parse(configRow.merchantFaq as string).map((f: { question?: string; answer?: string }) => ({
          question: f.question || '',
          answer: f.answer || '',
        }))
      : null,
    },
  }))

  return NextResponse.json({ products: formattedProducts })
}

/**
 * PUT /api/merchant/products?storeId=...
 *
 * Saves per-product FAQ and approved selling points for a specific product.
 * The data is stored in the BargainProduct model and merged with store-level
 * config when building the AI prompt.
 */
export async function PUT(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 })
  }

  const storeId = request.nextUrl.searchParams.get('storeId')
  const store = await resolveStore(session.user.id, storeId)
  if (!store) {
    return NextResponse.json({ message: 'Store not found' }, { status: 404 })
  }

  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ message: 'Invalid request' }, { status: 400 })
  }

  const { productId, approvedSellingPoints, disallowedClaims, merchantFaq } = body

  if (!productId) {
    return NextResponse.json({ message: 'Product ID is required' }, { status: 400 })
  }

  // Validate product belongs to this store
  const product = await prisma.bargainProduct.findUnique({
    where: { id: productId },
    select: { id: true, storeId: true },
  })

  if (!product || product.storeId !== store.id) {
    return NextResponse.json({ message: 'Product not found' }, { status: 404 })
  }

  // Save per-product settings
  const updated = await prisma.bargainProduct.update({
    where: { id: productId },
    data: {
      approvedSellingPoints: approvedSellingPoints || [],
      disallowedClaims: disallowedClaims || [],
      merchantFaq: merchantFaq != null ? JSON.stringify(merchantFaq as any) : undefined,
    },
  })

  // Log the update
  console.info('[merchant-products] per-product settings updated', {
    storeId: store.id,
    productId: product.id,
    approvedSellingPointsCount: (approvedSellingPoints || []).length,
    disallowedClaimsCount: (disallowedClaims || []).length,
    faqEntries: (merchantFaq || []).length,
    userId: session.user.id,
  })

  return NextResponse.json({
    success: true,
    productId: updated.id,
    approvedSellingPoints: updated.approvedSellingPoints,
    disallowedClaims: updated.disallowedClaims,
    merchantFaq: updated.merchantFaq,
  })
}

/**
 * POST /api/merchant/products?storeId=...
 *
 * Creates a new product entry in BargainProduct for a given Shopify product ID.
 * This is useful when a merchant adds a new product to their store and wants
 * to configure per-product FAQ and approved selling points.
 */
export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 })
  }

  const storeId = request.nextUrl.searchParams.get('storeId')
  const store = await resolveStore(session.user.id, storeId)
  if (!store) {
    return NextResponse.json({ message: 'Store not found' }, { status: 404 })
  }

  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ message: 'Invalid request' }, { status: 400 })
  }

  const { shopifyProductId, productTitle } = body

  if (!shopifyProductId) {
    return NextResponse.json({ message: 'Shopify product ID is required' }, { status: 400 })
  }

// Check if product already exists
  const existing = (await prisma.bargainProduct.findFirst({
    where: { shopifyProductId: shopifyProductId as string, storeId: store.id },
  })) as any

  if (existing) {
    return NextResponse.json({ message: 'Product already exists' }, { status: 409 })
  }

  // Create new product entry with default empty settings
  const created = await prisma.bargainProduct.create({
    data: {
      storeId: storeId !,
      shopifyProductId: shopifyProductId as string,
      productTitle: productTitle || 'Unknown Product',
      approvedSellingPoints: [],
      disallowedClaims: [],
      merchantFaq: '[]',
    },
  })

  console.info('[merchant-products] new product created', {
    storeId: store.id,
    productId: created.id,
    shopifyProductId: created.shopifyProductId,
    productTitle: created.productTitle,
    userId: session.user.id,
  })

  return NextResponse.json({
    success: true,
    productId: created.id,
    shopifyProductId: created.shopifyProductId,
    productTitle: created.productTitle,
  })
}