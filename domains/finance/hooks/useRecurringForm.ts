import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';
import { useCallback, useState } from 'react';

import { useCurrentUserId } from '@/lib/auth';
import { recurringRepository } from '@/lib/repositories';
import type { AccountId, CategoryId, LoanId, RecurringId, UserId } from '@/lib/types/branded';
import { resolveIntervalAnchorMonth } from '../utils';

const currentMonthString = () => String(new Date().getMonth() + 1);

export type RecurringFrequency =
  | 'manual'
  | 'daily'
  | 'weekly'
  | 'semiMonthly'
  | 'monthly'
  | 'intervalMonths'
  | 'yearly'
  | 'intervalYears';

type RecurringFormRecurring = {
  recurringId: RecurringId;
  name: string;
  amount: number;
  kind: 'income' | 'expense';
  frequency: RecurringFrequency;
  dayOfMonth: number;
  dayOfWeek?: number;
  daysOfMonth?: number[];
  interval?: number;
  monthOfYear?: number;
  weekendRule?: 'none' | 'next' | 'previous';
  createdAt?: number;
  hour: number;
  accountId: AccountId;
  categoryId: CategoryId;
  userId?: UserId;
  loanId?: LoanId;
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
  weekendRule: 'none' | 'next' | 'previous';
  setWeekendRule: (value: 'none' | 'next' | 'previous') => void;
  hour: string;
  setHour: (value: string) => void;
  accountId: AccountId | undefined;
  setAccountId: (value: AccountId | undefined) => void;
  categoryId: CategoryId | undefined;
  setCategoryId: (value: CategoryId | undefined) => void;
  error: string | null;
  isSubmitting: boolean;
  isDeleting: boolean;
  isEditing: boolean;
  isOwned: boolean;
  loanId: LoanId | null;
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
  weekendRule: 'none' as 'none' | 'next' | 'previous',
  hour: '0',
  accountId: undefined as AccountId | undefined,
  categoryId: undefined as CategoryId | undefined,
};

export function useRecurringForm(): UseRecurringFormReturn {
  const currentUserId = useCurrentUserId();
  const [name, setName] = useState(INITIAL_STATE.name);
  const [amount, setAmount] = useState(INITIAL_STATE.amount);
  const [kind, setKind] = useState<UseRecurringFormReturn['kind']>(INITIAL_STATE.kind);
  const [frequency, setFrequencyState] = useState<RecurringFrequency>(INITIAL_STATE.frequency);
  const [dayOfMonth, setDayOfMonth] = useState(INITIAL_STATE.dayOfMonth);
  const [isLastDay, setIsLastDay] = useState(INITIAL_STATE.isLastDay);
  const [dayOfWeek, setDayOfWeek] = useState(INITIAL_STATE.dayOfWeek);
  const [daysOfMonth, setDaysOfMonth] = useState<[string, string]>(INITIAL_STATE.daysOfMonth);
  const [interval, setInterval] = useState(INITIAL_STATE.interval);
  const [monthOfYear, setMonthOfYear] = useState(INITIAL_STATE.monthOfYear);
  const [weekendRule, setWeekendRule] = useState<UseRecurringFormReturn['weekendRule']>(INITIAL_STATE.weekendRule);
  const [hour, setHour] = useState(INITIAL_STATE.hour);
  const [accountId, setAccountId] = useState<AccountId | undefined>(INITIAL_STATE.accountId);
  const [categoryId, setCategoryId] = useState<CategoryId | undefined>(INITIAL_STATE.categoryId);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [editingRecurringId, setEditingRecurringId] = useState<RecurringId | null>(null);
  const [editingRecurringOwnerId, setEditingRecurringOwnerId] = useState<UserId | null>(null);
  const [editingRecurringLoanId, setEditingRecurringLoanId] = useState<LoanId | null>(null);

  const isEditing = editingRecurringId !== null;
  const isOwned = !isEditing || editingRecurringOwnerId === currentUserId;

  const setFrequency = useCallback(
    (value: RecurringFrequency) => {
      setFrequencyState(value);
      if (value === 'intervalMonths' && !isEditing) {
        // Default a fresh "Cada N meses" anchor to the current month so the
        // preview shows a sensible set immediately.
        setMonthOfYear((prev) => (prev === INITIAL_STATE.monthOfYear ? currentMonthString() : prev));
      }
    },
    [isEditing],
  );

  const resetForm = useCallback(() => {
    setName(INITIAL_STATE.name);
    setAmount(INITIAL_STATE.amount);
    setKind(INITIAL_STATE.kind);
    setFrequencyState(INITIAL_STATE.frequency);
    setDayOfMonth(INITIAL_STATE.dayOfMonth);
    setIsLastDay(INITIAL_STATE.isLastDay);
    setDayOfWeek(INITIAL_STATE.dayOfWeek);
    setDaysOfMonth(INITIAL_STATE.daysOfMonth);
    setInterval(INITIAL_STATE.interval);
    setMonthOfYear(INITIAL_STATE.monthOfYear);
    setWeekendRule(INITIAL_STATE.weekendRule);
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
    setFrequencyState(recurring.frequency);
    setDayOfMonth(String(recurring.dayOfMonth));
    setIsLastDay(recurring.dayOfMonth === 0);
    setDayOfWeek(String(recurring.dayOfWeek ?? 1));
    setDaysOfMonth([
      String(recurring.daysOfMonth?.[0] ?? 1),
      String(recurring.daysOfMonth?.[1] ?? 15),
    ]);
    setInterval(String(recurring.interval ?? 2));
    if (recurring.frequency === 'intervalMonths') {
      // Pre-fill the anchor so the picker is never blank; self-heals legacy
      // rows (monthOfYear null) to their createdAt month on next save.
      const anchor = resolveIntervalAnchorMonth(recurring.monthOfYear, recurring.createdAt);
      setMonthOfYear(String(anchor));
    } else {
      setMonthOfYear(String(recurring.monthOfYear ?? 1));
    }
    setWeekendRule(recurring.weekendRule ?? 'none');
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
      await recurringRepository.deleteRecurring(editingRecurringId);
      resetForm();
      return true;
    } catch (err) {
      setError(resolveErrorMessage(err));
      return false;
    } finally {
      setIsDeleting(false);
    }
  }, [editingRecurringId, resetForm]);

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
    if (frequency === 'yearly' || frequency === 'intervalYears' || frequency === 'intervalMonths') {
      if (!Number.isFinite(parsedMonthOfYear) || parsedMonthOfYear < 1 || parsedMonthOfYear > 12) {
        setError('El mes no es válido');
        return false;
      }
    }

    setIsSubmitting(true);
    setError(null);

    try {
      if (editingRecurringId) {
        await recurringRepository.update(editingRecurringId, {
          name: name.trim(),
          amount: parsedAmount,
          kind,
          frequency,
          dayOfMonth: parsedDay,
          hour: parsedHour,
          accountId,
          categoryId,
          weekendRule,
          ...(frequency === 'weekly' ? { dayOfWeek: parsedDayOfWeek } : {}),
          ...(frequency === 'semiMonthly' ? { daysOfMonth: parsedDaysOfMonth } : {}),
          ...(frequency === 'intervalMonths' || frequency === 'intervalYears' ? { interval: parsedInterval } : {}),
          ...(frequency === 'yearly' || frequency === 'intervalYears' || frequency === 'intervalMonths' ? { monthOfYear: parsedMonthOfYear } : {}),
        });
        resetForm();
        return true;
      }

      await recurringRepository.create({
        userId: currentUserId!,
        name: name.trim(),
        amount: parsedAmount,
        kind,
        frequency,
        dayOfMonth: parsedDay,
        hour: parsedHour,
        accountId,
        categoryId,
        isActive: true,
        weekendRule,
        ...(frequency === 'weekly' ? { dayOfWeek: parsedDayOfWeek } : {}),
        ...(frequency === 'semiMonthly' ? { daysOfMonth: parsedDaysOfMonth } : {}),
        ...(frequency === 'intervalMonths' || frequency === 'intervalYears' ? { interval: parsedInterval } : {}),
        ...(frequency === 'yearly' || frequency === 'intervalYears' || frequency === 'intervalMonths' ? { monthOfYear: parsedMonthOfYear } : {}),
      });
      resetForm();
      return true;
    } catch (err) {
      setError(resolveErrorMessage(err));
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [
    currentUserId,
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
    weekendRule,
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
    weekendRule,
    setWeekendRule,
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
