import { useCallback, useState } from 'react';

import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';

export type UseCategoryFormReturn = {
  name: string;
  setName: (value: string) => void;
  type: 'income' | 'expense' | 'saving' | 'loan';
  setType: (value: 'income' | 'expense' | 'saving' | 'loan') => void;
  parentId: Id<'finance_categories'> | undefined;
  setParentId: (value: Id<'finance_categories'> | undefined) => void;
  scope: 'personal' | 'group';
  setScope: (value: 'personal' | 'group') => void;
  groupId: Id<'finance_groups'> | undefined;
  setGroupId: (value: Id<'finance_groups'> | undefined) => void;
  color: string;
  setColor: (value: string) => void;
  icon: string;
  setIcon: (value: string) => void;
  error: string | null;
  isSubmitting: boolean;
  resetForm: () => void;
  handleSubmit: () => Promise<boolean>;
};

const INITIAL_STATE = {
  name: '',
  type: 'expense' as const,
  parentId: undefined as Id<'finance_categories'> | undefined,
  scope: 'personal' as const,
  groupId: undefined as Id<'finance_groups'> | undefined,
  color: '',
  icon: '',
};

export function useCategoryForm(): UseCategoryFormReturn {
  const createCategoryMutation = useConvexMutation(api['finance/categories'].createCategory);
  const [name, setName] = useState(INITIAL_STATE.name);
  const [type, setType] = useState<UseCategoryFormReturn['type']>(INITIAL_STATE.type);
  const [parentId, setParentId] = useState<Id<'finance_categories'> | undefined>(INITIAL_STATE.parentId);
  const [scope, setScope] = useState<UseCategoryFormReturn['scope']>(INITIAL_STATE.scope);
  const [groupId, setGroupId] = useState<Id<'finance_groups'> | undefined>(INITIAL_STATE.groupId);
  const [color, setColor] = useState(INITIAL_STATE.color);
  const [icon, setIcon] = useState(INITIAL_STATE.icon);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resetForm = useCallback(() => {
    setName(INITIAL_STATE.name);
    setType(INITIAL_STATE.type);
    setParentId(INITIAL_STATE.parentId);
    setScope(INITIAL_STATE.scope);
    setGroupId(INITIAL_STATE.groupId);
    setColor(INITIAL_STATE.color);
    setIcon(INITIAL_STATE.icon);
    setError(null);
  }, []);

  const handleSubmit = useCallback(async () => {
    if (!name.trim()) {
      setError('El nombre es obligatorio');
      return false;
    }
    if (scope === 'group' && !groupId) {
      setError('Selecciona un grupo');
      return false;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await createCategoryMutation({
        name: name.trim(),
        type,
        ...(parentId ? { parentId } : {}),
        ...(scope === 'group' && groupId ? { groupId } : {}),
        ...(color.trim() ? { color: color.trim() } : {}),
        ...(icon.trim() ? { icon: icon.trim() } : {}),
      });
      resetForm();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear la categoría');
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [color, createCategoryMutation, groupId, icon, name, parentId, resetForm, scope, type]);

  return {
    name,
    setName,
    type,
    setType,
    parentId,
    setParentId,
    scope,
    setScope,
    groupId,
    setGroupId,
    color,
    setColor,
    icon,
    setIcon,
    error,
    isSubmitting,
    resetForm,
    handleSubmit,
  };
}
