import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useCurrentUserId } from '@/lib/auth';
import { loanRepository } from '@/lib/repositories';
import type { AccountId, CategoryId, LoanId, UserId } from '@/lib/types/branded';
import { toDayKey } from '@/shared/utils/dateUtils';
import { isSamePaymentDay } from '@/convex/finance/loanMath';

export type LoanRateType = 'fixed' | 'variable' | 'mixed';

type LoanFormLoan = {
  loanId: LoanId;
  name: string;
  /**
   * The loan's original disbursed amount (set at creation, NEVER
   * mutated by edits per the v2 schema design). The form's
   * "Cantidad prestada" field is pre-filled from this, NOT from
   * `remainingPrincipal` — opening the form must never
   * accidentally re-write the disbursement to the current
   * outstanding balance. The user CAN still type a new value
   * to refinance; the backend decides what to do with it.
   */
  originalPrincipal: number;
  startDate: string;
  termMonths: number;
  paymentDay: number;
  rateType: LoanRateType;
  mixedFixedMonths?: number;
  initialRate: number;
  nextReviewDate?: string;
  accountId?: AccountId;
  categoryId?: CategoryId;
  userId?: UserId;
  /**
   * User-entered override of the prorated first installment. The
   * modal pre-fills this with the engine-computed TIN/365 × days
   * estimate; the user can edit it for value-date lag or other
   * nuances. Leave blank to clear the stored override.
   */
  firstInstallmentOverride?: number;
  /** When true, forces an extra interest-only first payment. */
  hasProrating?: boolean;
};

export type UseLoanFormReturn = {
  // core
  name: string;
  setName: (v: string) => void;
  principal: string;
  setPrincipal: (v: string) => void;
  startDate: string;
  setStartDate: (v: string) => void;
  termMonths: string;
  setTermMonths: (v: string) => void;
  paymentDay: string;
  setPaymentDay: (v: string) => void;
  // rate structure
  rateType: LoanRateType;
  setRateType: (v: LoanRateType) => void;
  initialRate: string;
  setInitialRate: (v: string) => void;
  mixedFixedMonths: string;
  setMixedFixedMonths: (v: string) => void;
  // Manual override of the prorated first installment. Blank string
  // means "no override" — the form will fall back to the engine
  // calculation, OR clear an existing override on save when editing.
  firstInstallmentOverride: string;
  setFirstInstallmentOverride: (v: string) => void;
  // When true, forces an extra interest-only first payment even
  // when startDate aligns with paymentDay.
  hasProrating: boolean;
  setHasProrating: (v: boolean) => void;
  // Import-mode toggles (only relevant on create).
  isImport: boolean;
  setIsImport: (v: boolean) => void;
  remainingPrincipalImport: string;
  setRemainingPrincipalImport: (v: string) => void;
  installmentsAlreadyPaid: string;
  setInstallmentsAlreadyPaid: (v: string) => void;
  startsNextMonth: boolean;
  setStartsNextMonth: (v: boolean) => void;
  // shared
  accountId: AccountId | undefined;
  setAccountId: (v: AccountId | undefined) => void;
  categoryId: CategoryId | undefined;
  setCategoryId: (v: CategoryId | undefined) => void;
  // submit state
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

const INITIAL = {
  name: '',
  principal: '',
  startDate: toDayKey(new Date()),
  termMonths: '',
  paymentDay: '1',
  rateType: 'fixed' as LoanRateType,
  initialRate: '',
  mixedFixedMonths: '',
  firstInstallmentOverride: '',
  hasProrating: false,
  isImport: false,
  remainingPrincipalImport: '',
  installmentsAlreadyPaid: '',
  startsNextMonth: false,
  accountId: undefined as AccountId | undefined,
  categoryId: undefined as CategoryId | undefined,
};

export function useLoanForm(): UseLoanFormReturn {
  const currentUserId = useCurrentUserId();

  const [name, setName] = useState(INITIAL.name);
  const [principal, setPrincipal] = useState(INITIAL.principal);
  const [startDate, setStartDate] = useState(INITIAL.startDate);
  const [termMonths, setTermMonths] = useState(INITIAL.termMonths);
  const [paymentDay, setPaymentDay] = useState(INITIAL.paymentDay);
  const [rateType, setRateType] = useState<LoanRateType>(INITIAL.rateType);
  const [initialRate, setInitialRate] = useState(INITIAL.initialRate);
  const [mixedFixedMonths, setMixedFixedMonths] = useState(INITIAL.mixedFixedMonths);
  const [firstInstallmentOverride, setFirstInstallmentOverride] = useState(
    INITIAL.firstInstallmentOverride,
  );
  const [hasProrating, setHasProrating] = useState(INITIAL.hasProrating);
  const [isImport, setIsImport] = useState(INITIAL.isImport);
  const [remainingPrincipalImport, setRemainingPrincipalImport] = useState(INITIAL.remainingPrincipalImport);
  const [installmentsAlreadyPaid, setInstallmentsAlreadyPaid] = useState(INITIAL.installmentsAlreadyPaid);
  const [accountId, setAccountId] = useState<AccountId | undefined>(INITIAL.accountId);
  const [categoryId, setCategoryId] = useState<CategoryId | undefined>(INITIAL.categoryId);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [editingLoanId, setEditingLoanId] = useState<LoanId | null>(null);
  const [editingLoanOwnerId, setEditingLoanOwnerId] = useState<UserId | null>(null);

  const [startsNextMonth, setStartsNextMonthRaw] = useState(INITIAL.startsNextMonth);
  const hasTouchedStartsNextMonth = useRef(false);
  const setStartsNextMonth = useCallback((v: boolean) => {
    hasTouchedStartsNextMonth.current = true;
    setStartsNextMonthRaw(v);
  }, []);

  useEffect(() => {
    if (editingLoanId !== null) return;
    if (hasProrating) return;
    if (hasTouchedStartsNextMonth.current) return;
    const payDay = Number.parseInt(paymentDay, 10);
    if (!Number.isNaN(payDay) && isSamePaymentDay(startDate, payDay)) {
      setStartsNextMonthRaw(true);
    }
  }, [startDate, paymentDay, editingLoanId, hasProrating]);

  const isEditing = editingLoanId !== null;
  const isOwned = !isEditing || editingLoanOwnerId === currentUserId;

  const resetForm = useCallback(() => {
    setName(INITIAL.name);
    setPrincipal(INITIAL.principal);
    setStartDate(INITIAL.startDate);
    setTermMonths(INITIAL.termMonths);
    setPaymentDay(INITIAL.paymentDay);
    setRateType(INITIAL.rateType);
    setInitialRate(INITIAL.initialRate);
    setMixedFixedMonths(INITIAL.mixedFixedMonths);
    setFirstInstallmentOverride(INITIAL.firstInstallmentOverride);
    setHasProrating(INITIAL.hasProrating);
    setIsImport(INITIAL.isImport);
    setRemainingPrincipalImport(INITIAL.remainingPrincipalImport);
    setInstallmentsAlreadyPaid(INITIAL.installmentsAlreadyPaid);
    hasTouchedStartsNextMonth.current = false;
    setStartsNextMonthRaw(INITIAL.startsNextMonth);
    setAccountId(INITIAL.accountId);
    setCategoryId(INITIAL.categoryId);
    setEditingLoanId(null);
    setEditingLoanOwnerId(null);
    setError(null);
  }, []);

  const loadForEditing = useCallback((loan: LoanFormLoan) => {
    setName(loan.name);
    setPrincipal(String(loan.originalPrincipal));
    setStartDate(loan.startDate);
    setTermMonths(String(loan.termMonths));
    setPaymentDay(String(loan.paymentDay));
    setRateType(loan.rateType);
    setInitialRate(String(loan.initialRate));
    setMixedFixedMonths(
      loan.mixedFixedMonths !== undefined ? String(loan.mixedFixedMonths) : '',
    );
    setFirstInstallmentOverride(
      loan.firstInstallmentOverride !== undefined
        ? String(loan.firstInstallmentOverride)
        : '',
    );
    setHasProrating(loan.hasProrating ?? false);
    setAccountId(loan.accountId);
    setCategoryId(loan.categoryId);
    setEditingLoanId(loan.loanId);
    setEditingLoanOwnerId(loan.userId ?? null);
    setError(null);
  }, []);

  const handleDelete = useCallback(async (): Promise<boolean> => {
    if (!editingLoanId) return false;
    setIsDeleting(true);
    setError(null);
    try {
      await loanRepository.deleteLoan(editingLoanId);
      resetForm();
      return true;
    } catch (err) {
      setError(resolveErrorMessage(err));
      return false;
    } finally {
      setIsDeleting(false);
    }
  }, [editingLoanId, resetForm]);

  const handleSubmit = useCallback(async (): Promise<boolean> => {
    const parsedPrincipal = Number.parseFloat(principal.replace(',', '.'));
    const parsedTerm = Number.parseInt(termMonths, 10);
    const parsedPaymentDay = Number.parseInt(paymentDay, 10);
    const parsedRate = Number.parseFloat(initialRate.replace(',', '.'));
    const parsedMixed = mixedFixedMonths.trim() === '' ? undefined : Number.parseInt(mixedFixedMonths, 10);

    if (!name.trim()) {
      setError('El nombre es obligatorio');
      return false;
    }
    if (!Number.isFinite(parsedPrincipal) || parsedPrincipal <= 0) {
      setError('El principal no es válido');
      return false;
    }
    if (!Number.isFinite(parsedTerm) || parsedTerm <= 0) {
      setError('El plazo no es válido');
      return false;
    }
    if (!Number.isFinite(parsedPaymentDay) || parsedPaymentDay < 0 || parsedPaymentDay > 31) {
      setError('El día de pago no es válido');
      return false;
    }
    if (!Number.isFinite(parsedRate) || parsedRate < 0) {
      setError('El tipo de interés no es válido');
      return false;
    }
    if (rateType === 'mixed') {
      if (parsedMixed === undefined || !Number.isFinite(parsedMixed) || parsedMixed <= 0 || parsedMixed >= parsedTerm) {
        setError('El tramo fijo debe ser positivo y menor que el plazo');
        return false;
      }
    }
    const trimmedOverride = firstInstallmentOverride.trim();
    let parsedOverride: number | null | undefined;
    if (trimmedOverride === '') {
      parsedOverride = editingLoanId ? null : undefined;
    } else {
      const n = Number.parseFloat(trimmedOverride.replace(',', '.'));
      if (!Number.isFinite(n) || n <= 0) {
        setError('La 1ª cuota prorrateada debe ser un número positivo');
        return false;
      }
      parsedOverride = n;
    }
    if (isImport) {
      const parsedRemaining = Number.parseFloat(remainingPrincipalImport.replace(',', '.'));
      if (!Number.isFinite(parsedRemaining) || parsedRemaining <= 0) {
        setError('El saldo pendiente actual debe ser un número positivo');
        return false;
      }
      if (parsedRemaining > parsedPrincipal) {
        setError('El saldo pendiente no puede superar el capital original');
        return false;
      }
      if (installmentsAlreadyPaid.trim() !== '') {
        const parsedPaid = Number.parseInt(installmentsAlreadyPaid, 10);
        if (!Number.isFinite(parsedPaid) || parsedPaid < 0) {
          setError('El número de cuotas ya pagadas debe ser un número no negativo');
          return false;
        }
        if (parsedPaid >= parsedTerm) {
          setError('Las cuotas ya pagadas no pueden igualar o superar el plazo total');
          return false;
        }
      }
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
      if (editingLoanId) {
        await loanRepository.update(editingLoanId, {
          name: name.trim(),
          originalPrincipal: parsedPrincipal,
          startDate,
          termMonths: parsedTerm,
          paymentDay: parsedPaymentDay,
          rateType,
          initialRate: parsedRate,
          accountId,
          categoryId,
          ...(rateType === 'mixed' && parsedMixed !== undefined ? { mixedFixedMonths: parsedMixed } : {}),
          firstInstallmentOverride: parsedOverride ?? undefined,
          ...(hasProrating ? { hasProrating: true } : {}),
        });
      } else {
        await loanRepository.create({
          userId: currentUserId!,
          name: name.trim(),
          accountId,
          categoryId,
          principal: parsedPrincipal,
          startDate,
          termMonths: parsedTerm,
          paymentDay: parsedPaymentDay,
          rateType,
          initialRate: parsedRate,
          ...(rateType === 'mixed' && parsedMixed !== undefined ? { mixedFixedMonths: parsedMixed } : {}),
          ...(parsedOverride !== undefined && parsedOverride !== null ? { firstInstallmentOverride: parsedOverride } : {}),
          ...(hasProrating ? { hasProrating: true } : {}),
          ...(startsNextMonth ? { startsNextMonth: true } : {}),
          ...(isImport
            ? {
                isImport: true,
                remainingPrincipalImport: Number.parseFloat(
                  remainingPrincipalImport.replace(',', '.'),
                ),
                ...(installmentsAlreadyPaid.trim() !== ''
                  ? {
                      installmentsAlreadyPaid: Number.parseInt(
                        installmentsAlreadyPaid,
                        10,
                      ),
                    }
                  : {}),
              }
            : {}),
        });
      }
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
    name,
    principal,
    startDate,
    termMonths,
    paymentDay,
    rateType,
    initialRate,
    mixedFixedMonths,
    firstInstallmentOverride,
    hasProrating,
    isImport,
    remainingPrincipalImport,
    installmentsAlreadyPaid,
    startsNextMonth,
    accountId,
    categoryId,
    editingLoanId,
    resetForm,
  ]);

  return {
    name,
    setName,
    principal,
    setPrincipal,
    startDate,
    setStartDate,
    termMonths,
    setTermMonths,
    paymentDay,
    setPaymentDay,
    rateType,
    setRateType,
    initialRate,
    setInitialRate,
    mixedFixedMonths,
    setMixedFixedMonths,
    firstInstallmentOverride,
    setFirstInstallmentOverride,
    hasProrating,
    setHasProrating,
    isImport,
    setIsImport,
    remainingPrincipalImport,
    setRemainingPrincipalImport,
    installmentsAlreadyPaid,
    setInstallmentsAlreadyPaid,
    startsNextMonth,
    setStartsNextMonth,
    accountId,
    setAccountId,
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
