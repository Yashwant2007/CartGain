import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import prisma from '@/lib/db'
import { collectCustomerData } from '@/lib/data-export'
import { createCustomerDataExport } from '@/lib/data-export'
import { findStoreByDomain } from '@/lib/data-deletion'
import { logDataAccess } from '@/lib/data-protection'

export const dynamic = 'force-dynamic'

const requestSchema = z.object({
  storeDomain: z.string().min(1),
  shopifyCustomerId: z.string().optional(),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  requestType: z.enum(['access', 'deletion', 'correction']),
  details: z.string().optional(),
})

// POST /api/privacy/data-subject-request
// Creates a data subject request (access, deletion, or correction) for a customer.
// Public endpoint — no auth required, used by shoppers to exercise their rights.
export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const parsed = requestSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ message: 'Invalid request body' }, { status: 400 })
    }

    const { storeDomain, shopifyCustomerId, email, phone, requestType, details } = parsed.data

    // Verify the store exists and is connected to Shopify
    const store = await findStoreByDomain(storeDomain)
    if (!store) {
      return NextResponse.json({ message: 'Store not found' }, { status: 404 })
    }

    // For deletion requests, we need at least one identifier
    if (requestType === 'deletion' && !shopifyCustomerId && !email && !phone) {
      return NextResponse.json(
        { message: 'At least one identifier (shopifyCustomerId, email, or phone) is required for deletion requests' },
        { status: 400 },
      )
    }

    // Log the request
    await logDataAccess({
      actorType: 'system',
      action: requestType,
      resourceType: 'data_subject_request',
      resourceId: store.id,
      purpose: `customer ${requestType} request via self-service portal`,
      metadata: {
        storeDomain,
        shopifyCustomerId: shopifyCustomerId || null,
        email: email || null,
        phone: phone || null,
        details: details || null,
      },
      actorId: store.userId,
    })

    // For access requests, generate and store the export immediately
    if (requestType === 'access') {
      const payload = await collectCustomerData({
        storeId: store.id,
        shopifyCustomerId: shopifyCustomerId || null,
        email: email || null,
        phone: phone || null,
      })

      const exportRow = await createCustomerDataExport({
        storeId: store.id,
        shopifyCustomerId: shopifyCustomerId || null,
        email: email || null,
        payload,
      })

      return NextResponse.json({
        accepted: true,
        requestType,
        storeId: store.id,
        exportId: exportRow.id,
        message: 'Data access request accepted. Export will be available in your dashboard.',
      })
    }

    // For deletion/correction requests, log and acknowledge
    return NextResponse.json({
      accepted: true,
      requestType,
      storeId: store.id,
      message: `${requestType} request accepted and queued for processing.`,
    })
  } catch (error) {
    console.error('Data subject request error:', error)
    return NextResponse.json({ message: 'Something went wrong' }, { status: 500 })
  }
}
