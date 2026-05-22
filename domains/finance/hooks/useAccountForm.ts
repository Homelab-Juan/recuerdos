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
  type: 'bank' | 'cash' | 'virtual' | 'saving';
  currency: string;
  initialBalance: number;
  userId?: Id<'users'>;
  groupId?: Id<'finance_groups'>;
};

export type UseAccountFormReturn = {
  name: string;
  setName: (value: string) => void;
  type: 'bank' | 'cash' | 'virtual' | 'saving';
  setType: (value: 'bank' | 'cash' | 'virtual' | 'saving') => void;
  currency: string;
  setCurrency: (value: string) => void;
  initialBalance: string;
  setInitialBalance: (value: string) => void;
  initialBalanceCategoryId: Id<'finance_categories'> | undefined;
  setInitialBalanceCategoryId: (value: Id<'finance_categories'> | undefined) => void;
  scope: 'personal' | 'group';
  setScope: (value: 'personal' | 'group') => void;
  groupId: Id<'finance_groups'> | undefined;
  setGroupId: (value: Id<'finance_groups'> | undefined) => void;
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
  type: 'bank' as const,
  currency: 'EUR',
  initialBalance: '',
  initialBalanceCategoryId: undefined as Id<'finance_categories'> | undefined,
  scope: 'personal' as const,
  groupId: undefined as Id<'finance_groups'> | undefined,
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
  const [scope, setScope] = useState<UseAccountFormReturn['scope']>(INITIAL_STATE.scope);
  const [groupId, setGroupId] = useState<Id<'finance_groups'> | undefined>(INITIAL_STATE.groupId);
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
    setScope(INITIAL_STATE.scope);
    setGroupId(INITIAL_STATE.groupId);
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
    setScope(account.groupId ? 'group' : 'personal');
    setGroupId(account.groupId);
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
    const parsedBalance = Number.parseFloat(initialBalance.replace(',', '.'));
    if (!name.trim()) {
      setError('El nombre es obligatorio');
      return false;
    }
    if (!Number.isFinite(parsedBalance)) {
      setError('El balance inicial no es válido');
      return false;
    }
    if (scope === 'group' && !groupId) {
      setError('Selecciona un grupo');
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
          ...(scope === 'group' && groupId ? { groupId } : {}),
        });
        resetForm();
        return true;
      }

      const result = await createAccountMutation({
        name: name.trim(),
        type,
        currency,
        initialBalance: parsedBalance,
        ...(scope === 'group' && groupId ? { groupId } : {}),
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
    currency, editingAccountId, groupId, initialBalance, initialBalanceCategoryId,
    name, resetForm, scope, type,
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
    scope,
    setScope,
    groupId,
    setGroupId,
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
