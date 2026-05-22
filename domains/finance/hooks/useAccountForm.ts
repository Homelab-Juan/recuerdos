import { useCallback, useState } from 'react';

import { useViewer } from '@/hooks/useViewer';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function toDayKey(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

type AccountFormAccount = {
  accountId: Id<'finance_accounts'>;
  name: string;
  type: 'checking' | 'savings' | 'investment' | 'credit';
  currency: string;
  initialBalance: number;
  userId?: Id<'users'>;
  parentAccountId?: Id<'finance_accounts'>;
  creditLimit?: number;
  paymentDay?: number;
  installmentMonths?: number;
  interestRate?: number;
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
  initialBalanceCategoryId: Id<'finance_categories'> | undefined;
  setInitialBalanceCategoryId: (value: Id<'finance_categories'> | undefined) => void;
  parentAccountId: Id<'finance_accounts'> | undefined;
  setParentAccountId: (value: Id<'finance_accounts'> | undefined) => void;
  creditLimit: string;
  setCreditLimit: (value: string) => void;
  paymentDay: string;
  setPaymentDay: (value: string) => void;
  installmentMonths: string;
  setInstallmentMonths: (value: string) => void;
  interestRate: string;
  setInterestRate: (value: string) => void;
  error: string | null;
  isSubmitting: boolean;
  isDeleting: boolean;
  isEditing: boolean;
  isOwned: boolean;
  resetForm: () => void;
  loadForEditing: (account: AccountFormAccount) => void;
  handleSubmit: () => Promise<boolean>;
  handleDelete: () => Promise<boolean>;
};

const INITIAL_STATE = {
  name: '',
  type: 'checking' as const,
  currency: 'EUR',
  initialBalance: '',
  initialBalanceCategoryId: undefined as Id<'finance_categories'> | undefined,
  parentAccountId: undefined as Id<'finance_accounts'> | undefined,
  creditLimit: '',
  paymentDay: '',
  installmentMonths: '',
  interestRate: '',
};

export function useAccountForm(): UseAccountFormReturn {
  const createAccountMutation = useConvexMutation(api['finance/accounts'].createAccount);
  const updateAccountMutation = useConvexMutation(api['finance/accounts'].updateAccount);
  const deleteAccountMutation = useConvexMutation(api['finance/accounts'].deleteAccount);
  const createTransactionMutation = useConvexMutation(api['finance/transactions'].createTransaction);
  const viewer = useViewer();
  const currentUserId = viewer?._id ?? null;
  const [name, setName] = useState(INITIAL_STATE.name);
  const [type, setType] = useState<UseAccountFormReturn['type']>(INITIAL_STATE.type);
  const [currency, setCurrency] = useState(INITIAL_STATE.currency);
  const [initialBalance, setInitialBalance] = useState(INITIAL_STATE.initialBalance);
  const [initialBalanceCategoryId, setInitialBalanceCategoryId] = useState<Id<'finance_categories'> | undefined>(INITIAL_STATE.initialBalanceCategoryId);
  const [parentAccountId, setParentAccountId] = useState<Id<'finance_accounts'> | undefined>(INITIAL_STATE.parentAccountId);
  const [creditLimit, setCreditLimit] = useState(INITIAL_STATE.creditLimit);
  const [paymentDay, setPaymentDay] = useState(INITIAL_STATE.paymentDay);
  const [installmentMonths, setInstallmentMonths] = useState(INITIAL_STATE.installmentMonths);
  const [interestRate, setInterestRate] = useState(INITIAL_STATE.interestRate);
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
    setInitialBalanceCategoryId(INITIAL_STATE.initialBalanceCategoryId);
    setParentAccountId(INITIAL_STATE.parentAccountId);
    setCreditLimit(INITIAL_STATE.creditLimit);
    setPaymentDay(INITIAL_STATE.paymentDay);
    setInstallmentMonths(INITIAL_STATE.installmentMonths);
    setInterestRate(INITIAL_STATE.interestRate);
    setEditingAccountId(null);
    setEditingAccountOwnerId(null);
    setError(null);
  }, []);

  const loadForEditing = useCallback((account: AccountFormAccount) => {
    setName(account.name);
    setType(account.type);
    setCurrency(account.currency);
    setInitialBalance(String(account.initialBalance));
    setInitialBalanceCategoryId(undefined);
    setParentAccountId(account.parentAccountId);
    setCreditLimit(account.creditLimit !== undefined ? String(account.creditLimit) : '');
    setPaymentDay(account.paymentDay !== undefined ? String(account.paymentDay) : '');
    setInstallmentMonths(account.installmentMonths !== undefined ? String(account.installmentMonths) : '');
    setInterestRate(account.interestRate !== undefined ? String(account.interestRate) : '');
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
    const parsedInstallmentMonths = installmentMonths ? Number.parseInt(installmentMonths, 10) : undefined;
    const parsedInterestRate = interestRate ? Number.parseFloat(interestRate.replace(',', '.')) : undefined;

    if (!name.trim()) {
      setError('El nombre es obligatorio');
      return false;
    }
    if (!Number.isFinite(parsedBalance)) {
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
    if (parsedInstallmentMonths !== undefined && parsedInstallmentMonths < 1) {
      setError('Los meses de pago a plazos deben ser al menos 1');
      return false;
    }
    if (parsedInterestRate !== undefined && parsedInterestRate < 0) {
      setError('El tipo de interés no puede ser negativo');
      return false;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      if (editingAccountId) {
        await updateAccountMutation({
          accountId: editingAccountId,
          name: name.trim(),
          type,
          currency,
          initialBalance: parsedBalance,
          parentAccountId,
          creditLimit: parsedCreditLimit,
          paymentDay: parsedPaymentDay,
          installmentMonths: parsedInstallmentMonths,
          interestRate: parsedInterestRate,
        });
        resetForm();
        return true;
      }

      const result = await createAccountMutation({
        name: name.trim(),
        type,
        currency,
        initialBalance: parsedBalance,
        parentAccountId,
        creditLimit: parsedCreditLimit,
        paymentDay: parsedPaymentDay,
        installmentMonths: parsedInstallmentMonths,
        interestRate: parsedInterestRate,
      });

      if (parsedBalance !== 0 && result?.id && initialBalanceCategoryId) {
        try {
          await createTransactionMutation({
            dayKey: toDayKey(new Date()),
            accountId: result.id,
            amount: Math.abs(parsedBalance),
            categoryId: initialBalanceCategoryId,
            kind: 'income',
            source: 'initial_balance',
          });
        } catch {
          // initial transaction is best-effort
        }
      }

      resetForm();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la cuenta');
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [
    createAccountMutation, createTransactionMutation, updateAccountMutation,
    currency, editingAccountId, initialBalance, initialBalanceCategoryId,
    name, resetForm, type, parentAccountId, creditLimit, paymentDay,
    installmentMonths, interestRate,
  ]);

  return {
    name,
    setName,
    type,
    setType,
    currency,
    setCurrency,
    initialBalance,
    setInitialBalance,
    initialBalanceCategoryId,
    setInitialBalanceCategoryId,
    parentAccountId,
    setParentAccountId,
    creditLimit,
    setCreditLimit,
    paymentDay,
    setPaymentDay,
    installmentMonths,
    setInstallmentMonths,
    interestRate,
    setInterestRate,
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
