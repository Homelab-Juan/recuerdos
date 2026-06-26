# Copilot Instructions

## Execution Principle

When generating or modifying code:

- Correct architecture, theming, and placement is more important than minimizing changes.
- Violating structure or theming rules makes a solution incorrect, even if it works.

## Rule Priority

When rules conflict, follow this order:

1. Theming rules (highest priority)
2. Architecture boundaries
3. Data access patterns
4. Domain-specific constraints
5. Code style and conventions (lowest priority)

---

## Core Mental Model

- The app is layered and additive. Boundaries are strict.
- Route files under `app/*` are orchestration wrappers, not feature implementations.
- Domain behavior lives in `domains/*` and backend logic in `convex/*`.
- Shared UI primitives live in `shared/ui/components/*` and must remain domain-agnostic.
- Theme behavior is centralized in `shared/ui/theme/*` and consumed through `useTheme()`.
- Data reads must use the shared stale-while-revalidate hook `useCachedQuery` unless a proven exception exists.

---

## Architecture Rules

### 1) Routing Layer (`app/*`)
- MUST keep route files thin: auth guards, error boundaries, provider wiring, and screen composition only.
- MUST NOT contain business logic, query orchestration, or domain state.
- MUST use `ProtectedRoute` for authenticated areas and `PublicOnlyRoute` for public routes.
- MUST keep error isolation where established.
- MUST NOT import Convex logic or implement domain algorithms.
- MUST NOT duplicate navigation logic outside `app/_layout.tsx`.

---

### 2) Domain Layer (`domains/*`)
- MUST contain feature screens, hooks, and domain-specific components.
- MUST own domain orchestration (queries, batching, mutations, derived state).
- MUST isolate domain logic from other domains unless explicitly shared.
- MUST move reusable logic to `shared/ui/*`, `shared/hooks/*`, or `shared/utils/*`.
- MUST NOT contain generic reusable UI primitives.

---

### 3) Shared UI Layer (`shared/ui/components/*`, `shared/ui/layout/*`, `components/ui/*`)
- MUST be domain-agnostic and reusable.
- MUST use `useTheme()` for all styling.
- MUST encapsulate reusable visual and interaction patterns.
- MUST NOT contain business logic or domain-specific strings.
- MUST NOT import from `domains/*`.

---

### 4) Theme Layer (`shared/ui/theme/*`, `shared/ui/victorian/*`, `shared/ui/modern/*`)
- MUST define all tokens (colors, fonts, spacing, depth).
- MUST expose theme via `ThemeProvider` and `useTheme()`.
- MUST isolate theme-specific components inside their theme folders.
- MUST NOT leak raw token imports into shared or domain layers.

---

### 5) Backend Layer (`convex/*`)
- MUST enforce auth and ownership in all mutations.
- MUST return safe defaults for unauthenticated reads.
- MUST use index-based queries and bounded reads.
- MUST preserve canonical formats (e.g., `YYYY-MM-DD`).
- MUST NOT trust client-provided ownership data.
- MUST NOT use non-indexed queries when indexes exist.

---

## Decision Trees

### Where should this code go?

1. Is it routing, auth, providers, or error boundaries?
   → `app/*`

2. Is it domain-specific logic or UI?
   → `domains/<domain>/*`

3. Is it reusable UI with no domain logic?
   → `shared/ui/components/*` or `shared/ui/layout/*`

4. Is it data logic?
   - Client → domain hooks
   - Server → `convex/*`

5. Is it shared utility?
   → `shared/utils/*` or `shared/hooks/*`

---

### Should I modify existing code or create new?

1. Does an existing file already handle this responsibility?
   - Yes → modify it
   - No → create new

2. Would adding this violate its responsibility?
   - Yes → create a new module in the correct layer

---

### Should I create a new component?

1. Used in multiple places?
   → shared component

2. Domain-specific?
   → domain component

3. Existing component covers 80%+?
   → extend/refactor existing

4. Similar component exists but not perfect?
   → MUST refactor or extend, MUST NOT duplicate

---

### How do I access data?

- Reads → `useCachedQuery`
- Conditional → `'skip'`
- Complex → batch in domain hook
- Writes → mutations via domain hooks
- Large lists → indexed + bounded queries

---

## Theming Rules (Strict)

### Mandatory

- MUST call `useTheme()` in any UI-rendering component
- If a component renders UI and does NOT call `useTheme()`, it is incorrect
- MUST use:
  - `colors.*`
  - `fonts.*`
  - `tokens.*`

---

### Styling Rules

- No hardcoded colors or fonts
- Borders:
  - modern → 1px
  - victorian → 2px

---

### Theme branching

Use:
const isModern = themeName === 'modern';

- Victorian visuals MUST be gated behind `themeName !== 'modern'`

---

### Strict placement

- Victorian tokens ONLY allowed in:
  - `shared/ui/theme/*`
  - `shared/ui/victorian/*`

- NEVER allowed in:
  - `shared/ui/components/*`
  - `domains/*`

---

### Components

- MUST use:
  - `ThemedCard`
  - `ThemedFrame`

- MUST NOT use:
  - `OrnateCard`
  - `OrnateFrame` (outside theme layer)

---

## Data Access Rules

- MUST use `useCachedQuery`
- MUST NOT store `undefined`
- MUST use `'skip'` for conditional queries
- MUST batch reads (no per-item subscriptions)
- MUST use indexed queries
- MUST enforce ownership server-side

---

## Domain Constraints

### Workouts
- Templates are NOT date-bound
- Use `calendarAssignments` for dates
- Preserve ordering + batching
- Support side tracking correctly
- MUST NOT reintroduce removed models

---

### Health
- Built on tracker primitives
- MUST preserve event structure and relationships
- MUST gate reads until setup
- MUST preserve migrations

---

### Finance
- MUST enforce scope rules (`personal`, `group`, `all`)
- MUST validate `groupId`
- MUST NOT duplicate scope logic in UI

---

## Anti-Patterns (Forbidden)

- Importing victorian tokens outside allowed scope
- Hardcoded fonts/colors
- Per-item subscriptions
- Business logic in routes
- Component duplication
- Ignoring soft deletes
- Missing i18n

---

### Anti-pattern handling

- MUST NOT replicate existing anti-patterns
- SHOULD fix them if within scope

---

## Additional Constraints

- MUST NOT introduce new abstractions unless justified by reuse
- MUST prefer existing patterns over new ones

---

## Checklist Before Writing Code

- Correct layer?
- No logic in routes?
- Reused components?
- Theming correct?
- No hardcoded styles?
- Data access correct?
- Queries batched?
- Ownership enforced?
- Domain invariants preserved?
- i18n applied?
- No edits to generated files?
