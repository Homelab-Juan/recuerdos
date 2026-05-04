import { useCallback, useState } from 'react';

import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';
import { toDayKey } from '@/utils/dateUtils';

import type { FinanceTransactionKind, FinanceTransactionRowItem } from '../types/finance.types';
import { devFinanceLog } from '../devLog';

type FinanceKindFull = FinanceTransactionKind;

type TransactionFormState = {
  editingId: Id<'trackerEvents'> | null;
  dayKey: string;
  kind: FinanceKindFull;
  accountId: Id<'trackerItems'> | undefined;
  categoryText: string;
  categoryId: Id<'trackerItems'> | undefined;
  amountText: string;
  toAccountId: Id<'trackerItems'> | undefined;
  splitGroupId: string;
};

type TransactionFormSubmitArgs = {
  dayKey: string;
  accountId: Id<'trackerItems'>;
  amount: number;
  categoryId: Id<'trackerItems'>;
  kind: FinanceTransactionKind;
  toAccountId?: Id<'trackerItems'>;
  splitGroupId?: string;
};

const initialFormState: TransactionFormState = {
  editingId: null,
  dayKey: toDayKey(new Date()),
  kind: 'expense',
  accountId: undefined,
  categoryText: '',
  categoryId: undefined,
  amountText: '',
  toAccountId: undefined,
  splitGroupId: '',
};

export type UseTransactionFormReturn = {
  // Form state
  editingId: Id<'trackerEvents'> | null;
  dayKey: string;
  kind: FinanceKindFull;
  accountId: Id<'trackerItems'> | undefined;
  categoryText: string;
  categoryId: Id<'trackerItems'> | undefined;
  amountText: string;
  toAccountId: Id<'trackerItems'> | undefined;
  splitGroupId: string;

  // Derived values
  selectedAccount: { id: Id<'trackerItems'>; name: string } | undefined;

  // Setters
  setEditingId: (id: Id<'trackerEvents'> | null) => void;
  setDayKey: (dayKey: string) => void;
  setKind: (kind: FinanceKindFull) => void;
  setAccountId: (id: Id<'trackerItems'> | undefined) => void;
  setCategoryText: (text: string) => void;
  setCategoryId: (id: Id<'trackerItems'> | undefined) => void;
  setAmountText: (text: string) => void;
  setToAccountId: (id: Id<'trackerItems'> | undefined) => void;
  setSplitGroupId: (id: string) => void;

  // Handlers for UI interactions
  handleAccountCycle: () => void;
  handleToAccountCycle: () => void;

  // Actions
  setEditingTransaction: (tx: FinanceTransactionRowItem) => void;
  resetForm: () => void;
  onSubmit: () => Promise<void>;

  // State
  isSubmitting: boolean;
  error: string | null;
};

export function useTransactionForm(
  accounts: { id: Id<'trackerItems'>; name: string }[],
  leafCategories: { id: Id<'trackerItems'>; name: string }[]
): UseTransactionFormReturn {
  const createTransactionMutation = useConvexMutation(api["finance/transactions"].createTransaction);
  const updateTransactionMutation = useConvexMutation(api["finance/transactions"].updateTransaction);

  const [formState, setFormState] = useState<TransactionFormState>(initialFormState);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setEditingId = useCallback((id: Id<'trackerEvents'> | null) => {
    setFormState((prev) => ({ ...prev, editingId: id }));
  }, []);

  const setDayKey = useCallback((dayKey: string) => {
    setFormState((prev) => ({ ...prev, dayKey }));
  }, []);

  const setKind = useCallback((kind: FinanceKindFull) => {
    setFormState((prev) => ({ ...prev, kind }));
  }, []);

  const setAccountId = useCallback((id: Id<'trackerItems'> | undefined) => {
    setFormState((prev) => ({ ...prev, accountId: id }));
  }, []);

  const setCategoryText = useCallback((text: string) => {
    setFormState((prev) => ({ ...prev, categoryText: text }));
  }, []);

  const setCategoryId = useCallback((id: Id<'trackerItems'> | undefined) => {
    setFormState((prev) => ({ ...prev, categoryId: id }));
  }, []);

  const setAmountText = useCallback((text: string) => {
    setFormState((prev) => ({ ...prev, amountText: text }));
  }, []);

  const setToAccountId = useCallback((id: Id<'trackerItems'> | undefined) => {
    setFormState((prev) => ({ ...prev, toAccountId: id }));
  }, []);

  const setSplitGroupId = useCallback((id: string) => {
    setFormState((prev) => ({ ...prev, splitGroupId: id }));
  }, []);

  const resetForm = useCallback(() => {
    setFormState(initialFormState);
    setError(null);
  }, []);

  const selectedAccount = accounts.find((a) => a.id === formState.accountId);

  const handleCategoryTextChange = useCallback(
    (text: string) => {
      setFormState((prev) => ({ ...prev, categoryText: text }));
      const match = leafCategories.find((c) => c.name.toLowerCase().startsWith(text.toLowerCase()));
      setFormState((prev) => ({ ...prev, categoryId: match?.id }));
    },
    [leafCategories]
  );

  const handleAccountCycle = useCallback(() => {
    const list = accounts;
    if (list.length === 0) return;
    const idx = list.findIndex((a) => a.id === formState.accountId);
    const nextAccount = list[(idx + 1) % list.length];
    setFormState((prev) => ({ ...prev, accountId: nextAccount.id }));
  }, [accounts, formState.accountId]);

  const handleToAccountCycle = useCallback(() => {
    const list = accounts.filter((a) => a.id !== formState.accountId);
    if (list.length === 0) return;
    const idx = list.findIndex((a) => a.id === formState.toAccountId);
    const nextAccount = list[(idx + 1) % list.length];
    setFormState((prev) => ({ ...prev, toAccountId: nextAccount.id }));
  }, [accounts, formState.accountId, formState.toAccountId]);

  const setEditingTransaction = useCallback((tx: FinanceTransactionRowItem) => {
    setFormState({
      editingId: tx.tx.id,
      dayKey: tx.tx.dayKey,
      kind: tx.tx.kind,
      accountId: tx.tx.accountId,
      categoryText: tx.categoryName,
      categoryId: tx.tx.categoryId,
      amountText: String(tx.tx.amount),
      toAccountId: tx.tx.toAccountId,
      splitGroupId: tx.tx.splitGroupId ?? '',
    });
  }, []);

  const onSubmit = useCallback(async () => {
    const amount = Number.parseFloat(formState.amountText.replace(',', '.'));
    if (!formState.accountId || !Number.isFinite(amount) || amount <= 0) return;
    if (!formState.categoryId) return;
    if (formState.kind === 'transfer' && (!formState.toAccountId || formState.accountId === formState.toAccountId)) return;

    setIsSubmitting(true);
    setError(null);

    const t0 = Date.now();

    try {
      const payload: TransactionFormSubmitArgs = {
        dayKey: formState.dayKey,
        accountId: formState.accountId,
        amount,
        categoryId: formState.categoryId,
        kind: formState.kind,
        ...(formState.kind === 'transfer' && formState.toAccountId ? { toAccountId: formState.toAccountId } : {}),
        ...(formState.splitGroupId.trim() ? { splitGroupId: formState.splitGroupId.trim() } : {}),
      };

      if (formState.editingId) {
        await updateTransactionMutation({ transactionId: formState.editingId, ...payload });
        devFinanceLog('form_update_ok', { ms: Date.now() - t0 });
      } else {
        await createTransactionMutation(payload);
        devFinanceLog('form_create_ok', { ms: Date.now() - t0 });
      }

      setFormState(initialFormState);
    } catch (e) {
      devFinanceLog('form_submit_fail', { ms: Date.now() - t0, error: String(e) });
      setError(e instanceof Error ? e.message : 'Failed to save transaction');
    } finally {
      setIsSubmitting(false);
    }
  }, [formState, createTransactionMutation, updateTransactionMutation]);

  return {
    editingId: formState.editingId,
    dayKey: formState.dayKey,
    kind: formState.kind,
    accountId: formState.accountId,
    categoryText: formState.categoryText,
    categoryId: formState.categoryId,
    amountText: formState.amountText,
    toAccountId: formState.toAccountId,
    splitGroupId: formState.splitGroupId,
    selectedAccount,
    setEditingId,
    setDayKey,
    setKind,
    setAccountId,
    setCategoryText: handleCategoryTextChange,
    setCategoryId,
    setAmountText,
    setToAccountId,
    setSplitGroupId,
    handleAccountCycle,
    handleToAccountCycle,
    setEditingTransaction,
    resetForm,
    onSubmit,
    isSubmitting,
    error,
  };
}