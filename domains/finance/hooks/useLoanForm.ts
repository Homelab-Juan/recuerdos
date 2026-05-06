import { useCallback, useState } from 'react';

import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';
import { toDayKey } from '@/utils/dateUtils';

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
  principal: '',
  interestRate: '',
  termMonths: '',
  startDate: toDayKey(new Date()),
  type: 'external' as const,
  scope: 'personal' as const,
  groupId: undefined as Id<'finance_groups'> | undefined,
};

export function useLoanForm(): UseLoanFormReturn {
  const createLoanMutation = useConvexMutation(api['finance/loans'].createLoan);
  const [name, setName] = useState(INITIAL_STATE.name);
  const [principal, setPrincipal] = useState(INITIAL_STATE.principal);
  const [interestRate, setInterestRate] = useState(INITIAL_STATE.interestRate);
  const [termMonths, setTermMonths] = useState(INITIAL_STATE.termMonths);
  const [startDate, setStartDate] = useState(INITIAL_STATE.startDate);
  const [type, setType] = useState<UseLoanFormReturn['type']>(INITIAL_STATE.type);
  const [scope, setScope] = useState<UseLoanFormReturn['scope']>(INITIAL_STATE.scope);
  const [groupId, setGroupId] = useState<Id<'finance_groups'> | undefined>(INITIAL_STATE.groupId);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resetForm = useCallback(() => {
    setName(INITIAL_STATE.name);
    setPrincipal(INITIAL_STATE.principal);
    setInterestRate(INITIAL_STATE.interestRate);
    setTermMonths(INITIAL_STATE.termMonths);
    setStartDate(INITIAL_STATE.startDate);
    setType(INITIAL_STATE.type);
    setScope(INITIAL_STATE.scope);
    setGroupId(INITIAL_STATE.groupId);
    setError(null);
  }, []);

  const handleSubmit = useCallback(async () => {
    const parsedPrincipal = Number.parseFloat(principal.replace(',', '.'));
    const parsedInterestRate = Number.parseFloat(interestRate.replace(',', '.'));
    const parsedTermMonths = Number.parseInt(termMonths, 10);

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
    if (scope === 'group' && !groupId) {
      setError('Selecciona un grupo');
      return false;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await createLoanMutation({
        name: name.trim(),
        principal: parsedPrincipal,
        interestRate: parsedInterestRate,
        termMonths: parsedTermMonths,
        startDate,
        type,
        ...(scope === 'group' && groupId ? { groupId } : {}),
      });
      resetForm();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear el préstamo');
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [createLoanMutation, groupId, interestRate, name, principal, resetForm, scope, startDate, termMonths, type]);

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
