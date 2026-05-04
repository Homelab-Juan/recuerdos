import { useState } from 'react';
import { useFinanceTransactionsData } from './useFinanceScreenData';
import { useTransactionForm } from './useTransactionForm';
import { toDayKey } from '../utils';
import type { FinanceTransactionFilter } from './useFinanceScreenData';

export function useFinanceTransactions() {
  const now = new Date();
  const monthKey = toDayKey(new Date()).slice(0, 7);
  const [filter, setFilter] = useState<FinanceTransactionFilter>('all');

  const data = useFinanceTransactionsData(monthKey, filter);
  const accountList = data.accounts.map((a) => ({ id: a.id, name: a.name }));
  const form = useTransactionForm(accountList, data.leafCategories);

  return {
    isLoading: data.isLoading,
    filter,
    setFilter,
    accounts: data.accounts,
    leafCategories: data.leafCategories,
    groupedTransactions: data.groupedTransactions,
    txCount: data.txCount,
    monthLabel: data.monthLabel,
    form,
  };
}