import { useState } from 'react';
import { usePaginatedTransactionsData } from './useFinanceScreenData';
import { useTransactionForm } from './useTransactionForm';
import { useTransactions } from './useTransactions';
import type { FinanceTransactionFilter } from './useFinanceScreenData';
import { useFinanceScope } from './useFinanceScope';

export function useFinanceTransactions() {
  const [filter, setFilter] = useState<FinanceTransactionFilter>('all');
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = getScopeQueryParams();
  const groupId = scopeQueryParams.scope === 'group' ? scopeQueryParams.groupId : undefined;

  const data = usePaginatedTransactionsData(filter);
  const txOps = useTransactions({});
  const accountList = data.accounts.map((a) => ({ id: a.id, name: a.name }));
  const form = useTransactionForm(accountList, data.parentCategoriesForSelector, groupId, txOps.softDeleteTransaction);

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
    form,
  };
}