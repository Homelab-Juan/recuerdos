import { useCallback, useState } from 'react';

import { useViewer } from '@/shared/hooks/useViewer';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';
import { isPaymentDayBeforeResetDay, PAYMENT_DAY_BEFORE_RESET_DAY_KEY } from '@/lib/finance/cycleValidation';

type AccountFormAccount = {
  accountId: Id<'finance_accounts'>;
  name: string;
  type: 'checking' | 'savings' | 'investment' | 'credit';
  currency: string;
  userId?: Id<'users'>;
  parentAccountId?: Id<'finance_accounts'>;
  creditLimit?: number;
  paymentDay?: number;
  resetDay?: number;
  installmentMonths?: number;
  interestRate?: number;
  closingTime?: string;
  timezone?: string;
};

export type UseAccountFormReturn = {
  name: string;
  setName: (value: string) => void;
  type: 'checking' | 'savings' | 'investment' | 'credit';
  setType: (value: 'checking' | 'savings' | 'investment' | 'credit') => void;
  currency: string;
  setCurrency: (value: string) => void;
  initialBalance: string;
  setInitialBalance: (value: string) => void;
  parentAccountId: Id<'finance_accounts'> | undefined;
  setParentAccountId: (value: Id<'finance_accounts'> | undefined) => void;
  creditLimit: string;
  setCreditLimit: (value: string) => void;
  paymentDay: string;
  setPaymentDay: (value: string) => void;
  resetDay: string;
  setResetDay: (value: string) => void;
  installmentMonths: string;
  setInstallmentMonths: (value: string) => void;
  interestRate: string;
  setInterestRate: (value: string) => void;
  closingTime: string;
  setClosingTime: (value: string) => void;
  timezone: string;
  setTimezone: (value: string) => void;
  /**
   * Set to `true` after the form submits and the server reports that
   * the user changed cycle config while a cycle is open. The UI shows
   * a banner explaining the change applies to the NEXT cycle, not the
   * current one. (Computed server-side; reset by `resetForm`.)
   */
  cycleConfigChangedMidCycle: boolean;
  /**
   * Phase E: inline validation error for the payment day. Null when
   * the current (paymentDay, resetDay) is valid (i.e. the payment
   * fires on or after the cycle's range ends in every month). When
   * non-null, the form should disable the save button and render
   * the localized error message below the payment-day field.
   *
   * The same helper powers the server-side check in
   * `createAccount` / `updateAccount`; both throw the same
   * `payment_day_before_reset_day` i18n key so the form and server
   * agree on what counts as invalid.
   */
  paymentDayError: string | null;
  /**
   * Normalized display name for the account. Falls back to `name` for new
   * accounts. Includes the temporary inline normalization for legacy
   * data ("credito" → "Crédito"). This is consumed by the picker UI; the
   * underlying mutation still receives the raw name.
   */
  displayName: string;
  error: string | null;
  isSubmitting: boolean;
  isDeleting: boolean;
  isEditing: boolean;
  isOwned: boolean;
  resetForm: () => void;
  loadForEditing: (account: AccountFormAccount) => void;
  handleSubmit: () => Promise<{ id: Id<'finance_accounts'> } | false | null>;
  handleDelete: () => Promise<boolean>;
};

function detectDeviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

const INITIAL_STATE = {
  name: '',
  type: 'checking' as const,
  currency: 'EUR',
  initialBalance: '',
  parentAccountId: undefined as Id<'finance_accounts'> | undefined,
  creditLimit: '',
  paymentDay: '',
  resetDay: '',
  installmentMonths: '',
  interestRate: '',
  closingTime: '',
  timezone: '',
};

export function useAccountForm(): UseAccountFormReturn {
  const createAccountMutation = useConvexMutation(api['finance/accounts'].createAccount);
  const updateAccountMutation = useConvexMutation(api['finance/accounts'].updateAccount);
  const deleteAccountMutation = useConvexMutation(api['finance/accounts'].deleteAccount);
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [name, setName] = useState(INITIAL_STATE.name);
  const [type, setType] = useState<UseAccountFormReturn['type']>(INITIAL_STATE.type);
  const [currency, setCurrency] = useState(INITIAL_STATE.currency);
  const [initialBalance, setInitialBalance] = useState(INITIAL_STATE.initialBalance);
  const [parentAccountId, setParentAccountId] = useState<Id<'finance_accounts'> | undefined>(INITIAL_STATE.parentAccountId);
  const [creditLimit, setCreditLimit] = useState(INITIAL_STATE.creditLimit);
  const [paymentDay, setPaymentDay] = useState(INITIAL_STATE.paymentDay);
  const [resetDay, setResetDay] = useState(INITIAL_STATE.resetDay);
  const [installmentMonths, setInstallmentMonths] = useState(INITIAL_STATE.installmentMonths);
  const [interestRate, setInterestRate] = useState(INITIAL_STATE.interestRate);
  const [closingTime, setClosingTime] = useState(INITIAL_STATE.closingTime);
  const [timezone, setTimezone] = useState(INITIAL_STATE.timezone);
  const [cycleConfigChangedMidCycle, setCycleConfigChangedMidCycle] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [editingAccountId, setEditingAccountId] = useState<Id<'finance_accounts'> | null>(null);
  const [editingAccountOwnerId, setEditingAccountOwnerId] = useState<Id<'users'> | null>(null);

  const isEditing = editingAccountId !== null;
  const isOwned = !isEditing || editingAccountOwnerId === currentUserId;

  const resetForm = useCallback(() => {
    setName(INITIAL_STATE.name);
    setType(INITIAL_STATE.type);
    setCurrency(INITIAL_STATE.currency);
    setInitialBalance(INITIAL_STATE.initialBalance);
    setParentAccountId(INITIAL_STATE.parentAccountId);
    setCreditLimit(INITIAL_STATE.creditLimit);
    setPaymentDay(INITIAL_STATE.paymentDay);
    setResetDay(INITIAL_STATE.resetDay);
    setInstallmentMonths(INITIAL_STATE.installmentMonths);
    setInterestRate(INITIAL_STATE.interestRate);
    setClosingTime(INITIAL_STATE.closingTime);
    setTimezone(INITIAL_STATE.timezone);
    setCycleConfigChangedMidCycle(false);
    setEditingAccountId(null);
    setEditingAccountOwnerId(null);
    setError(null);
  }, []);

  const loadForEditing = useCallback((account: AccountFormAccount) => {
    setName(account.name);
    setType(account.type);
    setCurrency(account.currency);
    setInitialBalance('');
    setParentAccountId(account.parentAccountId);
    setCreditLimit(account.creditLimit !== undefined ? String(account.creditLimit) : '');
    setPaymentDay(account.paymentDay !== undefined ? String(account.paymentDay) : '');
    setResetDay(account.resetDay !== undefined ? String(account.resetDay) : '');
    setInstallmentMonths(account.installmentMonths !== undefined ? String(account.installmentMonths) : '');
    setInterestRate(account.interestRate !== undefined ? String(account.interestRate) : '');
    setClosingTime(account.closingTime ?? '');
    setTimezone(account.timezone ?? '');
    setEditingAccountId(account.accountId);
    setEditingAccountOwnerId(account.userId ?? null);
    setError(null);
  }, []);

  const handleDelete = useCallback(async () => {
    if (!editingAccountId) return false;

    setIsDeleting(true);
    setError(null);

    try {
      await deleteAccountMutation({ accountId: editingAccountId });
      resetForm();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la cuenta');
      return false;
    } finally {
      setIsDeleting(false);
    }
  }, [deleteAccountMutation, editingAccountId, resetForm]);

  const handleSubmit = useCallback(async () => {
    const parsedBalance = type === 'credit' ? 0 : Number.parseFloat(initialBalance.replace(',', '.'));
    const parsedCreditLimit = creditLimit ? Number.parseFloat(creditLimit.replace(',', '.')) : undefined;
    const parsedPaymentDay = paymentDay ? Number.parseInt(paymentDay, 10) : undefined;
    const parsedResetDay = resetDay ? Number.parseInt(resetDay, 10) : undefined;
    const parsedInstallmentMonths = installmentMonths ? Number.parseInt(installmentMonths, 10) : undefined;
    const parsedInterestRate = interestRate ? Number.parseFloat(interestRate.replace(',', '.')) : undefined;
    const trimmedClosingTime = closingTime.trim();

    if (!name.trim()) {
      setError('El nombre es obligatorio');
      return false;
    }
    if (!editingAccountId && !Number.isFinite(parsedBalance)) {
      setError('El balance inicial no es válido');
      return false;
    }
    if (type === 'credit' && !parentAccountId) {
      setError('Las cuentas de crédito requieren una cuenta principal');
      return false;
    }
    if (parsedPaymentDay !== undefined && (parsedPaymentDay < 0 || parsedPaymentDay > 31)) {
      setError('El día de pago debe ser entre 1 y 31, o 0 para último día');
      return false;
    }
    if (parsedResetDay !== undefined && (parsedResetDay < 0 || parsedResetDay > 31)) {
      setError('El día de reset debe ser entre 1 y 31, o 0 para último día');
      return false;
    }
    // Phase E: the same shared helper the server uses, so the form
    // and the mutation agree on what counts as invalid. Only runs
    // for credit accounts (the only kind with paymentDay/resetDay
    // meaning). If the form's derived `paymentDayError` is already
    // showing the error, we still also surface it here as the
    // submit-time blocker (defensive: belt-and-braces in case the
    // form rendering is bypassed).
    if (
      type === 'credit'
      && parsedPaymentDay !== undefined
      && parsedResetDay !== undefined
      && isPaymentDayBeforeResetDay(parsedPaymentDay, parsedResetDay)
    ) {
      setError(PAYMENT_DAY_BEFORE_RESET_DAY_KEY);
      return false;
    }
    if (parsedInstallmentMonths !== undefined && parsedInstallmentMonths < 1) {
      setError('Los meses de pago a plazos deben ser al menos 1');
      return false;
    }
    if (parsedInterestRate !== undefined && parsedInterestRate < 0) {
      setError('El tipo de interés no puede ser negativo');
      return false;
    }
    if (trimmedClosingTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(trimmedClosingTime)) {
      setError('La hora de cierre debe tener el formato HH:mm');
      return false;
    }

    setIsSubmitting(true);
    setError(null);

    // Default the timezone to the device's on first save if the user
    // didn't pick one. Captured here so the value the user sees in
    // the form before submit isn't lost when they reload.
    const resolvedTimezone = timezone.trim() || detectDeviceTimezone();
    const resolvedClosingTime = trimmedClosingTime || (type === 'credit' ? '23:59' : '');

    try {
      if (editingAccountId) {
        const result = await updateAccountMutation({
          accountId: editingAccountId,
          name: name.trim(),
          type,
          currency,
          parentAccountId,
          creditLimit: parsedCreditLimit,
          paymentDay: parsedPaymentDay,
          resetDay: parsedResetDay,
          installmentMonths: parsedInstallmentMonths,
          interestRate: parsedInterestRate,
          closingTime: resolvedClosingTime || undefined,
          timezone: resolvedTimezone,
        });
        // The server returns { ok, cycleConfigChangedMidCycle } when
        // the user touched cycle config while a cycle is open. Surface
        // that to the user via the inline banner.
        const response = result as { ok?: boolean; cycleConfigChangedMidCycle?: boolean } | null;
        if (response?.cycleConfigChangedMidCycle === true) {
          setCycleConfigChangedMidCycle(true);
        }
        return { id: editingAccountId };
      }

      const result = await createAccountMutation({
        name: name.trim(),
        type,
        currency,
        initialBalance: parsedBalance,
        parentAccountId,
        creditLimit: parsedCreditLimit,
        paymentDay: parsedPaymentDay,
        resetDay: parsedResetDay,
        installmentMonths: parsedInstallmentMonths,
        interestRate: parsedInterestRate,
        closingTime: resolvedClosingTime || undefined,
        timezone: resolvedTimezone,
      }) as { id: Id<'finance_accounts'> };

      resetForm();
      return result;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la cuenta');
      return null;
    } finally {
      setIsSubmitting(false);
    }
  }, [
    createAccountMutation, updateAccountMutation,
    currency, editingAccountId, initialBalance,
    name, resetForm, type, parentAccountId, creditLimit, paymentDay,
    resetDay, installmentMonths, interestRate, closingTime, timezone,
  ]);

  // Phase E: derive the payment-day error from the current form
  // state. Only meaningful for credit accounts (the only kind with
  // a paymentDay/resetDay). Empty inputs (the form's "unset" sentinel)
  // produce no error — the user may still be typing.
  const parsedPaymentDayForDerived = paymentDay ? Number.parseInt(paymentDay, 10) : undefined;
  const parsedResetDayForDerived = resetDay ? Number.parseInt(resetDay, 10) : undefined;
  const paymentDayError =
    type === 'credit'
    && parsedPaymentDayForDerived !== undefined
    && !Number.isNaN(parsedPaymentDayForDerived)
    && parsedResetDayForDerived !== undefined
    && !Number.isNaN(parsedResetDayForDerived)
    && isPaymentDayBeforeResetDay(parsedPaymentDayForDerived, parsedResetDayForDerived)
      ? PAYMENT_DAY_BEFORE_RESET_DAY_KEY
      : null;

  return {
    name,
    setName,
    type,
    setType,
    currency,
    setCurrency,
    initialBalance,
    setInitialBalance,
    parentAccountId,
    setParentAccountId,
    creditLimit,
    setCreditLimit,
    paymentDay,
    setPaymentDay,
    resetDay,
    setResetDay,
    installmentMonths,
    setInstallmentMonths,
    interestRate,
    setInterestRate,
    closingTime,
    setClosingTime,
    timezone,
    setTimezone,
    cycleConfigChangedMidCycle,
    paymentDayError,
    // TODO(data-model): remove the inline normalization once the seed/
    // migration cleans up legacy values like "credito" → "Crédito". The
    // raw name is still sent to the mutation; only the UI is normalized.
    displayName: name.trim().toLowerCase() === 'credito' ? 'Crédito' : name,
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
