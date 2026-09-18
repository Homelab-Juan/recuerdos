import { useCurrentUserId } from '@/lib/auth';
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';
import { storeRepository } from '@/lib/repositories/finance/storeRepository';
import { transactionRepository } from '@/lib/repositories/finance/transactionRepository';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useSwipeableTab } from '@/shared/ui/components';
import type { Store, TransactionRow } from '@/lib/types/finance';
import { useEffect, useMemo, useRef } from 'react';

import { buildSpendingByHourStore, type HourBucket, type SpendingByHourStore } from '../spendingByHourStore';
import { useStores } from './useStores';

const STORE_SPEND_SCOPES = ['finance_transactions', 'finance_stores', 'share_grants'] as const;

const EMPTY_SPEND: SpendingByHourStore = {
  total: 0,
  withTime: 0,
  withStore: 0,
  hours: [],
  stores: [],
  hasAny: false,
};

export type StoreSpendBucket = {
  storeId: string;
  name: string;
  count: number;
  amount: number;
};

export type StoreDetail = {
  storeId: string;
  count: number;
  amount: number;
  hours: HourBucket[];
};

/**
 * The stores-surface view hook (plan §2.2, finance slice 02-D; Q3).
 *
 * Folds the former `useSpendingByHourStore` route read into the store
 * detail: the screen gets the store list (shared `useStores` primitive,
 * scope `finance_stores` + `share_grants`) plus one spend-projection read
 * (all local transactions + stores through the pure
 * `buildSpendingByHourStore`, scope `finance_transactions` +
 * `finance_stores` + `share_grants`) — so a single transaction write only
 * refetches the spend read, and a single store write only the store list
 * (plus the spend read, whose names it resolves). Per-store spend for the
 * list and the hour-analysis section for the selected store both derive
 * from that one read (compute-in-hook, no derived tables).
 */
export function useStoresView() {
  const { stores, isLoading } = useStores();
  const userId = useCurrentUserId();
  const { refreshKey } = useSwipeableTab([...STORE_SPEND_SCOPES]);
  const writeCount = useWriteCount([...STORE_SPEND_SCOPES]);

  const spendKey = userId
    ? `user:${userId}:finance.store-spend:v1`
    : 'finance.store-spend:anonymous:v1';
  const snapshot = useQueryRuntime<{ transactions: TransactionRow[]; spend: SpendingByHourStore }>(
    spendKey,
    async () => {
      if (!userId) return { transactions: [] as TransactionRow[], spend: EMPTY_SPEND };
      const [transactions, storeRows] = await Promise.all([
        transactionRepository.list(userId, {}, 100000),
        storeRepository.list(userId),
      ]);
      return { transactions, spend: buildSpendingByHourStore(transactions, storeRows) };
    },
    { userId: userId ?? undefined, scopes: [...STORE_SPEND_SCOPES] },
  );
  const previousRefreshKey = useRef(refreshKey);
  const previousWriteCount = useRef(writeCount);
  useEffect(() => {
    if (previousRefreshKey.current !== refreshKey || previousWriteCount.current !== writeCount) {
      queryRuntime.invalidate({ key: spendKey });
    }
    previousRefreshKey.current = refreshKey;
    previousWriteCount.current = writeCount;
  }, [spendKey, refreshKey, writeCount]);

  const transactions = snapshot?.data?.transactions ?? [];
  const spend = snapshot?.data?.spend ?? EMPTY_SPEND;

  const spendByStore = useMemo(() => {
    const map = new Map<string, StoreSpendBucket>();
    for (const bucket of spend.stores) map.set(bucket.storeId, bucket);
    return map;
  }, [spend]);

  const storeDetail = useMemo(() => {
    return (storeId: string): StoreDetail => {
      const storeRows: Store[] = stores.filter((store) => store.id === storeId);
      const storeTransactions = transactions.filter((tx) => tx.storeId === storeId);
      const projection = buildSpendingByHourStore(storeTransactions, storeRows);
      const bucket = spendByStore.get(storeId);
      return {
        storeId,
        count: bucket?.count ?? projection.withStore,
        amount: bucket?.amount ?? 0,
        hours: projection.hours,
      };
    };
  }, [stores, transactions, spendByStore]);

  return {
    stores,
    spend,
    spendByStore,
    storeDetail,
    isLoading,
    isRefreshing: Boolean(snapshot?.data !== undefined && snapshot.isRefreshing),
    hasData: spend !== undefined,
  };
}
