## Task 16 — Fix routines domain violation

**Spec section:** 8.3
**Files created:** `domains/routines/hooks/useRoutines.ts`, `domains/routines/hooks/index.ts`
**Files modified:** `domains/routines/RoutinesScreen.tsx`
**Done when:** RoutinesScreen still works. No `useCachedQuery` or `useConvexMutation` calls in RoutinesScreen.tsx.
**Depends on:** none

### Prompt

Extract inline Convex queries and mutations from `domains/routines/RoutinesScreen.tsx` into a dedicated hook.

**Context:** `domains/routines/RoutinesScreen.tsx` currently calls `useCachedQuery` and `useConvexMutation` inline in the component, which violates the project's separation architecture. The screen should only render UI; all data access and business logic belongs in hooks.

**Before starting:** Read `domains/routines/RoutinesScreen.tsx` in full. Identify every instance of:
- `useCachedQuery` calls
- `useConvexMutation` calls
- `api.workout.routines.*` references
- `useEffect` that derives state from query results
- State variables derived from query data

**Create `domains/routines/hooks/useRoutines.ts`:**

Extract ALL of the following into the hook:

1. All `useCachedQuery` calls:
   - `routinesData = useCachedQuery(api.workout.routines.listAll)`
   - `exercises = useCachedQuery(api.workout.routines.getExercises, selectedId ? { routineId: selectedId } : 'skip')`

2. All `useConvexMutation` calls (all 7):
   - `createRoutine`, `renameRoutine`, `deleteRoutine`
   - `addExercise`, `updateExercise`, `deleteExercise`
   - `reorderExercises`

3. All derived state:
   - `routines: Routine[] = routinesData ?? []`
   - `selectedRoutine = routines.find(r => r._id === selectedId) ?? null`

4. The `useEffect` for auto-selecting the first routine

5. All handler functions:
   - `handleCreate` — calls `createRoutine`, updates `selectedId` on success
   - `handleDelete` — wraps `deleteRoutine` with no alert (alert stays in screen)
   - `handleAddExercise` — calls `addExercise` with form values
   - `handleSaveEdit` — calls `updateExercise` with edit form values
   - `handleDeleteExercise` — wraps `deleteExercise` (alert stays in screen)
   - `handleReorder` — calls `reorderExercises` with ordered keys
   - `startRename` / `commitRename` — manage rename state (rename text state stays in screen since it's UI-only)

**Create `domains/routines/hooks/index.ts`:**

```typescript
export { useRoutines } from './useRoutines'
```

**Update `domains/routines/RoutinesScreen.tsx`:**

- Remove all `useCachedQuery` and `useConvexMutation` calls and their imports (`import { useCachedQuery } from ...`, `import { useConvexMutation } from ...`, `import { api, type Id } from ...`)
- Import `useRoutines` from `@/domains/routines/hooks`
- Call `const routines = useRoutines()` at the top
- Destructure all values: `{ routines, selectedId, setSelectedId, selectedRoutine, exercises, createRoutine: handleCreate, ... }`
- Remove the `useEffect` for auto-selection (it's in the hook now)
- Keep UI state: `renamingRoutine`, `renameText`, `createModalVisible`, `editingId` — these are screen-only state

Make sure `RoutinesScreen.tsx` exports the same component with the same name. The component's UI rendering (JSX) must not change.
