import { useCurrentUserId } from '@/lib/auth';
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';
import {
  dashboardRepository,
  type MonthlySummaryRecord,
} from '@/lib/repositories/finance/dashboardRepository';
import { transactionRepository } from '@/lib/repositories/finance/transactionRepository';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useSwipeableTab } from '@/shared/ui/components';
import type { TransactionRow } from '@/lib/types/finance';
import { useEffect, useMemo, useRef } from 'react';

const SUMMARIES_SCOPES = [
  'finance_monthly_summaries',
  'finance_categories',
  'finance_accounts',
  'finance_loans',
  'finance_recurring',
  'finance_savings',
  'share_grants',
] as const;

const TRANSACTIONS_SCOPES = ['finance_transactions', 'finance_split_items', 'share_grants'] as const;

export type UseMonthDetailOptions = {
  /** Fetch the month's transactions (drill-down); false keeps the read lazy. */
  withTransactions?: boolean;
};

/**
 * The single month-detail read (plan §2.2, finance slice 01-C). Folds
 * `useMonthlySummary` + `useMonthlySummaries` into one hook:
 *
 * - all `finance_monthly_summaries` records (the month picker + the selected
 *   month's engine-owned derived row) in one query-runtime read;
 * - the selected month's transactions as a lazy drill-down read, shared with
 *   the dashboard's recent-movements entry (same key + scope), fetched only
 *   while `withTransactions` is set.
 *
 * Each read keeps its own write scope, so a single-entity write only
 * refetches that entity.
 */
export function useMonthDetail(monthKey: string, options: UseMonthDetailOptions = {}) {
  const userId = useCurrentUserId();
  const withTransactions = options.withTransactions === true;

  const { refreshKey } = useSwipeableTab([...SUMMARIES_SCOPES]);
  const writeCount = useWriteCount([...SUMMARIES_SCOPES]);
  const summariesKey = userId
    ? `user:${userId}:finance.monthly-summaries:v1`
    : 'finance.monthly-summaries:anonymous:v1';
  const summariesSnapshot = useQueryRuntime<MonthlySummaryRecord[]>(
    summariesKey,
    () => (userId ? dashboardRepository.listMonthlySummaries(userId) : Promise.resolve([] as MonthlySummaryRecord[])),
    { userId: userId ?? undefined, scopes: [...SUMMARIES_SCOPES] },
  );
  const previousRefreshKey = useRef(refreshKey);
  const previousWriteCount = useRef(writeCount);
  useEffect(() => {
    if (previousRefreshKey.current !== refreshKey || previousWriteCount.current !== writeCount) {
      queryRuntime.invalidate({ key: summariesKey });
    }
    previousRefreshKey.current = refreshKey;
    previousWriteCount.current = writeCount;
  }, [summariesKey, refreshKey, writeCount]);

  const { refreshKey: txRefreshKey } = useSwipeableTab([...TRANSACTIONS_SCOPES]);
  const txWriteCount = useWriteCount([...TRANSACTIONS_SCOPES]);
  const txKey = userId
    ? `user:${userId}:finance.month-transactions:v1:${monthKey}`
    : `finance.month-transactions:anonymous:v1:${monthKey}`;
  const txSnapshot = useQueryRuntime<TransactionRow[]>(
    txKey,
    () => (userId ? transactionRepository.list(userId, { monthKey }) : Promise.resolve([] as TransactionRow[])),
    { userId: userId ?? undefined, scopes: [...TRANSACTIONS_SCOPES], enabled: withTransactions },
  );
  const previousTxRefreshKey = useRef(txRefreshKey);
  const previousTxWriteCount = useRef(txWriteCount);
  useEffect(() => {
    if (previousTxRefreshKey.current !== txRefreshKey || previousTxWriteCount.current !== txWriteCount) {
      queryRuntime.invalidate({ key: txKey });
    }
    previousTxRefreshKey.current = txRefreshKey;
    previousTxWriteCount.current = txWriteCount;
  }, [txKey, txRefreshKey, txWriteCount]);

  const summaries = summariesSnapshot?.data;
  const summary = useMemo(() => summaries?.find((record) => record.monthKey === monthKey), [summaries, monthKey]);

  return {
    summaries: summaries ?? [],
    summary,
    transactions: withTransactions ? (txSnapshot?.data ?? []) : [],
    isLoading: summaries === undefined && (summariesSnapshot === undefined || summariesSnapshot.isRefreshing),
    isRefreshing: Boolean(summariesSnapshot?.isRefreshing || (withTransactions && txSnapshot?.isRefreshing)),
    hasData: summaries !== undefined,
    error: summariesSnapshot?.error ?? (withTransactions ? txSnapshot?.error : undefined),
  };
}
