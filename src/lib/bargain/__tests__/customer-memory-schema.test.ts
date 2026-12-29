/**
 * Schema-contract regression tests for resolveCustomerMemory against the real
 * generated Prisma DMMF (Prisma.dmmf comes from the same schema @prisma/client
 * validates findMany() arguments against at runtime).
 *
 * Production incident: /api/bargain/start and /api/bargain/offer threw
 * PrismaClientValidationError ("Unknown argument `customerFingerprint`") because
 * the fingerprint clause was also passed to bargainPurchaseMemory.findMany.
 * Unit tests that mock prisma.bargainPurchaseMemory.findMany cannot catch this;
 * these tests validate the exact arguments resolveCustomerMemory builds against
 * the real DMMF model fields.
 */
import { Prisma } from '@prisma/client'
import db from '@/lib/db'
import { resolveCustomerMemory } from '@/lib/bargain/customer-memory'

function modelFieldNames(modelName: string): Set<string> {
  const model = Prisma.dmmf.datamodel.models.find((m) => m.name === modelName)
  if (!model) throw new Error(`Prisma DMMF model ${modelName} not found`)
  return new Set(model.fields.map((f) => f.name))
}

function assertPrismaFindManyArgs(modelName: string, args: Record<string, any>): void {
  const fields = modelFieldNames(modelName)
  const allowedTopLevel = new Set(['where', 'orderBy', 'take', 'skip', 'select', 'include'])
  for (const key of Object.keys(args)) {
    if (!allowedTopLevel.has(key)) {
      throw new Prisma.PrismaClientValidationError(`Unknown argument \`${key}\` on ${modelName}.findMany()`, {
        clientVersion: Prisma.prismaVersion.client,
      })
    }
  }
  const checkWhere = (where: Record<string, any> | undefined, context: string) => {
    if (!where) return
    for (const key of Object.keys(where)) {
      if (key === 'OR' || key === 'AND' || key === 'NOT') {
        const list = Array.isArray(where[key]) ? where[key] : [where[key]]
        for (const sub of list) checkWhere(sub, `${context}.${key}`)
        continue
      }
      if (!fields.has(key)) {
        throw new Prisma.PrismaClientValidationError(
          `Unknown argument \`${key}\`.\n\nInvalid \`${modelName}.findMany()\` invocation:\n{\n  ${context} \n}:\nUnknown argument \`${key}\`.`,
          { clientVersion: Prisma.prismaVersion.client },
        )
      }
    }
  }
  checkWhere(args.where, 'where')
  for (const clause of args.where?.OR ?? []) {
    for (const key of Object.keys(clause)) {
      if (!fields.has(key)) {
        throw new Prisma.PrismaClientValidationError(
          `Unknown argument \`${key}\`.\n\nInvalid \`${modelName}.findMany()\` invocation:\n{\n  where: {\n    OR: [\n      {\n        ${key}: ...\n      }\n    ]\n  }\n}\n\nUnknown argument \`${key}\`. Available options are marked with ?.`,
          { clientVersion: Prisma.prismaVersion.client },
        )
      }
    }
  }
  if (args.orderBy && typeof args.orderBy === 'object') {
    for (const key of Object.keys(args.orderBy)) {
      if (!fields.has(key)) {
        throw new Prisma.PrismaClientValidationError(`Unknown argument \`${key}\` in ${modelName}.orderBy`, {
          clientVersion: Prisma.prismaVersion.client,
        })
      }
    }
  }
  if (args.select && typeof args.select === 'object') {
    for (const key of Object.keys(args.select)) {
      if (!fields.has(key)) {
        throw new Prisma.PrismaClientValidationError(`Unknown argument \`${key}\` in ${modelName}.select`, {
          clientVersion: Prisma.prismaVersion.client,
        })
      }
    }
  }
}

let purchaseSpy: jest.SpyInstance
let sessionSpy: jest.SpyInstance
let warnSpy: jest.SpyInstance

beforeEach(() => {
  purchaseSpy = jest.spyOn(db.bargainPurchaseMemory, 'findMany').mockResolvedValue([] as any)
  sessionSpy = jest.spyOn(db.bargainSession, 'findMany').mockResolvedValue([] as any)
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('resolveCustomerMemory Prisma DMMF schema contract', () => {
  it('negative control: the old shared-OR query fails validation with Unknown argument customerFingerprint', () => {
    const oldQuery = {
      where: { storeId: 'cmx7s0j8g0002oqaq85wq662h', OR: [{ customerEmail: 'a@b.c' }, { customerFingerprint: 'fp' }] },
      orderBy: { purchasedAt: 'desc' },
      take: 50,
    }
    expect(() => assertPrismaFindManyArgs('BargainPurchaseMemory', oldQuery)).toThrow(
      Prisma.PrismaClientValidationError,
    )
    expect(() => assertPrismaFindManyArgs('BargainPurchaseMemory', oldQuery)).toThrow(
      /Unknown argument `customerFingerprint`/,
    )
    // The very same OR shape is valid on BargainSession (customerEmail is on both,
    // customerFingerprint only on BargainSession).
    const sessionOnlyFingerprint = {
      where: { storeId: 'cmx7s0j8g0002oqaq85wq662h', OR: [{ customerFingerprint: 'fp' }] },
      orderBy: { startedAt: 'desc' },
      take: 20,
    }
    expect(() => assertPrismaFindManyArgs('BargainSession', sessionOnlyFingerprint)).not.toThrow()

    // customerId is the mirror trap: valid on BargainPurchaseMemory, absent on BargainSession.
    const customerIdClause = { where: { storeId: 's1', OR: [{ customerId: 'c1' }] } }
    expect(() => assertPrismaFindManyArgs('BargainPurchaseMemory', customerIdClause)).not.toThrow()
    expect(() => assertPrismaFindManyArgs('BargainSession', customerIdClause)).toThrow(
      /Unknown argument `customerId`/,
    )
  })

  it('pins that BargainPurchaseMemory really has no customerFingerprint column in the schema', () => {
    expect(modelFieldNames('BargainPurchaseMemory').has('customerFingerprint')).toBe(false)
    expect(modelFieldNames('BargainSession').has('customerFingerprint')).toBe(true)
  })

  it('passes real DMMF validation for every query when all identity signals are present', async () => {
    const result = await resolveCustomerMemory({
      storeId: 'cmx7s0j8g0002oqaq85wq662h',
      customerEmail: 'buyer@example.com',
      customerPhone: '+919876543210',
      customerId: 'cust-1',
      cartToken: 'cart-token-1',
      customerFingerprint: 'a941f6b8a07f98e4',
    })

    expect(result.identityMatchedBy).toEqual(['email', 'phone', 'customerId', 'cartToken', 'fingerprint'])
    expect(purchaseSpy).toHaveBeenCalledTimes(1)
    expect(sessionSpy).toHaveBeenCalledTimes(1)

    const purchaseArgs = purchaseSpy.mock.calls[0][0]
    const sessionArgs = sessionSpy.mock.calls[0][0]

    expect(() => assertPrismaFindManyArgs('BargainPurchaseMemory', purchaseArgs)).not.toThrow()
    expect(() => assertPrismaFindManyArgs('BargainSession', sessionArgs)).not.toThrow()

    expect(purchaseArgs.where.OR).toEqual([
      { customerEmail: 'buyer@example.com' },
      { customerPhone: '+919876543210' },
      { customerId: 'cust-1' },
      { cartToken: 'cart-token-1' },
    ])
    expect(sessionArgs.where.OR).toEqual([
      { customerEmail: 'buyer@example.com' },
      { customerPhone: '+919876543210' },
      { cartToken: 'cart-token-1' },
      { customerFingerprint: 'a941f6b8a07f98e4' },
    ])
  })

  it('queries sessions by fingerprint only without touching bargainPurchaseMemory for a fingerprint-only shopper', async () => {
    const result = await resolveCustomerMemory({
      storeId: 'cmx7s0j8g0002oqaq85wq662h',
      customerFingerprint: 'a941f6b8a07f98e4',
    })

    expect(result.recognized).toBe(false)
    expect(result.identityMatchedBy).toEqual(['fingerprint'])
    expect(purchaseSpy).not.toHaveBeenCalled()
    expect(sessionSpy).toHaveBeenCalledTimes(1)

    const sessionArgs = sessionSpy.mock.calls[0][0]
    expect(sessionArgs.where.OR).toEqual([{ customerFingerprint: 'a941f6b8a07f98e4' }])
    expect(() => assertPrismaFindManyArgs('BargainSession', sessionArgs)).not.toThrow()
  })

  it('never queries either model for an anonymous shopper', async () => {
    const result = await resolveCustomerMemory({ storeId: 'cmx7s0j8g0002oqaq85wq662h' })
    expect(result.recognized).toBe(false)
    expect(purchaseSpy).not.toHaveBeenCalled()
    expect(sessionSpy).not.toHaveBeenCalled()
  })

  it('never throws when the purchase query rejects (start/offer stay non-fatal)', async () => {
    purchaseSpy.mockRejectedValueOnce(
      new Prisma.PrismaClientValidationError('simulated validation failure', { clientVersion: '5.22.0' }),
    )
    sessionSpy.mockResolvedValueOnce([
      { status: 'accepted', startedAt: new Date(), originalPrice: 1000, finalPrice: 800, shopifyProductId: 'p1' },
    ] as any)

    const result = await resolveCustomerMemory({
      storeId: 'store-1',
      customerEmail: 'buyer@example.com',
      customerFingerprint: 'fp-1',
    })

    expect(result).toMatchObject({
      recognized: false,
      purchaseCount: 0,
      identityMatchedBy: ['email', 'fingerprint'],
    })
  })

  it('never throws when both memory queries reject', async () => {
    purchaseSpy.mockRejectedValueOnce(new Error('db timeout'))
    sessionSpy.mockRejectedValueOnce(new Error('db timeout'))

    const result = await resolveCustomerMemory({
      storeId: 'store-1',
      customerEmail: 'buyer@example.com',
      customerFingerprint: 'fp-1',
    })

    expect(result.recognized).toBe(false)
    expect(warnSpy).toHaveBeenCalled()
  })
})
