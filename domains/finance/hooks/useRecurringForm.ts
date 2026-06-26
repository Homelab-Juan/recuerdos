import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';
import { useCallback, useState } from 'react';

import { useViewer } from '@/shared/hooks/useViewer';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';

export type RecurringFrequency =
  | 'daily'
  | 'weekly'
  | 'semiMonthly'
  | 'monthly'
  | 'intervalMonths'
  | 'yearly'
  | 'intervalYears';

type RecurringFormRecurring = {
  recurringId: Id<'finance_recurring'>;
  name: string;
  amount: number;
  kind: 'income' | 'expense';
  frequency: RecurringFrequency;
  dayOfMonth: number;
  dayOfWeek?: number;
  daysOfMonth?: number[];
  interval?: number;
  monthOfYear?: number;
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
  frequency: RecurringFrequency;
  setFrequency: (value: RecurringFrequency) => void;
  dayOfMonth: string;
  setDayOfMonth: (value: string) => void;
  isLastDay: boolean;
  setIsLastDay: (value: boolean) => void;
  dayOfWeek: string;
  setDayOfWeek: (value: string) => void;
  daysOfMonth: [string, string];
  setDaysOfMonth: (value: [string, string]) => void;
  interval: string;
  setInterval: (value: string) => void;
  monthOfYear: string;
  setMonthOfYear: (value: string) => void;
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
  frequency: 'monthly' as RecurringFrequency,
  dayOfMonth: '1',
  isLastDay: false,
  dayOfWeek: '1',
  daysOfMonth: ['1', '15'] as [string, string],
  interval: '2',
  monthOfYear: '1',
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
  const [frequency, setFrequency] = useState<RecurringFrequency>(INITIAL_STATE.frequency);
  const [dayOfMonth, setDayOfMonth] = useState(INITIAL_STATE.dayOfMonth);
  const [isLastDay, setIsLastDay] = useState(INITIAL_STATE.isLastDay);
  const [dayOfWeek, setDayOfWeek] = useState(INITIAL_STATE.dayOfWeek);
  const [daysOfMonth, setDaysOfMonth] = useState<[string, string]>(INITIAL_STATE.daysOfMonth);
  const [interval, setInterval] = useState(INITIAL_STATE.interval);
  const [monthOfYear, setMonthOfYear] = useState(INITIAL_STATE.monthOfYear);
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
    setFrequency(INITIAL_STATE.frequency);
    setDayOfMonth(INITIAL_STATE.dayOfMonth);
    setIsLastDay(INITIAL_STATE.isLastDay);
    setDayOfWeek(INITIAL_STATE.dayOfWeek);
    setDaysOfMonth(INITIAL_STATE.daysOfMonth);
    setInterval(INITIAL_STATE.interval);
    setMonthOfYear(INITIAL_STATE.monthOfYear);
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
    setFrequency(recurring.frequency);
    setDayOfMonth(String(recurring.dayOfMonth));
    setIsLastDay(recurring.dayOfMonth === 0);
    setDayOfWeek(String(recurring.dayOfWeek ?? 1));
    setDaysOfMonth([
      String(recurring.daysOfMonth?.[0] ?? 1),
      String(recurring.daysOfMonth?.[1] ?? 15),
    ]);
    setInterval(String(recurring.interval ?? 2));
    setMonthOfYear(String(recurring.monthOfYear ?? 1));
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
      setError(resolveErrorMessage(err));
      return false;
    } finally {
      setIsDeleting(false);
    }
  }, [deleteRecurringMutation, editingRecurringId, resetForm]);

  const handleSubmit = useCallback(async () => {
    const parsedAmount = Number.parseFloat(amount.replace(',', '.'));
    const parsedDay = dayOfMonth === '0' ? 0 : Number.parseInt(dayOfMonth, 10);
    const parsedHour = Number.parseInt(hour, 10);
    const parsedDayOfWeek = Number.parseInt(dayOfWeek, 10);
    const parsedDaysOfMonth: [number, number] = [
      Number.parseInt(daysOfMonth[0], 10),
      Number.parseInt(daysOfMonth[1], 10),
    ];
    const parsedInterval = Number.parseInt(interval, 10);
    const parsedMonthOfYear = Number.parseInt(monthOfYear, 10);

    if (!name.trim()) {
      setError('El nombre es obligatorio');
      return false;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('El importe no es válido');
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

    if (frequency === 'weekly') {
      if (!Number.isFinite(parsedDayOfWeek) || parsedDayOfWeek < 0 || parsedDayOfWeek > 6) {
        setError('El día de la semana no es válido');
        return false;
      }
    }
    if (frequency === 'semiMonthly') {
      if (!Number.isFinite(parsedDaysOfMonth[0]) || !Number.isFinite(parsedDaysOfMonth[1])) {
        setError('Los días del mes no son válidos');
        return false;
      }
    }
    if (frequency === 'intervalMonths' || frequency === 'intervalYears') {
      if (!Number.isFinite(parsedInterval) || parsedInterval < 2) {
        setError('El intervalo debe ser mayor que 1');
        return false;
      }
    }
    if (frequency === 'yearly' || frequency === 'intervalYears') {
      if (!Number.isFinite(parsedMonthOfYear) || parsedMonthOfYear < 1 || parsedMonthOfYear > 12) {
        setError('El mes no es válido');
        return false;
      }
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const baseArgs = {
        name: name.trim(),
        amount: parsedAmount,
        kind,
        frequency,
        dayOfMonth: parsedDay,
        hour: parsedHour,
        accountId,
        categoryId,
        ...(frequency === 'weekly' ? { dayOfWeek: parsedDayOfWeek } : {}),
        ...(frequency === 'semiMonthly' ? { daysOfMonth: parsedDaysOfMonth } : {}),
        ...(frequency === 'intervalMonths' || frequency === 'intervalYears' ? { interval: parsedInterval } : {}),
        ...(frequency === 'yearly' || frequency === 'intervalYears' ? { monthOfYear: parsedMonthOfYear } : {}),
      };

      if (editingRecurringId) {
        await updateRecurringMutation({
          recurringId: editingRecurringId,
          ...baseArgs,
        });
        resetForm();
        return true;
      }

      await createRecurringMutation(baseArgs);
      resetForm();
      return true;
    } catch (err) {
      setError(resolveErrorMessage(err));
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
    dayOfWeek,
    daysOfMonth,
    editingRecurringId,
    frequency,
    hour,
    interval,
    kind,
    monthOfYear,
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
    frequency,
    setFrequency,
    dayOfMonth,
    setDayOfMonth,
    isLastDay,
    setIsLastDay,
    dayOfWeek,
    setDayOfWeek,
    daysOfMonth,
    setDaysOfMonth,
    interval,
    setInterval,
    monthOfYear,
    setMonthOfYear,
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
