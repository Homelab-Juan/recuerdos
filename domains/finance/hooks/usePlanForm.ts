import { useCallback, useState } from 'react';

import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';
import { toDayKey } from '@/utils/dateUtils';

export type UsePlanFormReturn = {
  type: 'income' | 'expense' | 'saving' | 'loan_payment';
  setType: (value: 'income' | 'expense' | 'saving' | 'loan_payment') => void;
  categoryId: Id<'finance_categories'> | undefined;
  setCategoryId: (value: Id<'finance_categories'> | undefined) => void;
  amount: string;
  setAmount: (value: string) => void;
  frequency: 'monthly' | 'yearly' | 'custom';
  setFrequency: (value: 'monthly' | 'yearly' | 'custom') => void;
  variability: 'fixed' | 'variable';
  setVariability: (value: 'fixed' | 'variable') => void;
  proration: 'none' | 'monthly';
  setProration: (value: 'none' | 'monthly') => void;
  month: string;
  setMonth: (value: string) => void;
  startDate: string;
  setStartDate: (value: string) => void;
  endDate: string;
  setEndDate: (value: string) => void;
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
  type: 'expense' as const,
  categoryId: undefined as Id<'finance_categories'> | undefined,
  amount: '',
  frequency: 'monthly' as const,
  variability: 'fixed' as const,
  proration: 'none' as const,
  month: '',
  startDate: toDayKey(new Date()),
  endDate: '',
  scope: 'personal' as const,
  groupId: undefined as Id<'finance_groups'> | undefined,
};

export function usePlanForm(): UsePlanFormReturn {
  const createPlanMutation = useConvexMutation(api['finance/plans'].createPlanEntry);
  const [type, setType] = useState<UsePlanFormReturn['type']>(INITIAL_STATE.type);
  const [categoryId, setCategoryId] = useState<Id<'finance_categories'> | undefined>(INITIAL_STATE.categoryId);
  const [amount, setAmount] = useState(INITIAL_STATE.amount);
  const [frequency, setFrequency] = useState<UsePlanFormReturn['frequency']>(INITIAL_STATE.frequency);
  const [variability, setVariability] = useState<UsePlanFormReturn['variability']>(INITIAL_STATE.variability);
  const [proration, setProration] = useState<UsePlanFormReturn['proration']>(INITIAL_STATE.proration);
  const [month, setMonth] = useState(INITIAL_STATE.month);
  const [startDate, setStartDate] = useState(INITIAL_STATE.startDate);
  const [endDate, setEndDate] = useState(INITIAL_STATE.endDate);
  const [scope, setScope] = useState<UsePlanFormReturn['scope']>(INITIAL_STATE.scope);
  const [groupId, setGroupId] = useState<Id<'finance_groups'> | undefined>(INITIAL_STATE.groupId);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resetForm = useCallback(() => {
    setType(INITIAL_STATE.type);
    setCategoryId(INITIAL_STATE.categoryId);
    setAmount(INITIAL_STATE.amount);
    setFrequency(INITIAL_STATE.frequency);
    setVariability(INITIAL_STATE.variability);
    setProration(INITIAL_STATE.proration);
    setMonth(INITIAL_STATE.month);
    setStartDate(INITIAL_STATE.startDate);
    setEndDate(INITIAL_STATE.endDate);
    setScope(INITIAL_STATE.scope);
    setGroupId(INITIAL_STATE.groupId);
    setError(null);
  }, []);

  const handleSubmit = useCallback(async () => {
    const parsedAmount = Number.parseFloat(amount.replace(',', '.'));
    if (!categoryId) {
      setError('Selecciona una categoría');
      return false;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('El importe del plan no es válido');
      return false;
    }
    if (scope === 'group' && !groupId) {
      setError('Selecciona un grupo');
      return false;
    }
    if (frequency === 'yearly' && !month.trim()) {
      setError('El mes es obligatorio para planes anuales');
      return false;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await createPlanMutation({
        type,
        categoryId,
        amount: parsedAmount,
        frequency,
        variability,
        proration,
        startDate,
        ...(month.trim() ? { month: Number.parseInt(month, 10) } : {}),
        ...(endDate.trim() ? { endDate: endDate.trim() } : {}),
        ...(scope === 'group' && groupId ? { groupId } : {}),
      });
      resetForm();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear el plan');
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [amount, categoryId, createPlanMutation, endDate, frequency, groupId, month, proration, resetForm, scope, startDate, type, variability]);

  return {
    type,
    setType,
    categoryId,
    setCategoryId,
    amount,
    setAmount,
    frequency,
    setFrequency,
    variability,
    setVariability,
    proration,
    setProration,
    month,
    setMonth,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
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
