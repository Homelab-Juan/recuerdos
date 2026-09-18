import { t } from '@/i18n';
import { useCurrentUserId } from '@/lib/auth';
import { categoryRepository } from '@/lib/repositories';
import {
  recurringRepository,
  type ManualRecurringEntry,
  type UpcomingRecurringEntry,
} from '@/lib/repositories/finance/recurringRepository';
import { transactionRepository } from '@/lib/repositories/finance/transactionRepository';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useSwipeableTab } from '@/shared/ui/components';
import type { CycleBoundaryRow } from '@/lib/repositories/finance/billingCycleRepository';
import type { Id } from '@/lib/convex/queries';
import type { TransactionId } from '@/lib/types/branded';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { flattenCategoryTree, formatFinanceDayHeaderLabel } from '../utils';
import type { FinanceCategory, FinanceTransaction, FinanceTransactionDayGroup, FinanceTransactionRowItem } from '../types/finance.types';
import { useCycleBoundaries, useShiftCycleBoundary } from './useCycleBoundaries';
import { useVisibleAccounts } from './useFinanceSharing';
import { usePaginatedTransactions } from './usePaginatedTransactions';
import { useStores } from './useStores';
import { useTransactionForm } from './useTransactionForm';
import { useTransactions } from './useTransactions';

export type FinanceTransactionFilter = 'all' | 'expense' | 'income' | 'transfer';

export type TransactionLedgerFilters = {
  kind: FinanceTransactionFilter;
  categoryIds: readonly Id<'finance_categories'>[];
  accountId?: Id<'finance_accounts'>;
  storeIds: readonly Id<'finance_stores'>[];
  dateFrom?: string;
  dateTo?: string;
  amountMin?: string;
  amountMax?: string;
};

const KIND_LABELS: Record<string, () => string> = {
  income: () => t('finance.kind_income'),
  expense: () => t('finance.kind_expense'),
  transfer: () => t('finance.kind_transfer'),
  investment: () => t('finance.kind_investment'),
  initial_balance: () => t('finance.kind_initial_balance'),
};

function kindLabel(kind: string): string {
  return KIND_LABELS[kind]?.() ?? kind;
}

function passesLedgerFilters(tx: FinanceTransaction, filters: TransactionLedgerFilters): boolean {
  if (filters.kind !== 'all' && tx.kind !== filters.kind) return false;
  if (filters.categoryIds.length > 0 && !filters.categoryIds.includes((tx.categoryId ?? '') as Id<'finance_categories'>)) return false;
  if (filters.accountId && tx.accountId !== filters.accountId && tx.toAccountId !== filters.accountId) return false;
  if (filters.storeIds.length > 0 && !(tx.storeId && filters.storeIds.includes(tx.storeId))) return false;
  if (filters.dateFrom && tx.dayKey < filters.dateFrom) return false;
  if (filters.dateTo && tx.dayKey > filters.dateTo) return false;
  if (filters.amountMin && tx.amount < Number(filters.amountMin)) return false;
  if (filters.amountMax && tx.amount > Number(filters.amountMax)) return false;
  return true;
}

/**
 * The single paginated transactions-ledger read (plan §2.2, finance slice
 * 01-B). Folds `useFinanceTransactions` + `usePaginatedTransactionsData` +
 * `useFinanceTransactionsData` + `useTransactionsScreenData` into one hook:
 *
 * - pagination through the shared `usePaginatedTransactions` snapshot
 *   primitive (`finance_transactions` scope);
 * - per-entity enrichment reads with their own write scopes — categories
 *   (`finance_categories`), visible accounts (`share_grants` via
 *   `useVisibleAccounts`), stores (`finance_stores`), and the
 *   has-transactions / upcoming / manual recurring pair
 *   (`finance_recurring`);
 * - the transaction editor (`useTransactionForm`) and the cycle-boundary
 *   shift — the ledger surface's editor, kept with its existing pattern.
 *
 * Filters (kind + sheet filters) are applied to the fetched pages, so a
 * single-entity write only refetches that entity.
 */
export function useTransactionLedger(filters: TransactionLedgerFilters) {
  const userId = useCurrentUserId();
  const { accounts, isLoading: accountsLoading } = useVisibleAccounts();
  const { stores } = useStores();

  const categoryWriteCount = useWriteCount(['finance_categories', 'share_grants']);
  const [categories, setCategories] = useState<FinanceCategory[] | undefined>(undefined);
  useEffect(() => {
    if (!userId) {
      setCategories(undefined);
      return;
    }
    let cancelled = false;
    categoryRepository.list(userId).then((rows) => {
      if (!cancelled) setCategories(rows as unknown as FinanceCategory[]);
    });
    return () => { cancelled = true; };
  }, [userId, categoryWriteCount]);

  const { refreshKey } = useSwipeableTab(['finance_transactions', 'finance_recurring', 'share_grants']);
  const recurringWriteCount = useWriteCount(['finance_recurring', 'share_grants']);
  const [screenData, setScreenData] = useState<{
    hasTransactions: boolean | undefined;
    upcoming: UpcomingRecurringEntry[] | undefined;
    manual: ManualRecurringEntry[] | undefined;
  } | undefined>(undefined);
  useEffect(() => {
    if (!userId) {
      setScreenData(undefined);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [firstTx, upcoming, manual] = await Promise.all([
          transactionRepository.list(userId, {}, 1),
          recurringRepository.listUpcoming(userId),
          recurringRepository.listManual(userId),
        ]);
        if (!cancelled) setScreenData({ hasTransactions: firstTx.length > 0, upcoming, manual });
      } catch {
        if (!cancelled) setScreenData({ hasTransactions: false, upcoming: [], manual: [] });
      }
    })();
    return () => { cancelled = true; };
  }, [userId, refreshKey, recurringWriteCount]);

  const paginated = usePaginatedTransactions();

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const category of categories ?? []) {
      map.set(category.id, category.name);
    }
    return map;
  }, [categories]);

  const accountMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of accounts ?? []) {
      map.set(String(account.id), account.name);
    }
    return map;
  }, [accounts]);

  const storeMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const store of stores) {
      map.set(store.id, store.name);
    }
    return map;
  }, [stores]);

  const leafCategories = useMemo(() => (categories ?? []).filter((category) => category.isLeaf), [categories]);

  const parentCategoriesForSelector = useMemo(() => {
    const cats = categories ?? [];
    const parentIds = new Set<string>();
    for (const c of cats) {
      if (c.parentIds) {
        for (const pid of c.parentIds) parentIds.add(pid);
      }
    }
    const parents = cats.filter((c) => parentIds.has(c.id) || !c.parentIds || c.parentIds.length === 0);
    const seen = new Set<string>();
    return parents.filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  }, [categories]);

  const categoryTreeForSelector = useMemo(() => flattenCategoryTree(categories ?? []), [categories]);

  const groupedTransactions = useMemo<FinanceTransactionDayGroup[]>(() => {
    const rows = paginated.transactions ?? [];
    const filtered = rows.filter((tx) => passesLedgerFilters(tx as unknown as FinanceTransaction, filters));
    const groups = new Map<string, FinanceTransactionRowItem[]>();
    for (const tx of filtered) {
      const typed = tx as unknown as FinanceTransaction;
      const categoryName = categoryMap.get(typed.categoryId ?? '') ?? kindLabel(typed.kind);
      const accountName = accountMap.get(String(typed.accountId ?? '')) ?? '';
      const storeName = typed.storeId ? storeMap.get(String(typed.storeId)) : undefined;
      const existing = groups.get(typed.dayKey) ?? [];
      groups.set(typed.dayKey, [
        ...existing,
        {
          tx: typed,
          categoryName,
          accountName,
          ...(storeName ? { storeName } : {}),
          detail: categoryName,
        },
      ]);
    }

    return Array.from(groups.entries())
      .sort(([left], [right]) => right.localeCompare(left))
      .map(([dayKey, items]) => ({
        dayKey,
        label: formatFinanceDayHeaderLabel(dayKey),
        items,
      }));
  }, [categoryMap, accountMap, storeMap, filters, paginated.transactions]);

  const txOps = useTransactions({});
  const accountList = accounts.map((a) => ({ id: a.id, name: a.name, userId: a.userId, type: a.type, currentBalance: a.currentBalance }));
  const storeList = stores.map((s) => ({ id: s.id as unknown as Id<'finance_stores'>, name: s.name }));
  const handleDelete = useCallback(
    async (id: Id<'finance_transactions'>) => { await txOps.deleteTransaction(id as unknown as TransactionId); },
    [txOps.deleteTransaction],
  );
  const form = useTransactionForm(accountList, categoryTreeForSelector, storeList, handleDelete);

  const { boundaries: cycleBoundaries } = useCycleBoundaries();
  const shiftCycleBoundary = useShiftCycleBoundary();

  const cycleEndDayMap = useMemo(() => {
    const map = new Map<string, CycleBoundaryRow[]>();
    for (const b of cycleBoundaries) {
      const existing = map.get(b.cycleEndDayKey) ?? [];
      existing.push(b);
      map.set(b.cycleEndDayKey, existing);
    }
    return map;
  }, [cycleBoundaries]);

  const isLoading = paginated.isLoadingFirst || accountsLoading || categories === undefined;

  return {
    isLoading,
    isLoadingMore: paginated.isLoadingMore,
    loadMore: paginated.loadMore,
    hasMore: paginated.hasMore,
    groupedTransactions,
    hasTransactions: screenData?.hasTransactions,
    upcomingRecurring: screenData?.upcoming,
    manualRecurring: screenData?.manual,
    accounts,
    stores,
    categories: categories ?? [],
    leafCategories,
    parentCategoriesForSelector,
    categoryTreeForSelector,
    categoryMap,
    accountMap,
    storeMap,
    form,
    cycleBoundaries,
    cycleEndDayMap,
    shiftCycleBoundary,
  };
}
