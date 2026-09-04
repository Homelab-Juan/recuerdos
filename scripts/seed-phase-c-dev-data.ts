import { eq, inArray } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import {
  financeAccounts,
  financeCategories,
  financeEmergencyFundAllocations,
  financeEmergencyFunds,
  financeRecurring,
  financeTransactions,
  financeWealthAllocations,
} from '@/lib/db/schema'

// Stable IDs make this fixture safely replaceable without touching user data.
const IDS = {
  account: 'dev-phase-c-ahorros',
  category: 'dev-phase-c-obligations',
  reserve: 'dev-phase-c-annual-reserve',
  allocation: 'dev-phase-c-reserve-allocation',
  transaction: 'dev-phase-c-may-ibi-payment',
  recurring: {
    insurance: 'dev-phase-c-insurance',
    ibi: 'dev-phase-c-ibi',
    ibiMay: 'dev-phase-c-ibi-may',
    ibiNovember: 'dev-phase-c-ibi-november',
    medical: 'dev-phase-c-medical',
    passed: 'dev-phase-c-passed-due',
  },
} as const

export async function seedPhaseCData(userId: string) {
  if (!userId) throw new Error('seedPhaseCData requires an authenticated user')
  const db = await getDb()
  const now = Date.now()

  await db.delete(financeWealthAllocations).where(eq(financeWealthAllocations.reserveId, IDS.reserve))
  await db.delete(financeWealthAllocations).where(inArray(financeWealthAllocations.recurringId, [IDS.recurring.ibi, IDS.recurring.ibiMay, IDS.recurring.ibiNovember, IDS.recurring.insurance, IDS.recurring.medical, IDS.recurring.passed]))
  await db.delete(financeTransactions).where(eq(financeTransactions.convexId, IDS.transaction))
  await db.delete(financeEmergencyFundAllocations).where(eq(financeEmergencyFundAllocations.id, IDS.allocation))
  await db.delete(financeEmergencyFunds).where(eq(financeEmergencyFunds.id, IDS.reserve))
  await db.delete(financeRecurring).where(inArray(financeRecurring.convexId, Object.values(IDS.recurring)))
  await db.delete(financeCategories).where(eq(financeCategories.convexId, IDS.category))
  await db.delete(financeAccounts).where(eq(financeAccounts.convexId, IDS.account))

  await db.insert(financeAccounts).values({
    userId, name: 'Ahorros', type: 'savings', currency: 'EUR', initialBalance: 5000,
    currentBalance: 5000, createdAt: now, updatedAt: now, convexId: IDS.account,
  })
  await db.insert(financeCategories).values({
    userId, name: 'Obligaciones de prueba', createdAt: now, updatedAt: now,
    convexId: IDS.category, isSystem: false,
  })
  await db.insert(financeEmergencyFunds).values({
    id: IDS.reserve, convexId: IDS.reserve, userId, kind: 'provisioning',
    name: 'Gastos anuales', targetAmount: 450, totalAllocated: 450, isActive: true,
    createdAt: now, updatedAt: now,
  })
  await db.insert(financeEmergencyFundAllocations).values({
    id: IDS.allocation, convexId: IDS.allocation, userId, emergencyFundId: IDS.reserve,
    accountId: IDS.account, amount: 450, createdAt: now, updatedAt: now,
  })

  const recurring = [
    { id: IDS.recurring.insurance, name: 'Seguro hogar anual', amount: 300, day: 15, month: 12 },
    { id: IDS.recurring.ibi, name: 'IBI fraccionado', amount: 500, day: 1, month: 1, active: false },
    { id: IDS.recurring.ibiMay, name: 'IBI fraccionado - mayo', amount: 300, day: 15, month: 5, parent: IDS.recurring.ibi, percent: 60 },
    { id: IDS.recurring.ibiNovember, name: 'IBI fraccionado - noviembre', amount: 200, day: 15, month: 11, parent: IDS.recurring.ibi, percent: 40 },
    { id: IDS.recurring.medical, name: 'Gasto médico próximo', amount: 900, day: 15, month: 9 },
    { id: IDS.recurring.passed, name: 'Obligación ya vencida', amount: 120, day: 15, month: 8 },
  ]
  for (const item of recurring) {
    await db.insert(financeRecurring).values({
      convexId: item.id, userId, accountId: IDS.account, categoryId: IDS.category,
      name: item.name, amount: item.amount, kind: 'expense', frequency: 'yearly',
      dayOfMonth: item.day, monthOfYear: item.month, hour: 12,
      isActive: item.active ?? true, parentRecurringId: item.parent ?? null,
      installmentPercent: item.percent ?? null, createdAt: now, updatedAt: now,
    })
  }
  await db.insert(financeTransactions).values({
    convexId: IDS.transaction, userId, accountId: IDS.account,
    recurringId: IDS.recurring.ibiMay, categoryId: IDS.category, name: 'Pago IBI mayo',
    amount: 300, kind: 'expense', pillar: 'expense', occurredAt: Date.UTC(2026, 4, 15),
    dayKey: '2026-05-15', createdAt: now, updatedAt: now,
  })

  const summary = { reserve: 450, insurance: 300, ibi: '500 = 300 (60%) + 200 (40%)', medical: 900, medicalShortfall: 450, passedDue: 120 }
  console.info('[seed-phase-c] seeded', { userId, ...summary })
  return summary
}

export const phaseCSeedFixture = IDS
