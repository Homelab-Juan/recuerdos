import { useMemo } from 'react';

import { useCachedQuery } from '@/hooks/useCachedQuery';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';

import type { FinanceTransactionKind } from '../types/finance.types';

import { useFinanceScope } from './useFinanceScope';

type UseTransactionsArgs = {
  monthKey?: string;
  accountId?: Id<'trackerItems'>;
  categoryId?: Id<'trackerItems'>;
  kind?: FinanceTransactionKind;
  splitGroupId?: string;
};

type CreateTransactionArgs = {
  groupId?: Id<'finance_groups'>;
  dayKey: string;
  occurredAt?: number;
  accountId: Id<'trackerItems'>;
  amount: number;
  categoryId: Id<'trackerItems'>;
  kind: FinanceTransactionKind;
  toAccountId?: Id<'trackerItems'>;
  loanId?: Id<'trackerItems'>;
  savingId?: Id<'trackerItems'>;
  splitGroupId?: string;
  splitExpectedTotal?: number;
  splitFinalize?: boolean;
  participants?: Array<{ userId: Id<'users'>; share: number }>;
  externalRef?: string;
  tags?: string[];
  receiptPath?: string;
};

type UpdateTransactionArgs = {
  transactionId: Id<'trackerEvents'>;
  groupId?: Id<'finance_groups'>;
  dayKey?: string;
  occurredAt?: number;
  accountId?: Id<'trackerItems'>;
  amount?: number;
  categoryId?: Id<'trackerItems'>;
  kind?: FinanceTransactionKind;
  toAccountId?: Id<'trackerItems'> | null;
  loanId?: Id<'trackerItems'> | null;
  savingId?: Id<'trackerItems'> | null;
  splitGroupId?: string | null;
  participants?: Array<{ userId: Id<'users'>; share: number }> | null;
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
    return await createTx({
      ...payload,
      groupId: scopeQueryParams.scope === 'group' ? scopeQueryParams.groupId : undefined,
    });
  };

  const updateTransaction = async (payload: UpdateTransactionArgs) => {
    return await updateTx(payload);
  };

  const softDeleteTransaction = async (transactionId: Id<'trackerEvents'>) => {
    return await deleteTx({ transactionId });
  };

  return {
    transactions,
    createTransaction,
    updateTransaction,
    softDeleteTransaction,
  };
}
