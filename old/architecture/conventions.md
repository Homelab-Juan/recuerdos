# Conventions & architecture rules

## Conventions & good practices

- **Public API only across domains** — see [Domain Isolation (Hard)](#domain-isolation-hard).
  Enforced by `eslint-rules/no-cross-domain.js` + `scripts/check-domain-boundaries.js`.
- **Data reads → repository methods** (e.g. `transactionRepository.list(...)`). Hooks use
  `useState` + `useCallback` + `useEffect` to load data. No more `useCachedQuery` for
  migrated domains (only social/share modals still use it).
- **Writes → repository methods** (e.g. `transactionRepository.create(...)`). Each write
  enqueues to `sync_queue` automatically. No more `useConvexMutation`.
  See `lib/repositories/finance/transactionRepository.ts` for the canonical pattern.
- **Theming is mandatory.** Any component rendering UI calls `useTheme()`. No
  hardcoded colors/fonts — use `colors.*`, `fonts.*`, `tokens.*`. Gate Victorian
  visuals behind `themeName !== 'modern'`. Victorian tokens only inside
  `shared/ui/theme/*` and `shared/ui/victorian/*`.
- **i18n for every user-facing string.** Add keys to **both** `i18n/es.ts`
  (source of truth) and `i18n/en.ts`. Never hardcode display text in components,
  and never put domain-specific i18n keys inside `shared/ui/` (pass via prop).
- **Thrown errors are localized via codes.** Backend throws
  `throw new ConvexError({ code: "<code>" })` (import from `convex/values`).
  Add the code to the `errors.*` namespace in both locales. Frontend catch sites
  display `resolveErrorMessage(e)` (`@/shared/utils/resolveErrorMessage`) — never
  `e.message`. Reuse generic codes (`not_found`, `no_access`, `unauthenticated`,
  `generic`) where possible.
- **Naming:** screens `PascalCaseScreen.tsx`; descriptive filenames
  (`budgetCalculations.ts`, not `utils.ts`/`helpers.ts`); **all file names and
  code identifiers in English** (user-facing copy may be Spanish).

Shared UI patterns (DataCard, typography, layout, section headers, list
rendering, grid, empty states, credit account details, SwipeableTabs
auto-refresh, Local-First Reactivity):
[`../reference/ui-patterns.md`](../reference/ui-patterns.md).

## Domain Isolation (Hard)

Domain modules in `domains/` MUST be self-contained. A domain may **reuse
another domain only through its public barrel** (`@/domains/<other>`). Reaching
into another domain's internal files is **FORBIDDEN**:

```bash
# NEVER allow these (deep internal imports):
domains/health   → @/domains/workouts/components/...
domains/routines → @/domains/workouts/hooks/...
domains/finance  → @/domains/<anything>/<internal-file>

# ALLOWED (public barrel reuse, sparingly):
domains/routines → @/domains/workouts          # e.g. ExerciseForm
```

Exception: `domains/activity` is the single allowlisted **aggregator** and may
compose other domains via their barrels. Don't introduce new composites.

## Allowed Import Directions

```bash
# YES - domains may import from:
domains/* → shared/hooks/
domains/* → shared/ui/
domains/* → lib/
domains/* → shared/utils/
domains/* → @/domains/<other>     # ONLY the public barrel, never internals

# NO:
domains/* → @/domains/<other>/<internal file or folder>
```

## Component Ownership

- UI primitives: `shared/ui/components/` - visual only, no business logic
- App-level: `components/ui/` - shared but domain-agnostic
- Domain: `domains/*/components/` - domain-specific

## Route Files

Routes in `app/` MUST be thin shells:

```tsx
// GOOD: app/workouts/index.tsx
import { WorkoutsScreen } from '@/domains/workouts';
export default () => <WorkoutsScreen />;

// BAD: contains business logic
export default () => {
  // fetch data, call mutations, manage state <- FORBIDDEN
};
```

### Hooks

Business logic MUST be in hooks. Hooks talk to repositories:

```tsx
// GOOD: hooks encapsulate data access via repository
export function useWorkoutDay(selectedDayKey, ...) {
  // calls workoutRepository, manages state
  return { ... };
}

// BAD: screen manages business logic
function WorkoutsScreen() {
  const data = useCachedQuery(...); // violates separation (unless social)
}
```
