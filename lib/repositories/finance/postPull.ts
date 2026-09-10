import type { getDb } from '@/lib/db/driver'
import { rebuildFinanceAccountBalances, rebuildFinanceMonthlySummaries } from './triggers'

type DrizzleDb = Awaited<ReturnType<typeof getDb>>

/**
 * Finance-owned post-pull hook (domain-coupling facade).
 *
 * Owns finance derived-data maintenance after a sync pull that carried
 * finance transactions. The generic sync engine calls this through its
 * post-pull hook registry and never names finance internals.
 *
 * Behavior is the former `SyncEngine.pull()` tail block, moved verbatim:
 * rebuild account balances plus monthly summaries, then mark both derived
 * tables as changed so write-count subscribers refresh.
 */
export async function rebuildFinanceDerivedData(
  db: DrizzleDb,
  changedTables: Set<string>,
): Promise<void> {
  if (!changedTables.has('finance_transactions')) return
  await rebuildFinanceAccountBalances(db)
  await rebuildFinanceMonthlySummaries(db)
  changedTables.add('finance_account_balances')
  changedTables.add('finance_monthly_summaries')
}
