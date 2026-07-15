## Goal

Extract the shared CRUD lifecycle from `useStoreForm.ts` and `useCategoryForm.ts` into a generic `useSimpleEntityForm` hook. Both hooks are ~85% identical: name field, create/update/softDelete, error/isSubmitting/isDeleting/isEditing/isOwned state, resetForm/loadForEditing pattern.

## Context

`useStoreForm.ts` (122 lines) and `useCategoryForm.ts` (144 lines) share:

| Aspect | Store | Category |
|--------|-------|----------|
| Primary field | `name` | `name` |
| Extra fields | none | `parentIds`, `color` |
| Repository | `storeRepository` | `categoryRepository` |
| Validation | name required | name required |
| Create payload | `{ userId, name, isDeleted }` | `{ userId, name, parentIds?, color?, isDeleted }` |
| Update payload | `{ name }` | `{ name, parentIds?, color? }` |
| Shared state | error, isSubmitting, isDeleting, isEditing, isOwned, editingId | same |
| Lifecycle | resetForm, loadForEditing, handleSubmit, handleDelete | same |

The `handleSubmit` + `handleDelete` bodies are near-identical modulo the extra fields and the repository calls.

## Invariants

- `UseStoreFormReturn` and `UseCategoryFormReturn` exported types must not change
- Both hooks must remain exported from `domains/finance/hooks/index.ts`
- All callers of `useStoreForm()` and `useCategoryForm()` must work unchanged
- The generic hook must not introduce any new dependencies outside `domains/finance/`

## Steps

### Step 1: Create `domains/finance/hooks/useSimpleEntityForm.ts`

Write:

```ts
import { useCallback, useState } from 'react'
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage'

type SimpleRepository<TId> = {
  create: (data: Record<string, unknown>) => Promise<{ recordId: string }>
  update: (id: TId, data: Record<string, unknown>) => Promise<void>
  softDelete: (id: TId) => Promise<void>
}

export function useSimpleEntityForm<TId extends string = string>(config: {
  repository: SimpleRepository<TId>
  userId?: string | null
  onSuccess?: (action: 'create' | 'update', id: TId) => void
}) {
  const { repository, userId, onSuccess } = config

  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [editingId, setEditingId] = useState<TId | null>(null)
  const [editingOwnerId, setEditingOwnerId] = useState<string | null>(null)

  const isEditing = editingId !== null
  const isOwned = !editingOwnerId || editingOwnerId === (userId ?? undefined)

  const resetForm = useCallback(() => {
    setName('')
    setEditingId(null)
    setEditingOwnerId(null)
    setError(null)
  }, [])

  const loadForEditing = useCallback((data: {
    name: string
    editingId: TId
    editingOwnerId?: string | null
  }) => {
    setName(data.name)
    setEditingId(data.editingId)
    setEditingOwnerId(data.editingOwnerId ?? null)
    setError(null)
  }, [])

  /**
   * handleSubmit validates that name is non-empty, calls the repository
   * create or update method, then resets the form.
   *
   * @param buildExtraPayload — a callback that returns entity-specific
   *   fields to merge into the create/update payload. Called with the
   *   trimmed name and a boolean `isEditing` flag so the caller can
   *   conditionally include fields.
   */
  const handleSubmit = useCallback(
    async (
      buildExtraPayload: (name: string, isEditing: boolean) => Record<string, unknown>,
    ): Promise<{ id: TId } | false | null> => {
      const trimmed = name.trim()
      if (!trimmed) {
        setError('El nombre es obligatorio')
        return false
      }

      setIsSubmitting(true)
      setError(null)

      try {
        if (editingId) {
          await repository.update(editingId, {
            name: trimmed,
            ...buildExtraPayload(trimmed, true),
          })
          onSuccess?.('update', editingId)
          resetForm()
          return { id: editingId }
        }

        const result = await repository.create({
          userId: userId ?? undefined,
          name: trimmed,
          isDeleted: false,
          ...buildExtraPayload(trimmed, false),
        })
        onSuccess?.('create', result.recordId as unknown as TId)
        resetForm()
        return { id: result.recordId as unknown as TId }
      } catch (err) {
        setError(resolveErrorMessage(err))
        return null
      } finally {
        setIsSubmitting(false)
      }
    },
    [name, editingId, repository, userId, resetForm, onSuccess],
  )

  const handleDelete = useCallback(async (): Promise<boolean> => {
    if (!editingId) return false
    setIsDeleting(true)
    setError(null)
    try {
      await repository.softDelete(editingId)
      resetForm()
      return true
    } catch (err) {
      setError(resolveErrorMessage(err))
      return false
    } finally {
      setIsDeleting(false)
    }
  }, [editingId, repository, resetForm])

  return {
    name,
    setName,
    error,
    isSubmitting,
    isDeleting,
    isEditing,
    isOwned,
    editingId,
    resetForm,
    loadForEditing,
    handleSubmit,
    handleDelete,
  }
}
```

### Step 2: Refactor `useStoreForm.ts`

Replace the entire file content with:

```ts
import { useCallback } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { storeRepository } from '@/lib/repositories/finance/storeRepository'
import type { StoreId, UserId } from '@/lib/types/branded'
import { useSimpleEntityForm } from './useSimpleEntityForm'

type StoreFormData = {
  storeId: StoreId
  name: string
  userId?: UserId
}

export type UseStoreFormReturn = {
  name: string
  setName: (value: string) => void
  error: string | null
  isSubmitting: boolean
  isDeleting: boolean
  isEditing: boolean
  isOwned: boolean
  editingStoreId: StoreId | null
  resetForm: () => void
  loadForEditing: (store: StoreFormData) => void
  handleSubmit: () => Promise<{ id: StoreId } | false | null>
  handleDelete: () => Promise<boolean>
}

export function useStoreForm(): UseStoreFormReturn {
  const currentUserId = useCurrentUserId()
  const simple = useSimpleEntityForm<StoreId>({
    repository: storeRepository as unknown as {
      create: (data: Record<string, unknown>) => Promise<{ recordId: string }>
      update: (id: StoreId, data: Record<string, unknown>) => Promise<void>
      softDelete: (id: StoreId) => Promise<void>
    },
    userId: currentUserId,
  })

  const loadForEditing = useCallback(
    (store: StoreFormData) => {
      simple.loadForEditing({
        name: store.name,
        editingId: store.storeId,
        editingOwnerId: store.userId ?? null,
      })
    },
    [simple.loadForEditing],
  )

  const handleSubmit = useCallback(async () => {
    return simple.handleSubmit((name) => ({}))
  }, [simple.handleSubmit])

  const handleDelete = useCallback(async () => {
    return simple.handleDelete()
  }, [simple.handleDelete])

  return {
    name: simple.name,
    setName: simple.setName,
    error: simple.error,
    isSubmitting: simple.isSubmitting,
    isDeleting: simple.isDeleting,
    isEditing: simple.isEditing,
    isOwned: simple.isOwned,
    editingStoreId: simple.editingId,
    resetForm: simple.resetForm,
    loadForEditing,
    handleSubmit,
    handleDelete,
  }
}
```

### Step 3: Refactor `useCategoryForm.ts`

Replace the entire file content with:

```ts
import { useCallback, useState } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { categoryRepository } from '@/lib/repositories/finance/categoryRepository'
import type { CategoryId, UserId } from '@/lib/types/branded'
import { useSimpleEntityForm } from './useSimpleEntityForm'

type CategoryFormData = {
  categoryId: CategoryId
  name: string
  parentIds?: CategoryId[]
  color?: string
  userId?: UserId
}

export type UseCategoryFormReturn = {
  name: string
  setName: (value: string) => void
  parentIds: CategoryId[]
  setParentIds: (value: CategoryId[]) => void
  color: string | undefined
  setColor: (value: string | undefined) => void
  error: string | null
  isSubmitting: boolean
  isDeleting: boolean
  isEditing: boolean
  isOwned: boolean
  editingCategoryId: CategoryId | null
  resetForm: () => void
  loadForEditing: (category: CategoryFormData) => void
  handleSubmit: () => Promise<{ id: CategoryId } | false | null>
  handleDelete: () => Promise<boolean>
}

export function useCategoryForm(): UseCategoryFormReturn {
  const currentUserId = useCurrentUserId()
  const simple = useSimpleEntityForm<CategoryId>({
    repository: categoryRepository as unknown as {
      create: (data: Record<string, unknown>) => Promise<{ recordId: string }>
      update: (id: CategoryId, data: Record<string, unknown>) => Promise<void>
      softDelete: (id: CategoryId) => Promise<void>
    },
    userId: currentUserId,
  })

  const [parentIds, setParentIds] = useState<CategoryId[]>([])
  const [color, setColor] = useState<string | undefined>(undefined)

  const loadForEditing = useCallback(
    (category: CategoryFormData) => {
      simple.loadForEditing({
        name: category.name,
        editingId: category.categoryId,
        editingOwnerId: category.userId ?? null,
      })
      setParentIds(category.parentIds ?? [])
      setColor(category.color)
    },
    [simple.loadForEditing],
  )

  const resetForm = useCallback(() => {
    simple.resetForm()
    setParentIds([])
    setColor(undefined)
  }, [simple.resetForm])

  const handleSubmit = useCallback(async () => {
    return simple.handleSubmit((name, isEditing) => ({
      parentIds: parentIds.length > 0 ? parentIds : undefined,
      color: color ?? undefined,
    }))
  }, [simple.handleSubmit, parentIds, color])

  const handleDelete = useCallback(async () => {
    return simple.handleDelete()
  }, [simple.handleDelete])

  return {
    name: simple.name,
    setName: simple.setName,
    parentIds,
    setParentIds,
    color,
    setColor,
    error: simple.error,
    isSubmitting: simple.isSubmitting,
    isDeleting: simple.isDeleting,
    isEditing: simple.isEditing,
    isOwned: simple.isOwned,
    editingCategoryId: simple.editingId,
    resetForm,
    loadForEditing,
    handleSubmit,
    handleDelete,
  }
}
```

### Step 4: Verify

```bash
npx tsc --noEmit
npm run test -- --run
grep -n 'setIsSubmitting\|setIsDeleting\|resolveErrorMessage' domains/finance/hooks/useStoreForm.ts domains/finance/hooks/useCategoryForm.ts
```

## Files to create

- `domains/finance/hooks/useSimpleEntityForm.ts`

## Files to modify

- `domains/finance/hooks/useStoreForm.ts` (full replacement)
- `domains/finance/hooks/useCategoryForm.ts` (full replacement)

## Acceptance criteria

1. `npx tsc --noEmit` passes
2. `npm run test -- --run` baseline passes (no new failures)
3. `grep` shows zero occurrences of `setIsSubmitting`, `setIsDeleting`, or `resolveErrorMessage` in the two refactored files (all moved to the generic hook)

## Notes for agent

- The `as unknown as { create, update, softDelete }` casts for the repository are safe — the runtime signatures match. This is the same pattern used throughout the codebase (see audit finding: 61 `as unknown` casts). Do NOT clean up the type system here — that is out of scope.
- The `onSuccess` callback is optional and unused by both current callers. It's provided as an extension point.
- `handleDelete` is wrapped in `useCallback` at the consumer level even though it just delegates to `simple.handleDelete`. This is necessary to maintain a stable reference if the consumer caches it.
- `loadForEditing` in the category form needs the extra `setParentIds`/`setColor` calls after `simple.loadForEditing` because the generic hook doesn't know about extra fields.
- Verify `domains/finance/hooks/index.ts` still exports both hooks — lines 13 and 116:
  ```
  export { useCategoryForm } from './useCategoryForm';
  export { useStoreForm } from './useStoreForm';
  ```
- Before running the acceptance criteria grep, note that useSimpleEntityForm.ts itself imports resolveErrorMessage. This is expected and correct — the grep in TASK-04 does not check this file, so there is no conflict. Do not remove that import.
