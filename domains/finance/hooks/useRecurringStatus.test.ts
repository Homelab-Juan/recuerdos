/// <reference types="vite/client" />

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');

function read(rel: string): string {
  const abs = resolve(ROOT, rel);
  if (!existsSync(abs)) return '';
  return readFileSync(abs, 'utf8');
}

describe('useRecurringStatus: local-first recurring status (Task 3)', () => {
  it('useRecurringStatus hook file exists', () => {
    expect(existsSync(resolve(ROOT, 'domains/finance/hooks/useRecurringStatus.ts'))).toBe(true);
  });

  it('imports recurringRepository and calls listRecurringStatus', () => {
    const src = read('domains/finance/hooks/useRecurringStatus.ts');
    expect(src).toContain('recurringRepository');
    expect(src).toContain('listRecurringStatus');
  });

  it('uses useSwipeableTab for local-first reactivity', () => {
    const src = read('domains/finance/hooks/useRecurringStatus.ts');
    expect(src).toContain('useSwipeableTab');
    expect(src).toContain("useSwipeableTab(['finance_recurring', 'finance_transactions', 'share_grants'])");
    expect(src).toContain('refreshKey');
    expect(src).toContain('writeCount');
  });

  it('uses a user/month query runtime key and exact-key invalidation', () => {
    const src = read('domains/finance/hooks/useRecurringStatus.ts');
    expect(src).toContain("import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime'");
    expect(src).toContain('user:${userId}:finance.recurring-status:${monthKey ?? \'all\'}:v1');
    expect(src).toContain("finance.recurring-status:${monthKey ?? 'all'}:anonymous:v1");
    expect(src).toContain('useQueryRuntime');
    expect(src).toContain('queryRuntime.invalidate({ key: runtimeKey })');
  });

  it('does not read recurring status while anonymous', () => {
    const src = read('domains/finance/hooks/useRecurringStatus.ts');
    expect(src).toMatch(/if \(!userId\) return undefined/);
  });

  it('configures exactly the recurring status scopes', () => {
    const src = read('domains/finance/hooks/useRecurringStatus.ts');
    expect(src).toContain("scopes: ['finance_recurring', 'finance_transactions', 'share_grants']");
  });

  it('accepts monthKey and passes it to listRecurringStatus', () => {
    const src = read('domains/finance/hooks/useRecurringStatus.ts');
    expect(src).toContain('monthKey');
    expect(src).toContain('listRecurringStatus(userId, monthKey)');
  });

  it('returns { recurring, isLoading } shape matching old Convex query', () => {
    const src = read('domains/finance/hooks/useRecurringStatus.ts');
    expect(src).toContain('recurring:');
    expect(src).toContain('isLoading');
  });

  it('exported from the hooks barrel', () => {
    const src = read('domains/finance/hooks/index.ts');
    expect(src).toContain('useRecurringStatus');
  });

  it('recurringRepository has listRecurringStatus function', () => {
    const src = read('lib/repositories/finance/recurringRepository.ts');
    expect(src).toContain('async function listRecurringStatus');
    expect(src).toContain('listRecurringStatus');
  });

  it('listRecurringStatus computes actualAmount when monthKey is provided', () => {
    const src = read('lib/repositories/finance/recurringRepository.ts');
    expect(src).toContain('actualAmount');
    expect(src).toContain('monthDayKeyRange');
    expect(src).toContain('isNotNull(financeTransactions.recurringId');
  });

  it('listRecurringStatus uses lt (not lte) for exclusive end boundary', () => {
    const src = read('lib/repositories/finance/recurringRepository.ts');
    // endDayKeyExclusive is the first day of the NEXT month — it's an
    // exclusive boundary, so we must use lt, not lte.
    expect(src).toContain('lt(financeTransactions.dayKey, endDayKeyExclusive)');
    expect(src).not.toContain('lte(financeTransactions.dayKey, endDayKeyExclusive)');
  });

  it('listRecurringStatus loads shared-account recurring', () => {
    const src = read('lib/repositories/finance/recurringRepository.ts');
    expect(src).toContain('financeAccounts');
    expect(src).toContain('accountIds');
    expect(src).toContain('r.userId !== userId');
  });

  it('listRecurringStatus filters out billing_cycle rows (matches Convex)', () => {
    const src = read('lib/repositories/finance/recurringRepository.ts');
    expect(src).toContain("r.kind !== 'billing_cycle'");
  });
});

describe('BubbleCanvas: uses the consolidated budget pillar data hook (Task 3)', () => {
  it('imports useBudgetPillarViewData from hooks', () => {
    const src = read('domains/finance/components/bubble/BubbleCanvas.tsx');
    expect(src).toContain('useBudgetPillarViewData');
  });

  it('gets budget view data from useBudgetPillarViewData', () => {
    const src = read('domains/finance/components/bubble/BubbleCanvas.tsx');
    expect(src).toContain('useBudgetPillarViewData(monthKey, bubble)');
  });

  it('does not call useRecurringStatus directly', () => {
    const src = read('domains/finance/components/bubble/BubbleCanvas.tsx');
    expect(src).not.toContain('useRecurringStatus');
  });
});

describe('PillarListView: uses the consolidated budget pillar data hook (Task 3)', () => {
  it('imports useBudgetPillarViewData from hooks', () => {
    const src = read('domains/finance/components/budget/PillarListView.tsx');
    expect(src).toContain('useBudgetPillarViewData');
  });

  it('gets budget view data from useBudgetPillarViewData', () => {
    const src = read('domains/finance/components/budget/PillarListView.tsx');
    expect(src).toContain('useBudgetPillarViewData(monthKey, themes[themeName].bubble)');
  });

  it('does not call useRecurringStatus directly', () => {
    const src = read('domains/finance/components/budget/PillarListView.tsx');
    expect(src).not.toContain('useRecurringStatus');
  });
});

describe('TransactionsSheet: replaces Convex listRecurring with useRecurringStatus (Task 3)', () => {
  it('imports useRecurringStatus from hooks', () => {
    const src = read('domains/finance/components/bubble/TransactionsSheet.tsx');
    expect(src).toContain('useRecurringStatus');
  });

  it('no longer uses useCachedQuery for listRecurring', () => {
    const src = read('domains/finance/components/bubble/TransactionsSheet.tsx');
    expect(src).not.toContain("api['finance/recurring'].listRecurring");
  });

  it('no longer uses useCachedQuery for listCategories (Task 3b)', () => {
    const src = read('domains/finance/components/bubble/TransactionsSheet.tsx');
    expect(src).not.toContain("api['finance/categories'].listCategories");
    expect(src).not.toContain("api as any");
  });

  it('uses useFinanceCategories instead', () => {
    const src = read('domains/finance/components/bubble/TransactionsSheet.tsx');
    expect(src).toContain('useFinanceCategories');
  });

  it('uses recurringData for pendingRecurring computation', () => {
    const src = read('domains/finance/components/bubble/TransactionsSheet.tsx');
    expect(src).toContain('recurringData');
  });
});
