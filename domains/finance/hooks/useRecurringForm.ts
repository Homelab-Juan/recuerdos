import { useCallback, useState } from 'react';

import { useViewer } from '@/hooks/useViewer';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';

type RecurringFormRecurring = {
  recurringId: Id<'finance_recurring'>;
  name: string;
  amount: number;
  kind: 'income' | 'expense';
  dayOfMonth: number;
  hour: number;
  accountId: Id<'finance_accounts'>;
  categoryId: Id<'finance_categories'>;
  userId?: Id<'users'>;
  loanId?: Id<'finance_loans'>;
};

export type UseRecurringFormReturn = {
  name: string;
  setName: (value: string) => void;
  amount: string;
  setAmount: (value: string) => void;
  kind: 'income' | 'expense';
  setKind: (value: 'income' | 'expense') => void;
  dayOfMonth: string;
  setDayOfMonth: (value: string) => void;
  isLastDay: boolean;
  setIsLastDay: (value: boolean) => void;
  hour: string;
  setHour: (value: string) => void;
  accountId: Id<'finance_accounts'> | undefined;
  setAccountId: (value: Id<'finance_accounts'> | undefined) => void;
  categoryId: Id<'finance_categories'> | undefined;
  setCategoryId: (value: Id<'finance_categories'> | undefined) => void;
  error: string | null;
  isSubmitting: boolean;
  isDeleting: boolean;
  isEditing: boolean;
  isOwned: boolean;
  loanId: Id<'finance_loans'> | null;
  resetForm: () => void;
  loadForEditing: (recurring: RecurringFormRecurring) => void;
  handleSubmit: () => Promise<boolean>;
  handleDelete: () => Promise<boolean>;
};

const INITIAL_STATE = {
  name: '',
  amount: '',
  kind: 'expense' as const,
  dayOfMonth: '1',
  isLastDay: false,
  hour: '0',
  accountId: undefined as Id<'finance_accounts'> | undefined,
  categoryId: undefined as Id<'finance_categories'> | undefined,
};

export function useRecurringForm(): UseRecurringFormReturn {
  const createRecurringMutation = useConvexMutation(api['finance/recurring'].createRecurring);
  const updateRecurringMutation = useConvexMutation(api['finance/recurring'].updateRecurring);
  const deleteRecurringMutation = useConvexMutation(api['finance/recurring'].deleteRecurring);
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [name, setName] = useState(INITIAL_STATE.name);
  const [amount, setAmount] = useState(INITIAL_STATE.amount);
  const [kind, setKind] = useState<UseRecurringFormReturn['kind']>(INITIAL_STATE.kind);
  const [dayOfMonth, setDayOfMonth] = useState(INITIAL_STATE.dayOfMonth);
  const [isLastDay, setIsLastDay] = useState(INITIAL_STATE.isLastDay);
  const [hour, setHour] = useState(INITIAL_STATE.hour);
  const [accountId, setAccountId] = useState<Id<'finance_accounts'> | undefined>(INITIAL_STATE.accountId);
  const [categoryId, setCategoryId] = useState<Id<'finance_categories'> | undefined>(INITIAL_STATE.categoryId);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [editingRecurringId, setEditingRecurringId] = useState<Id<'finance_recurring'> | null>(null);
  const [editingRecurringOwnerId, setEditingRecurringOwnerId] = useState<Id<'users'> | null>(null);
  const [editingRecurringLoanId, setEditingRecurringLoanId] = useState<Id<'finance_loans'> | null>(null);

  const isEditing = editingRecurringId !== null;
  const isOwned = !isEditing || editingRecurringOwnerId === currentUserId;

  const resetForm = useCallback(() => {
    setName(INITIAL_STATE.name);
    setAmount(INITIAL_STATE.amount);
    setKind(INITIAL_STATE.kind);
    setDayOfMonth(INITIAL_STATE.dayOfMonth);
    setIsLastDay(INITIAL_STATE.isLastDay);
    setHour(INITIAL_STATE.hour);
    setAccountId(INITIAL_STATE.accountId);
    setCategoryId(INITIAL_STATE.categoryId);
    setEditingRecurringId(null);
    setEditingRecurringOwnerId(null);
    setEditingRecurringLoanId(null);
    setError(null);
  }, []);

  const loadForEditing = useCallback((recurring: RecurringFormRecurring) => {
    setName(recurring.name);
    setKind(recurring.kind);
    setAmount(String(recurring.amount));
    setDayOfMonth(String(recurring.dayOfMonth));
    setIsLastDay(recurring.dayOfMonth === 0);
    setHour(String(recurring.hour).padStart(2, '0'));
    setAccountId(recurring.accountId);
    setCategoryId(recurring.categoryId);
    setEditingRecurringId(recurring.recurringId);
    setEditingRecurringOwnerId(recurring.userId ?? null);
    setEditingRecurringLoanId(recurring.loanId ?? null);
    setError(null);
  }, []);

  const handleDelete = useCallback(async () => {
    if (!editingRecurringId) return false;

    setIsDeleting(true);
    setError(null);

    try {
      await deleteRecurringMutation({ recurringId: editingRecurringId });
      resetForm();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar');
      return false;
    } finally {
      setIsDeleting(false);
    }
  }, [deleteRecurringMutation, editingRecurringId, resetForm]);

  const handleSubmit = useCallback(async () => {
    const parsedAmount = Number.parseFloat(amount.replace(',', '.'));
    const parsedDay = dayOfMonth === '0' ? 0 : Number.parseInt(dayOfMonth, 10);
    const parsedHour = Number.parseInt(hour, 10);

    if (!name.trim()) {
      setError('El nombre es obligatorio');
      return false;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('El importe no es válido');
      return false;
    }
    if (parsedDay < 0 || parsedDay > 31) {
      setError('El día del mes no es válido');
      return false;
    }
    if (!Number.isFinite(parsedHour) || parsedHour < 0 || parsedHour > 23) {
      setError('La hora debe ser entre 0 y 23');
      return false;
    }
    if (!accountId) {
      setError('Selecciona una cuenta');
      return false;
    }
    if (!categoryId) {
      setError('Selecciona una categoría');
      return false;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      if (editingRecurringId) {
        await updateRecurringMutation({
          recurringId: editingRecurringId,
          name: name.trim(),
          amount: parsedAmount,
          kind,
          dayOfMonth: parsedDay,
          hour: parsedHour,
          accountId,
          categoryId,
        });
        resetForm();
        return true;
      }

      await createRecurringMutation({
        name: name.trim(),
        amount: parsedAmount,
        kind,
        dayOfMonth: parsedDay,
        hour: parsedHour,
        accountId,
        categoryId,
      });
      resetForm();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar');
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [
    createRecurringMutation,
    updateRecurringMutation,
    accountId,
    amount,
    categoryId,
    dayOfMonth,
    editingRecurringId,
    hour,
    kind,
    name,
    resetForm,
  ]);

  return {
    name,
    setName,
    amount,
    setAmount,
    kind,
    setKind,
    dayOfMonth,
    setDayOfMonth,
    isLastDay,
    setIsLastDay,
    hour,
    setHour,
    accountId,
    setAccountId,
    categoryId,
    setCategoryId,
    error,
    isSubmitting,
    isDeleting,
    isEditing,
    isOwned,
    loanId: editingRecurringLoanId,
    resetForm,
    loadForEditing,
    handleSubmit,
    handleDelete,
  };
}
