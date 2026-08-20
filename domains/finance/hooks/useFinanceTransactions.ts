import { useCallback, useMemo, useState } from 'react';
import { useFinanceScope } from './useFinanceScope';
import type { FinanceTransactionFilter } from './useFinanceScreenData';
import { usePaginatedTransactionsData } from './useFinanceScreenData';
import { useStores } from './useStores';
import { useTransactionForm } from './useTransactionForm';
import { useTransactions } from './useTransactions';
import { useCycleBoundaries, useShiftCycleBoundary } from './useCycleBoundaries';
import type { Id } from '@/lib/convex/queries';
import type { TransactionId } from '@/lib/types/branded';
import type { CycleBoundaryRow } from '@/lib/repositories/finance/billingCycleRepository';

export function useFinanceTransactions() {
  const [filter, setFilter] = useState<FinanceTransactionFilter>('all');
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = getScopeQueryParams();

  const data = usePaginatedTransactionsData(filter);
  const txOps = useTransactions({});
  const { stores } = useStores();
  const { boundaries: cycleBoundaries } = useCycleBoundaries();
  const shiftCycleBoundary = useShiftCycleBoundary();
  const accountList = data.accounts.map((a) => ({ id: a.id, name: a.name, userId: a.userId, type: a.type, currentBalance: a.currentBalance }));
  const storeList = stores.map((s) => ({ id: s.id as unknown as Id<'finance_stores'>, name: s.name }));
  const handleDelete = useCallback(
    async (id: Id<'finance_transactions'>) => { await txOps.deleteTransaction(id as unknown as TransactionId); },
    [txOps.deleteTransaction],
  );
  const form = useTransactionForm(accountList, data.categoryTreeForSelector, storeList, handleDelete);

  // The data hook returns a Map<string,string> for both account and
  // store lookups. Reconstruct them here so the SplitTransactionSheet
  // (and any future consumer) can resolve names without re-deriving
  // them downstream.
  const accountMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of data.accounts ?? []) {
      map.set(String(account.id), account.name);
    }
    return map;
  }, [data.accounts]);
  const storeMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const store of stores) {
      map.set(store.id, store.name);
    }
    return map;
  }, [stores]);

  // Map from cycleEndDayKey → boundaries for quick lookup in the section list.
  // Used by the TransactionsScreen to render cycle boundary separators.
  const cycleEndDayMap = useMemo(() => {
    const map = new Map<string, CycleBoundaryRow[]>();
    for (const b of cycleBoundaries) {
      const existing = map.get(b.cycleEndDayKey) ?? [];
      existing.push(b);
      map.set(b.cycleEndDayKey, existing);
    }
    return map;
  }, [cycleBoundaries]);

  return {
    isLoading: data.isLoading,
    isLoadingMore: data.isLoadingMore,
    filter,
    setFilter,
    accounts: data.accounts,
    leafCategories: data.leafCategories,
    groupedTransactions: data.groupedTransactions,
    loadMore: data.loadMore,
    hasMore: data.hasMore,
    stores,
    categoryTreeForSelector: data.categoryTreeForSelector,
    storeMap,
    accountMap,
    form,
    cycleBoundaries,
    cycleEndDayMap,
    shiftCycleBoundary,
  };
}
