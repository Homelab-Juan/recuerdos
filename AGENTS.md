<!-- convex-ai-start -->
This project uses [Convex](https://convex.dev) as its backend.

When working with Convex code, **always read `convex/_generated/ai/guidelines.md` first** for important guidelines on how to correctly use Convex APIs and patterns. The file contains rules that override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running `npx convex ai-files install`.
<!-- convex-ai-end -->

## Architecture Rules

### Domain Isolation (Hard)

Domain modules in `domains/` MUST be self-contained. The following import directions are **FORBIDDEN**:

```bash
# NEVER allow these:
domains/workouts → domains/health
domains/health → domains/workouts
domains/health → domains/routines
domains/routines → domains/health
domains/finance → any other domain
```

### Allowed Import Directions

```bash
# YES - domains may import from:
domains/* → hooks/
domains/* → ui/
domains/* → lib/
domains/* → utils/

# NO - domains MUST NOT import from other domains:
domains/* → domains/*
```

### Component Ownership

- UI primitives: `ui/components/` - visual only, no business logic
- App-level: `components/ui/` - shared but domain-agnostic
- Domain: `domains/*/components/` - domain-specific

### Route Files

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

Business logic MUST be in hooks:

```tsx
// GOOD: hooks encapsulate data + mutations
export function useWorkoutDay(selectedDayKey, ...) {
  // server subscriptions, mutations, derived state
  return { ... };
}

// BAD: screen manages business logic
function WorkoutsScreen() {
  const data = useCachedQuery(...); // violates separation
}
```