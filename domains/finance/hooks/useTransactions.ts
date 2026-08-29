import { useCallback, useEffect, useMemo, useRef } from 'react';

import { transactionRepository } from '@/lib/repositories/finance/transactionRepository';
import { useCurrentUserId } from '@/lib/auth';
import { useSwipeableTab } from '@/shared/ui/components';
import { queryRuntime, useQueryRuntime, type QueryPrewarmJob } from '@/lib/queryRuntime';
import type { TransactionRow, TransactionKind } from '@/lib/types/finance';
import type { TransactionId, AccountId, CategoryId, LoanId, SavingId, UserId } from '@/lib/types/branded';

import { devFinanceLog } from '../devLog';

type UseTransactionsArgs = {
  monthKey?: string;
  accountId?: AccountId;
  categoryId?: CategoryId; // kept for API compat; filtering deferred to Phase 2
  kind?: TransactionKind;
  splitGroupId?: string;
};

type CreateTransactionArgs = {
  dayKey: string;
  occurredAt?: number;
  accountId: AccountId;
  name?: string;
  amount: number;
  categoryId?: CategoryId;
  kind: TransactionKind;
  toAccountId?: AccountId;
  loanId?: LoanId;
  savingId?: SavingId;
  splitGroupId?: string;
  splitExpectedTotal?: number;
  splitFinalize?: boolean;
  participants?: { userId: UserId; share: number }[];
  externalRef?: string;
  tags?: string[];
  receiptPath?: string;
};

type UpdateTransactionArgs = {
  transactionId: TransactionId;
  dayKey?: string;
  occurredAt?: number;
  accountId?: AccountId;
  amount?: number;
  categoryId?: CategoryId;
  kind?: TransactionKind;
  toAccountId?: AccountId | null;
  loanId?: LoanId | null;
  savingId?: SavingId | null;
  splitGroupId?: string | null;
  participants?: { userId: UserId; share: number }[] | null;
  externalRef?: string | null;
  tags?: string[];
  receiptPath?: string | null;
};

export function createTransactionsPrewarmJob(userId: string, monthKey?: string, accountId?: AccountId): QueryPrewarmJob<TransactionRow[]> {
  return {
    key: `user:${userId}:finance.transactions:v2:month=${monthKey ?? 'all'}&account=${accountId ?? 'all'}`,
    loader: () => transactionRepository.list(userId, { monthKey, accountId }),
    options: { userId, scopes: ['finance_transactions', 'finance_split_items', 'share_grants'] },
  };
}

export function useTransactions(args: UseTransactionsArgs) {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab(['finance_transactions', 'finance_split_items', 'share_grants']);
  const warmJob = useMemo(() => userId ? createTransactionsPrewarmJob(userId, args.monthKey, args.accountId) : undefined, [args.accountId, args.monthKey, userId]);
  const runtimeKey = warmJob?.key ?? `finance.transactions:anonymous:v2:month=${args.monthKey ?? 'all'}&account=${args.accountId ?? 'all'}`;
  const load = useCallback(() => {
    if (!userId) return Promise.resolve([] as TransactionRow[]);
    return warmJob!.loader();
  }, [userId, warmJob]);
  const runtimeOptions = useMemo(() => ({
    userId: userId ?? undefined,
    scopes: ['finance_transactions', 'finance_split_items', 'share_grants'],
  }), [userId]);
  const snapshot = useQueryRuntime<TransactionRow[]>(runtimeKey, load, runtimeOptions);
  const previousRefreshKey = useRef(refreshKey);
  const previousWriteCount = useRef(writeCount);

  useEffect(() => {
    if (previousRefreshKey.current !== refreshKey || previousWriteCount.current !== writeCount) {
      queryRuntime.invalidate({ key: runtimeKey });
    }
    previousRefreshKey.current = refreshKey;
    previousWriteCount.current = writeCount;
  }, [refreshKey, runtimeKey, writeCount]);

  const transactions = snapshot?.data ?? [];
  const hasSnapshot = snapshot?.data !== undefined;
  const isLoading = !hasSnapshot && (snapshot === undefined || snapshot.isRefreshing);
  const isRefreshing = hasSnapshot && snapshot?.isRefreshing === true;
  const error = snapshot?.error;

  const createTransaction = async (payload: CreateTransactionArgs) => {
    const t0 = Date.now();
    devFinanceLog('tx_create_start', {
      dayKey: payload.dayKey,
      kind: payload.kind,
      accountId: payload.accountId,
      amount: payload.amount,
      categoryId: payload.categoryId,
    });
    try {
      const { splitExpectedTotal: _, splitFinalize: __, ...cleanPayload } = payload;
      const result = await transactionRepository.create({
        userId: userId!,
        ...cleanPayload,
      } as Parameters<typeof transactionRepository.create>[0]);
      devFinanceLog('tx_create_ok', { ms: Date.now() - t0 });
      return result;
    } catch (e) {
      devFinanceLog('tx_create_fail', { ms: Date.now() - t0, error: String(e) });
      throw e;
    }
  };

  const updateTransaction = async (payload: UpdateTransactionArgs) => {
    const t0 = Date.now();
    devFinanceLog('tx_update_start', { transactionId: payload.transactionId, kind: payload.kind, amount: payload.amount });
    try {
      const { transactionId, ...rest } = payload;
      const data = Object.fromEntries(
        Object.entries(rest).map(([k, v]) => [k, v === null ? undefined : v]),
      ) as Parameters<typeof transactionRepository.update>[1];
      const result = await transactionRepository.update(transactionId, data);
      devFinanceLog('tx_update_ok', { ms: Date.now() - t0 });
      return result;
    } catch (e) {
      devFinanceLog('tx_update_fail', { ms: Date.now() - t0, error: String(e) });
      throw e;
    }
  };

  const deleteTransaction = async (transactionId: TransactionId) => {
    const t0 = Date.now();
    devFinanceLog('tx_delete_start', { transactionId });
    try {
      const result = await transactionRepository.deleteTransaction(transactionId);
      devFinanceLog('tx_delete_ok', { ms: Date.now() - t0 });
      return result;
    } catch (e) {
      devFinanceLog('tx_delete_fail', { ms: Date.now() - t0, error: String(e) });
      throw e;
    }
  };

  devFinanceLog('transactions_query', {
    monthKey: args.monthKey,
    txCount: transactions.length,
    accountId: args.accountId,
    categoryId: args.categoryId,
    kind: args.kind,
  });

  return {
    transactions,
    isLoading,
    isRefreshing,
    error,
    createTransaction,
    updateTransaction,
    deleteTransaction,
  };
}
