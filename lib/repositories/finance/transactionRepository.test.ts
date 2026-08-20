// Contract test for the running-balance ordering invariant in
// transactionRepository.ts.
//
// Bug: a manual transfer stores occurredAt = Date.now() (creation
// instant, not the user-picked date). If the running-balance walk used
// occurredAt to decide "newer", a transfer dated July 31 but created on
// Aug 3 was treated as newer than the Aug 1/3 expenses it predates,
// producing negative running balances on the destination account even
// though the stored balance was correct (see recuerdos-db export).
//
// The fix: every ordering decision — list, listPage, and the
// attachRunningBalances "newer rows" comparison — must use the
// user-facing chronological key (dayKey, transactionTime, id) and must
// NEVER use occurred_at / occurredAt.

import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(
  path.resolve(__dirname, 'transactionRepository.ts'),
  'utf-8',
);

describe('transactionRepository — running-balance ordering invariant', () => {
  it('list and listPage order by dayKey, then transactionTime, then id', () => {
    expect(SOURCE).toMatch(/orderBy\(\s*desc\(financeTransactions\.dayKey\),/);
    expect(SOURCE).toMatch(/desc\(financeTransactions\.transactionTime\),/);
    expect(SOURCE).toMatch(/desc\(financeTransactions\.id\),/);
  });

  it('never orders by occurredAt (creation instant, not the transaction date)', () => {
    expect(SOURCE).not.toMatch(/orderBy\(desc\(financeTransactions\.occurredAt\)\)/);
  });

  it('attachRunningBalances compares "newer" rows via dayKey/transactionTime/id', () => {
    // The walk-back query must compare the user-facing date key, not
    // the raw occurred_at column.
    expect(SOURCE).toMatch(/COALESCE\(\$\{financeTransactions\.transactionTime\}/);
    expect(SOURCE).toMatch(/\$\{financeTransactions\.dayKey\} > \$\{topDayKey\}/);
    expect(SOURCE).toMatch(/\$\{financeTransactions\.id\} > \$\{topId\}/);
    expect(SOURCE).not.toMatch(/occurred_at >/);
  });
});

describe('transactionRepository — wealth allocation cascade on delete', () => {
  it('deletes the transaction its finance_wealth_allocations rows and enqueues sync deletes', () => {
    // Deleting a transaction must restore wealth balances to the state
    // as if the transaction never happened: local rows are removed and
    // the same rows are enqueued for the Convex replica.
    expect(SOURCE).toMatch(/financeWealthAllocations/);
    expect(SOURCE).toMatch(/resolveFkField\('finance_transactions', id\)/);
    expect(SOURCE).toMatch(/\.delete\(financeWealthAllocations\)/);
    expect(SOURCE).toMatch(/enqueueWrite\(\{ operation: 'delete', tableName: 'finance_wealth_allocations'/);
  });
});
