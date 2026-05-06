import { useCallback, useState } from 'react';

import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';

export type UseAccountFormReturn = {
  name: string;
  setName: (value: string) => void;
  type: 'bank' | 'cash' | 'virtual' | 'saving';
  setType: (value: 'bank' | 'cash' | 'virtual' | 'saving') => void;
  currency: string;
  setCurrency: (value: string) => void;
  initialBalance: string;
  setInitialBalance: (value: string) => void;
  scope: 'personal' | 'group';
  setScope: (value: 'personal' | 'group') => void;
  groupId: Id<'finance_groups'> | undefined;
  setGroupId: (value: Id<'finance_groups'> | undefined) => void;
  error: string | null;
  isSubmitting: boolean;
  resetForm: () => void;
  handleSubmit: () => Promise<boolean>;
};

const INITIAL_STATE = {
  name: '',
  type: 'bank' as const,
  currency: 'EUR',
  initialBalance: '',
  scope: 'personal' as const,
  groupId: undefined as Id<'finance_groups'> | undefined,
};

export function useAccountForm(): UseAccountFormReturn {
  const createAccountMutation = useConvexMutation(api['finance/accounts'].createAccount);
  const [name, setName] = useState(INITIAL_STATE.name);
  const [type, setType] = useState<UseAccountFormReturn['type']>(INITIAL_STATE.type);
  const [currency, setCurrency] = useState(INITIAL_STATE.currency);
  const [initialBalance, setInitialBalance] = useState(INITIAL_STATE.initialBalance);
  const [scope, setScope] = useState<UseAccountFormReturn['scope']>(INITIAL_STATE.scope);
  const [groupId, setGroupId] = useState<Id<'finance_groups'> | undefined>(INITIAL_STATE.groupId);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resetForm = useCallback(() => {
    setName(INITIAL_STATE.name);
    setType(INITIAL_STATE.type);
    setCurrency(INITIAL_STATE.currency);
    setInitialBalance(INITIAL_STATE.initialBalance);
    setScope(INITIAL_STATE.scope);
    setGroupId(INITIAL_STATE.groupId);
    setError(null);
  }, []);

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
      await createAccountMutation({
        name: name.trim(),
        type,
        currency,
        initialBalance: parsedBalance,
        ...(scope === 'group' && groupId ? { groupId } : {}),
      });
      resetForm();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear la cuenta');
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [createAccountMutation, currency, groupId, initialBalance, name, resetForm, scope, type]);

  return {
    name,
    setName,
    type,
    setType,
    currency,
    setCurrency,
    initialBalance,
    setInitialBalance,
    scope,
    setScope,
    groupId,
    setGroupId,
    error,
    isSubmitting,
    resetForm,
    handleSubmit,
  };
}
