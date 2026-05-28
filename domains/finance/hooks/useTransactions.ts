import { useMemo } from 'react';

import { useCachedQuery } from '@/hooks/useCachedQuery';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';

import type { FinanceTransactionKind } from '../types/finance.types';

import { devFinanceLog } from '../devLog';
import { useFinanceScope } from './useFinanceScope';

type UseTransactionsArgs = {
  monthKey?: string;
  accountId?: Id<'finance_accounts'>;
  categoryId?: Id<'finance_categories'>;
  kind?: FinanceTransactionKind;
  splitGroupId?: string;
};

type CreateTransactionArgs = {
  groupId?: Id<'finance_groups'>;
  dayKey: string;
  occurredAt?: number;
  accountId: Id<'finance_accounts'>;
  amount: number;
  categoryId?: Id<'finance_categories'>;
  kind: FinanceTransactionKind;
  toAccountId?: Id<'finance_accounts'>;
  loanId?: Id<'finance_loans'>;
  savingId?: Id<'finance_savings'>;
  splitGroupId?: string;
  splitExpectedTotal?: number;
  splitFinalize?: boolean;
  participants?: { userId: Id<'users'>; share: number }[];
  externalRef?: string;
  tags?: string[];
  receiptPath?: string;
};

type UpdateTransactionArgs = {
  transactionId: Id<'finance_transactions'>;
  groupId?: Id<'finance_groups'>;
  dayKey?: string;
  occurredAt?: number;
  accountId?: Id<'finance_accounts'>;
  amount?: number;
  categoryId?: Id<'finance_categories'>;
  kind?: FinanceTransactionKind;
  toAccountId?: Id<'finance_accounts'> | null;
  loanId?: Id<'finance_loans'> | null;
  savingId?: Id<'finance_savings'> | null;
  splitGroupId?: string | null;
  participants?: { userId: Id<'users'>; share: number }[] | null;
  externalRef?: string | null;
  tags?: string[];
  receiptPath?: string | null;
};

export function useTransactions(args: UseTransactionsArgs) {
  const createTx = useConvexMutation(api["finance/transactions"].createTransaction);
  const updateTx = useConvexMutation(api["finance/transactions"].updateTransaction);
  const deleteTx = useConvexMutation(api["finance/transactions"].softDeleteTransaction);
  const { getScopeQueryParams } = useFinanceScope();
  const scopeQueryParams = useMemo(() => getScopeQueryParams(), [getScopeQueryParams]);

  const queryArgs = useMemo(
    () => ({
      ...scopeQueryParams,
      monthKey: args.monthKey,
      accountId: args.accountId,
      categoryId: args.categoryId,
      kind: args.kind,
      splitGroupId: args.splitGroupId,
    }),
    [
      args.accountId,
      args.categoryId,
      args.kind,
      args.monthKey,
      args.splitGroupId,
      scopeQueryParams.groupId,
      scopeQueryParams.scope,
    ],
  );

  const transactions = useCachedQuery(api["finance/transactions"].listTransactions, queryArgs);

  const createTransaction = async (payload: CreateTransactionArgs) => {
    const t0 = Date.now();
    try {
      const result = await createTx({
        ...payload,
        groupId: scopeQueryParams.scope === 'group' ? scopeQueryParams.groupId : undefined,
      });
      if (__DEV__) {
        console.log('[finance] tx_create_ok', { ms: Date.now() - t0 });
      }
      return result;
    } catch (e) {
      if (__DEV__) {
        console.log('[finance] tx_create_fail', { ms: Date.now() - t0, error: String(e) });
      }
      throw e;
    }
  };

  const updateTransaction = async (payload: UpdateTransactionArgs) => {
    const t0 = Date.now();
    try {
      const result = await updateTx(payload);
      if (__DEV__) {
        console.log('[finance] tx_update_ok', { ms: Date.now() - t0 });
      }
      return result;
    } catch (e) {
      if (__DEV__) {
        console.log('[finance] tx_update_fail', { ms: Date.now() - t0, error: String(e) });
      }
      throw e;
    }
  };

  const softDeleteTransaction = async (transactionId: Id<'finance_transactions'>) => {
    const t0 = Date.now();
    try {
      const result = await deleteTx({ transactionId });
      if (__DEV__) {
        console.log('[finance] tx_delete_ok', { ms: Date.now() - t0 });
      }
      return result;
    } catch (e) {
      if (__DEV__) {
        console.log('[finance] tx_delete_fail', { ms: Date.now() - t0, error: String(e) });
      }
      throw e;
    }
  };

  const isLoading = transactions === undefined;

  if (__DEV__) {
    devFinanceLog('transactions_query', {
      monthKey: args.monthKey,
      txCount: transactions?.length ?? 0,
    });
  }

  return {
    transactions,
    isLoading,
    createTransaction,
    updateTransaction,
    softDeleteTransaction,
  };
}
