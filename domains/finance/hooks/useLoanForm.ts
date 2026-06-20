import { useCallback, useState } from 'react';

import { useViewer } from '@/hooks/useViewer';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';
import { toDayKey } from '@/utils/dateUtils';

import type { RecurringFrequency } from './useRecurringForm';

type LoanFormLoan = {
  loanId: Id<'finance_loans'>;
  name: string;
  principal: number;
  interestRate: number;
  termMonths: number;
  startDate: string;
  type: 'external' | 'internal';
  accountId?: Id<'finance_accounts'>;
  userId?: Id<'users'>;
  recurringId?: Id<'finance_recurring'>;
  dayOfMonth?: number;
  categoryId?: Id<'finance_categories'>;
  frequency?: RecurringFrequency;
  dayOfWeek?: number;
  daysOfMonth?: number[];
  interval?: number;
  monthOfYear?: number;
};

export type UseLoanFormReturn = {
  name: string;
  setName: (value: string) => void;
  principal: string;
  setPrincipal: (value: string) => void;
  interestRate: string;
  setInterestRate: (value: string) => void;
  termMonths: string;
  setTermMonths: (value: string) => void;
  startDate: string;
  setStartDate: (value: string) => void;
  type: 'external' | 'internal';
  setType: (value: 'external' | 'internal') => void;
  accountId: Id<'finance_accounts'> | undefined;
  setAccountId: (value: Id<'finance_accounts'> | undefined) => void;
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
  categoryId: Id<'finance_categories'> | undefined;
  setCategoryId: (value: Id<'finance_categories'> | undefined) => void;
  /**
   * Normalize a raw account name for display in the picker. The raw value
   * is still sent to the mutation; this is purely a UI helper for the
   * legacy 'credito' → 'Crédito' case until the data is migrated.
   */
  displayAccountName: (name: string) => string;
  error: string | null;
  isSubmitting: boolean;
  isDeleting: boolean;
  isEditing: boolean;
  isOwned: boolean;
  resetForm: () => void;
  loadForEditing: (loan: LoanFormLoan) => void;
  handleSubmit: () => Promise<boolean>;
  handleDelete: () => Promise<boolean>;
};

const INITIAL_STATE = {
  name: '',
  principal: '',
  interestRate: '',
  termMonths: '',
  startDate: toDayKey(new Date()),
  type: 'external' as const,
  accountId: undefined as Id<'finance_accounts'> | undefined,
  frequency: 'monthly' as RecurringFrequency,
  dayOfMonth: '1',
  isLastDay: false,
  dayOfWeek: '1',
  daysOfMonth: ['1', '15'] as [string, string],
  interval: '2',
  monthOfYear: '1',
  categoryId: undefined as Id<'finance_categories'> | undefined,
};

export function useLoanForm(): UseLoanFormReturn {
  const createLoanMutation = useConvexMutation(api['finance/loans'].createLoan);
  const updateLoanMutation = useConvexMutation(api['finance/loans'].updateLoan);
  const deleteLoanMutation = useConvexMutation(api['finance/loans'].deleteLoan);
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [name, setName] = useState(INITIAL_STATE.name);
  const [principal, setPrincipal] = useState(INITIAL_STATE.principal);
  const [interestRate, setInterestRate] = useState(INITIAL_STATE.interestRate);
  const [termMonths, setTermMonths] = useState(INITIAL_STATE.termMonths);
  const [startDate, setStartDate] = useState(INITIAL_STATE.startDate);
  const [type, setType] = useState<UseLoanFormReturn['type']>(INITIAL_STATE.type);
  const [accountId, setAccountId] = useState<Id<'finance_accounts'> | undefined>(INITIAL_STATE.accountId);
  const [frequency, setFrequency] = useState<RecurringFrequency>(INITIAL_STATE.frequency);
  const [dayOfMonth, setDayOfMonth] = useState(INITIAL_STATE.dayOfMonth);
  const [isLastDay, setIsLastDay] = useState(INITIAL_STATE.isLastDay);
  const [dayOfWeek, setDayOfWeek] = useState(INITIAL_STATE.dayOfWeek);
  const [daysOfMonth, setDaysOfMonth] = useState<[string, string]>(INITIAL_STATE.daysOfMonth);
  const [interval, setInterval] = useState(INITIAL_STATE.interval);
  const [monthOfYear, setMonthOfYear] = useState(INITIAL_STATE.monthOfYear);
  const [categoryId, setCategoryId] = useState<Id<'finance_categories'> | undefined>(INITIAL_STATE.categoryId);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [editingLoanId, setEditingLoanId] = useState<Id<'finance_loans'> | null>(null);
  const [editingLoanOwnerId, setEditingLoanOwnerId] = useState<Id<'users'> | null>(null);

  const isEditing = editingLoanId !== null;
  const isOwned = !isEditing || editingLoanOwnerId === currentUserId;

  const resetForm = useCallback(() => {
    setName(INITIAL_STATE.name);
    setPrincipal(INITIAL_STATE.principal);
    setInterestRate(INITIAL_STATE.interestRate);
    setTermMonths(INITIAL_STATE.termMonths);
    setStartDate(INITIAL_STATE.startDate);
    setType(INITIAL_STATE.type);
    setAccountId(INITIAL_STATE.accountId);
    setFrequency(INITIAL_STATE.frequency);
    setDayOfMonth(INITIAL_STATE.dayOfMonth);
    setIsLastDay(INITIAL_STATE.isLastDay);
    setDayOfWeek(INITIAL_STATE.dayOfWeek);
    setDaysOfMonth(INITIAL_STATE.daysOfMonth);
    setInterval(INITIAL_STATE.interval);
    setMonthOfYear(INITIAL_STATE.monthOfYear);
    setCategoryId(INITIAL_STATE.categoryId);
    setEditingLoanId(null);
    setEditingLoanOwnerId(null);
    setError(null);
  }, []);

  const loadForEditing = useCallback((loan: LoanFormLoan) => {
    setName(loan.name);
    setType(loan.type);
    setPrincipal(String(loan.principal));
    setInterestRate(String(loan.interestRate));
    setTermMonths(String(loan.termMonths));
    setStartDate(loan.startDate);
    setAccountId(loan.accountId);
    setFrequency(loan.frequency ?? 'monthly');
    setDayOfMonth(loan.dayOfMonth !== undefined ? String(loan.dayOfMonth) : '1');
    setIsLastDay(loan.dayOfMonth === 0);
    setDayOfWeek(String(loan.dayOfWeek ?? 1));
    setDaysOfMonth([
      String(loan.daysOfMonth?.[0] ?? 1),
      String(loan.daysOfMonth?.[1] ?? 15),
    ]);
    setInterval(String(loan.interval ?? 2));
    setMonthOfYear(String(loan.monthOfYear ?? 1));
    setCategoryId(loan.categoryId);
    setEditingLoanId(loan.loanId);
    setEditingLoanOwnerId(loan.userId ?? null);
    setError(null);
  }, []);

  const handleDelete = useCallback(async () => {
    if (!editingLoanId) return false;

    setIsDeleting(true);
    setError(null);

    try {
      await deleteLoanMutation({ loanId: editingLoanId });
      resetForm();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar el préstamo');
      return false;
    } finally {
      setIsDeleting(false);
    }
  }, [deleteLoanMutation, editingLoanId, resetForm]);

  const handleSubmit = useCallback(async () => {
    const parsedPrincipal = Number.parseFloat(principal.replace(',', '.'));
    const parsedInterestRate = Number.parseFloat(interestRate.replace(',', '.'));
    const parsedTermMonths = Number.parseInt(termMonths, 10);
    const parsedDay = isLastDay ? 0 : Number.parseInt(dayOfMonth, 10);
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
    if (!Number.isFinite(parsedPrincipal) || parsedPrincipal <= 0) {
      setError('El principal no es válido');
      return false;
    }
    if (!Number.isFinite(parsedInterestRate)) {
      setError('El interés no es válido');
      return false;
    }
    if (!Number.isFinite(parsedTermMonths) || parsedTermMonths <= 0) {
      setError('El plazo no es válido');
      return false;
    }
    if (!accountId) {
      setError('Selecciona una cuenta');
      return false;
    }
    if (!categoryId) {
      setError('Selecciona una categoría para el pago recurrente');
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
        principal: parsedPrincipal,
        interestRate: parsedInterestRate,
        termMonths: parsedTermMonths,
        startDate,
        type,
        accountId,
        dayOfMonth: parsedDay,
        categoryId,
        frequency,
        ...(frequency === 'weekly' ? { dayOfWeek: parsedDayOfWeek } : {}),
        ...(frequency === 'semiMonthly' ? { daysOfMonth: parsedDaysOfMonth } : {}),
        ...(frequency === 'intervalMonths' || frequency === 'intervalYears' ? { interval: parsedInterval } : {}),
        ...(frequency === 'yearly' || frequency === 'intervalYears' ? { monthOfYear: parsedMonthOfYear } : {}),
      };

      if (editingLoanId) {
        await updateLoanMutation({
          loanId: editingLoanId,
          ...baseArgs,
        });
        resetForm();
        return true;
      }

      await createLoanMutation(baseArgs);
      resetForm();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el préstamo');
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [
    createLoanMutation,
    updateLoanMutation,
    accountId,
    categoryId,
    dayOfMonth,
    dayOfWeek,
    daysOfMonth,
    editingLoanId,
    frequency,
    interestRate,
    interval,
    isLastDay,
    monthOfYear,
    name,
    principal,
    resetForm,
    startDate,
    termMonths,
    type,
  ]);

  return {
    name,
    setName,
    principal,
    setPrincipal,
    interestRate,
    setInterestRate,
    termMonths,
    setTermMonths,
    startDate,
    setStartDate,
    type,
    setType,
    accountId,
    setAccountId,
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
    categoryId,
    setCategoryId,
    // TODO(data-model): remove once the seed/migration cleans up legacy
    // values like 'credito' → 'Crédito'. The raw name is still sent to
    // the mutation; only the picker UI is normalized.
    displayAccountName: (name: string): string =>
      name.trim().toLowerCase() === 'credito' ? 'Crédito' : name,
    error,
    isSubmitting,
    isDeleting,
    isEditing,
    isOwned,
    resetForm,
    loadForEditing,
    handleSubmit,
    handleDelete,
  };
}
