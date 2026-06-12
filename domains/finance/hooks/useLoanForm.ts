import { useCallback, useState } from 'react';

import { useViewer } from '@/hooks/useViewer';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';
import { toDayKey } from '@/utils/dateUtils';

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
  dayOfMonth: string;
  setDayOfMonth: (value: string) => void;
  isLastDay: boolean;
  setIsLastDay: (value: boolean) => void;
  categoryId: Id<'finance_categories'> | undefined;
  setCategoryId: (value: Id<'finance_categories'> | undefined) => void;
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
  dayOfMonth: '1',
  isLastDay: false,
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
  const [dayOfMonth, setDayOfMonth] = useState(INITIAL_STATE.dayOfMonth);
  const [isLastDay, setIsLastDay] = useState(INITIAL_STATE.isLastDay);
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
    setDayOfMonth(INITIAL_STATE.dayOfMonth);
    setIsLastDay(INITIAL_STATE.isLastDay);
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
    setDayOfMonth(loan.dayOfMonth !== undefined ? String(loan.dayOfMonth) : '1');
    setIsLastDay(loan.dayOfMonth === 0);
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
    if (parsedDay < 0 || parsedDay > 31) {
      setError('El día del mes no es válido');
      return false;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      if (editingLoanId) {
        await updateLoanMutation({
          loanId: editingLoanId,
          name: name.trim(),
          principal: parsedPrincipal,
          interestRate: parsedInterestRate,
          termMonths: parsedTermMonths,
          startDate,
          type,
          accountId,
          dayOfMonth: parsedDay,
          categoryId,
        });
        resetForm();
        return true;
      }

      await createLoanMutation({
        name: name.trim(),
        principal: parsedPrincipal,
        interestRate: parsedInterestRate,
        termMonths: parsedTermMonths,
        startDate,
        type,
        accountId,
        dayOfMonth: parsedDay,
        categoryId,
      });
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
    editingLoanId,
    interestRate,
    isLastDay,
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
    dayOfMonth,
    setDayOfMonth,
    isLastDay,
    setIsLastDay,
    categoryId,
    setCategoryId,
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
