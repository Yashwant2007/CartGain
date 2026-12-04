import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/db'

interface ProductCard {
  id: string
  shopifyProductId: string
  productTitle: string | null
  minPrice: number | null
  maxDiscountPercent: number | null
  isBargainable: boolean
}

export const dynamic = 'force-dynamic'

export default async function MerchantProductsPage() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return (
      <div className="min-h-screen bg-background/80 flex items-center justify-center">
        <div className="text-sm text-muted-foreground">Please sign in to manage product knowledge.</div>
      </div>
    )
  }

  const store = await prisma.store.findFirst({
    where: { userId: session.user.id },
    orderBy: { createdAt: 'asc' },
  })

  if (!store) {
    return (
      <div className="min-h-screen bg-background/80 flex items-center justify-center">
        <div className="text-sm text-muted-foreground">No store connected. Connect a store in Integrations first.</div>
      </div>
    )
  }

  const rows = await prisma.bargainProduct.findMany({
    where: { storeId: store.id },
    select: {
      id: true,
      shopifyProductId: true,
      productTitle: true,
      minPrice: true,
      maxDiscountPercent: true,
      isBargainable: true,
    },
    orderBy: { productTitle: 'asc' },
  })

  const products: ProductCard[] = rows.map((row) => ({
    id: row.id,
    shopifyProductId: row.shopifyProductId,
    productTitle: row.productTitle,
    minPrice: row.minPrice,
    maxDiscountPercent: row.maxDiscountPercent,
    isBargainable: row.isBargainable,
  }))

  return (
    <div className="min-h-screen bg-background/80">
      <nav className="bg-card border border-border p-4 mb-6 rounded-lg">
        <h1 className="text-xl font-semibold">Product Knowledge</h1>
        <p className="text-sm text-muted-foreground mb-4">
          Teach the AI what it may say about your products — and what it must never repeat.
          Set approved selling points and FAQ for each product so the AI can personalize
          the negotiation and answer customer questions confidently.
        </p>
      </nav>

      <div className="bg-card border border-border p-6 rounded-lg">
        <div className="flex flex-col sm:flex-row gap-3 mb-4">
          <input
            type="text"
            placeholder="Search products..."
            className="flex-1 rounded-border border-input py-2 px-3 focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <button
            className="btn-primary rounded-border py-2 px-4 flex items-center gap-2"
            disabled
          >
            Search
          </button>
        </div>

        {products.length === 0 ? (
          <div className="p-8 text-center text-muted-foreground">
            <p>No products found.</p>
            <p className="mt-2 text-sm">
              Add your first product to set per-product FAQ and approved selling points.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {products.map((product) => (
              <div
                key={product.id}
                className="flex items-center justify-between bg-subtle rounded-lg p-3 hover:bg-card transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div
                    className="w-10 h-10 rounded-bg flex items-center justify-center shrink-0"
                    style={{ background: product.isBargainable ? 'var(--primary)' : 'var(--muted)' }}
                  >
                    <span
                      className="text-xs font-medium text-white"
                      style={{ color: product.isBargainable ? 'white' : 'var(--muted-foreground)' }}
                    >
                      {product.productTitle?.substring(0, 2) || '—'}
                    </span>
                  </div>
                  <div>
                    <p className="font-medium truncate">
                      {product.productTitle || 'Unknown Product'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      SKU: {product.shopifyProductId || '—'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {product.minPrice !== null ? `₹${product.minPrice}` : 'No floor'}
                  </span>
                  {product.maxDiscountPercent !== null && (
                    <span className="text-xs text-primary">
                      Max discount: {product.maxDiscountPercent}%
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
