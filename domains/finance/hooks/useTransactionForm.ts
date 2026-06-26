import { useCallback, useState } from 'react';

import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';
import { toDayKey } from '@/shared/utils/dateUtils';

import { devFinanceLog } from '../devLog';
import type { FinanceTransactionKind, FinanceTransactionRowItem } from '../types/finance.types';

type FinanceKindFull = FinanceTransactionKind;

// ── HH:mm (24h) helpers ────────────────────────────────────────────────────
//
// Mirrors the backend validator in convex/finance/validators.ts
// (HHMM_REGEX). Kept here (not imported from convex) because the form
// runs in the React Native bundle, not in the Convex runtime; sharing
// a constant across both would require a shared package.
const HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

function isValidHHMM(value: string): boolean {
  return HHMM_REGEX.test(value);
}

/** Current device wall-clock time formatted as HH:mm (24h). */
function getCurrentDeviceHHMM(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

type TransactionFormState = {
  editingId: Id<'finance_transactions'> | null;
  dayKey: string;
  kind: FinanceKindFull;
  accountId: Id<'finance_accounts'> | undefined;
  name: string;
  categoryText: string;
  categoryId: Id<'finance_categories'> | undefined;
  amountText: string;
  toAccountId: Id<'finance_accounts'> | undefined;
  storeId: Id<'finance_stores'> | undefined;
  recurringId: Id<'finance_recurring'> | undefined;
  loanId: Id<'finance_loans'> | undefined;
  // Wall-clock time-of-day (HH:mm in device tz). Empty string = user
  // cleared the field. On create, the empty string is sent as
  // `undefined`; on update, the empty string is sent as `null` to
  // clear the existing value.
  transactionTime: string;
};

type TransactionFormSubmitArgs = {
  dayKey: string;
  accountId: Id<'finance_accounts'>;
  name?: string;
  amount: number;
  categoryId?: Id<'finance_categories'>;
  kind: FinanceTransactionKind;
  toAccountId?: Id<'finance_accounts'>;
  storeId?: Id<'finance_stores'>;
  // `null` is the explicit "clear the field" sentinel for update.
  // Omit (`undefined`) on create, since the backend also accepts
  // undefined for "leave the doc field unset".
  transactionTime?: string | null;
};

const initialFormState: TransactionFormState = {
  editingId: null,
  dayKey: toDayKey(new Date()),
  kind: 'expense',
  accountId: undefined,
  name: '',
  categoryText: '',
  categoryId: undefined,
  amountText: '',
  toAccountId: undefined,
  storeId: undefined,
  recurringId: undefined,
  loanId: undefined,
  // The lazy initializer in useState() overrides this with the
  // current device HH:mm on first mount. We use the empty string
  // here as a stable type-friendly default; the override happens
  // before the user ever sees the form.
  transactionTime: '',
};

export type UseTransactionFormReturn = {
  // Form state
  editingId: Id<'finance_transactions'> | null;
  dayKey: string;
  kind: FinanceKindFull;
  accountId: Id<'finance_accounts'> | undefined;
  name: string;
  categoryText: string;
  categoryId: Id<'finance_categories'> | undefined;
  amountText: string;
  toAccountId: Id<'finance_accounts'> | undefined;
  storeId: Id<'finance_stores'> | undefined;
  splitGroupId: string;
  // Wall-clock time-of-day (HH:mm). Empty string = user cleared.
  transactionTime: string;
  recurringId: Id<'finance_recurring'> | undefined;
  loanId: Id<'finance_loans'> | undefined;

  // Derived values
  selectedAccount: { id: Id<'finance_accounts'>; name: string } | undefined;
  selectedCategory: { id: Id<'finance_categories'>; name: string } | undefined;
  /**
   * Flattened category tree, depth-first. Each entry has a `depth`
   * field (0 = root) so the picker can indent subcategories. Includes
   * leaves as well as parents, so the user can pick either.
   */
  parentCategories: ({ id: Id<'finance_categories'>; name: string; color?: string } & {
    depth: number;
  })[];
  accounts: { id: Id<'finance_accounts'>; name: string }[];
  stores: { id: Id<'finance_stores'>; name: string }[];

  // Setters
  setEditingId: (id: Id<'finance_transactions'> | null) => void;
  setDayKey: (dayKey: string) => void;
  setKind: (kind: FinanceKindFull) => void;
  setAccountId: (id: Id<'finance_accounts'> | undefined) => void;
  setName: (name: string) => void;
  setCategoryText: (id: Id<'finance_categories'> | undefined) => void;
  setCategoryId: (id: Id<'finance_categories'> | undefined) => void;
  setAmountText: (text: string) => void;
  setToAccountId: (id: Id<'finance_accounts'> | undefined) => void;
  setStoreId: (id: Id<'finance_stores'> | undefined) => void;
  setTransactionTime: (value: string) => void;
  setRecurringId: (id: Id<'finance_recurring'> | undefined) => void;
  setLoanId: (id: Id<'finance_loans'> | undefined) => void;

  // Actions
  setEditingTransaction: (tx: FinanceTransactionRowItem) => void;
  resetForm: () => void;
  onSubmit: () => Promise<Id<'finance_transactions'> | null>;
  handleDelete: () => Promise<Id<'finance_transactions'> | null>;

  // State
  isSubmitting: boolean;
  error: string | null;
};

export function useTransactionForm(
  accounts: { id: Id<'finance_accounts'>; name: string }[],
  parentCategories: ({ id: Id<'finance_categories'>; name: string; color?: string } & {
    depth: number;
  })[],
  stores: { id: Id<'finance_stores'>; name: string }[] = [],
  groupId?: Id<'finance_groups'>,
  onDelete?: (transactionId: Id<'finance_transactions'>) => Promise<void>,
): UseTransactionFormReturn {
  const createTransactionMutation = useConvexMutation(api["finance/transactions"].createTransaction);
  const updateTransactionMutation = useConvexMutation(api["finance/transactions"].updateTransaction);

  // Pre-fill the time field with the current device HH:mm on first
  // mount. The lazy initializer means the value is captured at the
  // exact moment the form is created (not at module load), so a user
  // who opens the form at 17:00 sees "17:00" and not the module-load
  // time from earlier in the day.
  const [formState, setFormState] = useState<TransactionFormState>(() => ({
    ...initialFormState,
    transactionTime: getCurrentDeviceHHMM(),
  }));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setEditingId = useCallback((id: Id<'finance_transactions'> | null) => {
    setFormState((prev) => ({ ...prev, editingId: id }));
  }, []);

  const setDayKey = useCallback((dayKey: string) => {
    setFormState((prev) => ({ ...prev, dayKey }));
  }, []);

  const setKind = useCallback((kind: FinanceKindFull) => {
    setFormState((prev) => ({ ...prev, kind }));
  }, []);

  const setAccountId = useCallback((id: Id<'finance_accounts'> | undefined) => {
    setFormState((prev) => ({ ...prev, accountId: id }));
  }, []);

  const setCategoryId = useCallback((id: Id<'finance_categories'> | undefined) => {
    setFormState((prev) => ({ ...prev, categoryId: id }));
  }, []);

  const setName = useCallback((name: string) => {
    setFormState((prev) => ({ ...prev, name }));
  }, []);

  const setAmountText = useCallback((text: string) => {
    setFormState((prev) => ({ ...prev, amountText: text }));
  }, []);

  const setToAccountId = useCallback((id: Id<'finance_accounts'> | undefined) => {
    setFormState((prev) => ({ ...prev, toAccountId: id }));
  }, []);

  const setStoreId = useCallback((id: Id<'finance_stores'> | undefined) => {
    setFormState((prev) => ({ ...prev, storeId: id }));
  }, []);

  const setTransactionTime = useCallback((value: string) => {
    setFormState((prev) => ({ ...prev, transactionTime: value }));
  }, []);

  const setRecurringId = useCallback((id: Id<'finance_recurring'> | undefined) => {
    setFormState((prev) => ({ ...prev, recurringId: id }));
  }, []);

  const setLoanId = useCallback((id: Id<'finance_loans'> | undefined) => {
    setFormState((prev) => ({ ...prev, loanId: id }));
  }, []);

  const resetForm = useCallback(() => {
    setFormState(initialFormState);
    setError(null);
  }, []);

  const selectedAccount = accounts.find((a) => a.id === formState.accountId);
  const selectedCategory = parentCategories.find((c) => c.id === formState.categoryId);

  const handleCategorySelect = useCallback(
    (categoryId: Id<'finance_categories'> | undefined) => {
      const cat = parentCategories.find((c) => c.id === categoryId);
      setFormState((prev) => ({
        ...prev,
        categoryId,
        categoryText: cat?.name ?? '',
      }));
    },
    [parentCategories],
  );

  const setEditingTransaction = useCallback((tx: FinanceTransactionRowItem) => {
    // For a split child row, the editor should target the parent
    // (children don't have their own editable transaction — the
    // parent is the row the user "tapped"). The composite `tx.tx.id`
    // is `${parentId}::${itemId}`; we resolve it back to the parent
    // id here so downstream code (form.editingId, useSplitItems,
    // updateTransaction) sees a real transaction id.
    const targetId = (tx.tx.isSplitChild && tx.tx.parentId ? tx.tx.parentId : tx.tx.id) as Id<'finance_transactions'>;
    devFinanceLog('setEditingTransaction_called', {
      txId: tx.tx.id,
      parentId: tx.tx.parentId,
      targetId,
      amount: tx.tx.amount,
      amountType: typeof tx.tx.amount,
      amountString: String(tx.tx.amount),
      kind: tx.tx.kind,
      dayKey: tx.tx.dayKey,
    });
    setFormState({
      editingId: targetId,
      dayKey: tx.tx.dayKey,
      kind: tx.tx.kind,
      accountId: tx.tx.accountId,
      name: tx.tx.name ?? '',
      categoryText: tx.categoryName,
      categoryId: tx.tx.categoryId,
      amountText: String(tx.tx.amount),
      toAccountId: tx.tx.toAccountId,
      storeId: tx.tx.storeId,
      recurringId: tx.tx.recurringId,
      loanId: tx.tx.loanId,
      transactionTime: tx.tx.transactionTime ?? '',
    });
  }, []);

  const onSubmit = useCallback(async () => {
    const amount = Number.parseFloat(formState.amountText.replace(',', '.'));
    if (!formState.accountId || !Number.isFinite(amount) || amount <= 0) {
      setError('Selecciona una cuenta y un importe válido.');
      return null;
    }
    if (formState.kind === 'transfer' && (!formState.toAccountId || formState.accountId === formState.toAccountId)) {
      setError('Selecciona una cuenta de destino diferente.');
      return null;
    }
    // Validate the time-of-day field if the user typed something. An
    // empty string is allowed (treated as "no time set"). The regex
    // is identical to the backend's HHMM_REGEX in
    // convex/finance/validators.ts; if the field is non-empty and
    // fails the regex, fail fast with a clear message instead of
    // letting the backend reject the write.
    const trimmedTime = formState.transactionTime.trim();
    if (trimmedTime && !isValidHHMM(trimmedTime)) {
      setError('La hora debe tener el formato HH:mm (24h).');
      return null;
    }

    setIsSubmitting(true);
    setError(null);

    const t0 = Date.now();
    devFinanceLog('form_submit_start', {
      editingId: formState.editingId,
      dayKey: formState.dayKey,
      kind: formState.kind,
      accountId: formState.accountId,
      categoryId: formState.categoryId,
      amount,
      groupId,
      toAccountId: formState.kind === 'transfer' ? formState.toAccountId : undefined,
      transactionTime: trimmedTime || undefined,
    });

    try {
      const payload: TransactionFormSubmitArgs & { groupId?: Id<'finance_groups'> } = {
        dayKey: formState.dayKey,
        accountId: formState.accountId,
        amount,
        ...(formState.editingId ? { name: formState.name } : formState.name ? { name: formState.name } : {}),
        ...(formState.kind !== 'initial_balance' && formState.categoryId ? { categoryId: formState.categoryId } : {}),
        kind: formState.kind,
        groupId,
        ...(formState.kind === 'transfer' && formState.toAccountId ? { toAccountId: formState.toAccountId } : {}),
        ...(formState.storeId ? { storeId: formState.storeId } : {}),
        ...(!formState.editingId && formState.recurringId ? { recurringId: formState.recurringId } : {}),
        ...(formState.loanId ? { loanId: formState.loanId } : {}),
        // TransactionTime: empty + create → omitted; empty + update →
        // null (clears the doc field); non-empty → set to the value.
        ...(trimmedTime
          ? { transactionTime: trimmedTime }
          : formState.editingId
            ? { transactionTime: null }
            : {}),
      };

      let result: { id: Id<'finance_transactions'> } | null = null;
      if (formState.editingId) {
        const updateResult = await updateTransactionMutation({ transactionId: formState.editingId, ...payload });
        devFinanceLog('form_update_ok', { ms: Date.now() - t0, result: updateResult });
        result = { id: formState.editingId };
      } else {
        const createResult = await createTransactionMutation(payload);
        devFinanceLog('form_create_ok', { ms: Date.now() - t0, result: createResult });
        // createTransaction returns { id: eventId }.
        result = createResult as { id: Id<'finance_transactions'> };
      }

      setFormState(initialFormState);
      devFinanceLog('form_submit_done', { ms: Date.now() - t0 });
      return result?.id ?? null;
    } catch (e) {
      devFinanceLog('form_submit_fail', { ms: Date.now() - t0, error: String(e) });
      const errorMessage = e instanceof Error ? e.message : (typeof e === 'object' && e !== null && 'message' in e ? String(e.message) : 'Failed to save transaction');
      const userFriendlyMessage = errorMessage.includes('mismo scope')
        ? 'La cuenta y la categoría deben ser del mismo ámbito (personal o grupo)'
        : errorMessage.includes('no encontrado')
          ? 'La cuenta o categoría seleccionada ya no está disponible'
          : errorMessage.includes('saldo inicial')
            ? 'El saldo inicial no se puede eliminar, solo modificar'
            : errorMessage;
      setError(userFriendlyMessage);
      return null;
    } finally {
      setIsSubmitting(false);
    }
  }, [formState, createTransactionMutation, updateTransactionMutation, groupId]);

  const handleDelete = useCallback(async () => {
    if (!formState.editingId || !onDelete) return null;
    setIsSubmitting(true);
    setError(null);
    try {
      await onDelete(formState.editingId);
      setFormState(initialFormState);
      return formState.editingId;
    } catch (e) {
      devFinanceLog('form_delete_fail', { error: String(e) });
      const errorMessage = e instanceof Error ? e.message : 'Failed to delete transaction';
      setError(errorMessage);
      return null;
    } finally {
      setIsSubmitting(false);
    }
  }, [formState.editingId, onDelete]);

  return {
    editingId: formState.editingId,
    dayKey: formState.dayKey,
    kind: formState.kind,
    accountId: formState.accountId,
    name: formState.name,
    categoryText: formState.categoryText,
    categoryId: formState.categoryId,
    amountText: formState.amountText,
    toAccountId: formState.toAccountId,
    storeId: formState.storeId,
    splitGroupId: '',
    transactionTime: formState.transactionTime,
    recurringId: formState.recurringId,
    loanId: formState.loanId,
    selectedAccount,
    selectedCategory,
    parentCategories,
    accounts,
    stores,
    setEditingId,
    setDayKey,
    setKind,
    setAccountId,
    setCategoryText: handleCategorySelect,
    setCategoryId,
    setName,
    setAmountText,
    setToAccountId,
    setStoreId,
    setTransactionTime,
    setRecurringId,
    setLoanId,
    setEditingTransaction,
    resetForm,
    onSubmit,
    handleDelete,
    isSubmitting,
    error,
  };
}
