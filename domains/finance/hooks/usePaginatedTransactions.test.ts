// Contract test for the transaction-list sort order in
// usePaginatedTransactions.ts.
//
// The screen groups transactions by dayKey and must render them in the
// same chronological order the running balances are computed in
// (transactionRepository.listPage / attachRunningBalances): dayKey
// desc, then transactionTime desc. Sorting by occurredAt here would
// disagree with that order for manual transactions (occurredAt is the
// creation instant, not the user-picked date).

import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(
  path.resolve(__dirname, 'usePaginatedTransactions.ts'),
  'utf-8',
);

describe('usePaginatedTransactions — display ordering invariant', () => {
  it('refreshes when split items change because rows expose split-derived data', () => {
    expect(SOURCE).toMatch(/useSwipeableTab\(\['finance_transactions', 'finance_split_items', 'share_grants'\]\)/);
  });

  it('sorts by dayKey desc, then transactionTime desc', () => {
    expect(SOURCE).toMatch(/b\.dayKey\.localeCompare\(a\.dayKey\)/);
    expect(SOURCE).toMatch(/tb\.localeCompare\(ta\)/);
  });

  it('does not sort by occurredAt', () => {
    expect(SOURCE).not.toMatch(/b\.occurredAt - a\.occurredAt/);
  });
});
