import { useMemo, useState } from 'react';
import { useFinanceScope } from './useFinanceScope';
import type { FinanceTransactionFilter } from './useFinanceScreenData';
import { usePaginatedTransactionsData } from './useFinanceScreenData';
import { useStores } from './useStores';
import { useTransactionForm } from './useTransactionForm';
import { useTransactions } from './useTransactions';

export function useFinanceTransactions() {
  const [filter, setFilter] = useState<FinanceTransactionFilter>('all');
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = getScopeQueryParams();

  const data = usePaginatedTransactionsData(filter);
  const txOps = useTransactions({});
  const { stores } = useStores();
  const accountList = data.accounts.map((a) => ({ id: a.id, name: a.name }));
  const storeList = stores.map((s) => ({ id: s.id, name: s.name }));
  const form = useTransactionForm(accountList, data.categoryTreeForSelector, storeList, txOps.softDeleteTransaction);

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
  };
}
