# Recuerdos — Principal Engineer Architecture Audit

**Date:** 2026-04-25
**Scope:** Full codebase — architecture, domains, frontend, backend, design system, data flow, duplication, scalability
**Grade:** **C+** — Functional but structurally fragile. Will not survive 2x complexity growth without significant rework.

---

## A. Executive Summary

### Overall Assessment

App works. Architecture does not scale. Core problem: **two god-files** (`convex/finance.ts` at 2528 lines, `convex/health.ts` at 3014 lines) contain ALL backend logic for their domains — queries, mutations, helpers, types, business rules, validation, data transformations — in single monolithic files. Frontend domain boundaries are better but inconsistent. Design system has real structure but identity crisis between two theme modes. Shared abstractions are mostly honest. Folder structure reflects intent but not enforcement.

### Biggest Systemic Risks

1. **God-file backend** — `finance.ts` (2528L) and `health.ts` (3014L) are unmaintainable. Any change requires understanding 3000 lines of tightly coupled code. No developer can safely modify these without high regression risk.
2. **Massive function-level duplication** — Scope-resolution pattern (personal/group/all) copy-pasted ~15 times in `finance.ts`. Same 3-way branching logic repeated in every query.
3. **`v.any()` schema fields** — `trackerEvents.data`, `trackerItems.attributes`, `userTrackers.config` are all `v.any()`. No runtime safety. No type-level guarantees. All domain logic relies on manual runtime coercion (`as Record<string, unknown>`).
4. **Cross-domain coupling** — `useWorkoutDay` hook imports from `health` domain (steps, ingested workouts). Home screen reaches into 3 domain internals.
5. **No domain boundary enforcement** — Nothing prevents importing from any domain into any other. Boundaries exist by convention only.

### Biggest Long-Term Threats

- Adding 1 new domain requires touching god-files, creating new scope patterns, and hoping nothing breaks
- `trackerEvents` table is becoming an append-only god-table for all domains (health, finance, future domains)
- No testing infrastructure means refactors are high-risk
- Theme system fork (cupcake/modern) adds maintenance burden to every new component

### Most Urgent Structural Issues

1. Split `convex/finance.ts` and `convex/health.ts` into domain-scoped modules
2. Extract scope-resolution into reusable helper (eliminates ~500 lines of duplication)
3. Replace `v.any()` with discriminated union validators
4. Establish import boundary enforcement

---

## B. Detailed Findings

### CRITICAL

#### B.1 — Backend God-Files

| | |
|---|---|
| **Problem** | `convex/finance.ts` = 2528 lines. `convex/health.ts` = 3014 lines. Each contains ALL queries, mutations, helpers, types, validation, and business logic for an entire domain in one flat file. |
| **Why dangerous** | Impossible to understand change impact. Any modification risks regressions across unrelated functions. Merge conflicts guaranteed when multiple features touch same file. No separation between public API and internal helpers. Cognitive load exceeds human capacity. |
| **Root cause** | Convex file-based routing encourages putting exports in single files. No deliberate decomposition was applied. |
| **Refactor** | Split into `convex/finance/` directory: `queries.ts`, `mutations.ts`, `helpers.ts`, `types.ts`, `validation.ts`. Same for health. Use internal helpers shared via imports. Convex supports nested file-based routing (`api.finance.queries.listTransactions`). |

#### B.2 — Scope Resolution Duplication (Finance)

| | |
|---|---|
| **Problem** | The personal/group/all 3-way branching pattern appears in `listScopedTrackerItems`, `getFinanceCategories`, `listFinanceTransactionsInMonth`, `listAllFinanceTransactions`, `listTransactions`, `getMonthlySummary`, `getCategoryBreakdown`, `getAccountBalances`, `getPlannedVsActual`, `getLoanStatus`, `listSavingsStatus`, `getFinanceDashboard` — minimum 12 occurrences. Each is 15-30 lines of near-identical code. |
| **Why dangerous** | ~400+ lines of structural duplication. Any change to scope logic (e.g., adding "shared" scope) requires modifying 12+ locations. Bug in one copy won't be caught in others. |
| **Root cause** | Scope pattern emerged organically. No abstraction was extracted. |
| **Refactor** | Create `scopedQuery<T>(ctx, userId, userGroupIds, scopeArgs, personalFn, groupFn): Promise<T[]>` that encapsulates the 3-way branch. Every scoped query reduces to 3-5 lines. |

#### B.3 — `v.any()` Schema Fields Destroy Type Safety

| | |
|---|---|
| **Problem** | `trackerEvents.data: v.any()`, `trackerItems.attributes: v.any()`, `userTrackers.config: v.any()`. These are the most critical fields in the system — they contain all actual business data. |
| **Why dangerous** | No validation on write. No shape guarantee on read. Every consumer must manually coerce with `as Record<string, unknown>` and check every field with `typeof x === 'number'`. Silent data corruption is possible. Schema evolution is invisible. |
| **Root cause** | Desire for "flexible" tracker system. EAV-like pattern chosen for extensibility. |
| **Refactor** | Use `v.union()` with discriminated shapes: `v.union(v.object({ entryType: v.literal("weight"), weight: v.number() }), v.object({ entryType: v.literal("steps"), steps: v.number() }), ...)`. For `attributes`, use per-trackerType validators. This gives compile-time + runtime safety while preserving extensibility. |

#### B.4 — `trackerEvents` Is a God-Table

| | |
|---|---|
| **Problem** | Single `trackerEvents` table stores: weight logs, step logs, calorie logs, body measurements, health measurements (blood pressure, glucose), injections, injection side effects, AND all finance transactions. It has 10 indexes. |
| **Why dangerous** | All domains compete for write throughput on one table. Index count grows with each domain. Query patterns diverge making index design contradictory. Single schema change impacts all domains. Cross-domain data leaks possible through broad index scans. |
| **Root cause** | Designed as generic "event store" pattern. Worked for health domain alone; broke when finance was added. |
| **Refactor** | Finance transactions should migrate to dedicated `finance_transactions` table with proper typed schema. `trackerEvents` should be reserved for health-domain events only (or further split). This decouples domain lifecycles. |

### HIGH

#### B.5 — Cross-Domain Import Leakage

| | |
|---|---|
| **Problem** | `useWorkoutDay` (workouts domain) imports `api.health.getWorkoutsForUser`, `api.health.listStepsHistory`, `api.health.getSetupState`, `api.health.getDashboard`. Home screen imports from `domains/health`, `domains/workouts`, and calls `api.finance.*` directly. |
| **Why dangerous** | Domain boundaries become meaningless if any domain can reach into any other. Changes to health backend ripple into workout frontend. |
| **Root cause** | Steps and ingested workouts conceptually span both domains. No "shared data feed" abstraction exists. |
| **Refactor** | Create a `domains/activity` shared context or expose cross-domain data through a dedicated query (`getActivitySummary`) that aggregates workout + health signals. Screens should only import from their own domain + shared UI. |

#### B.6 — Frontend Finance Screen Architecture Inconsistency

| | |
|---|---|
| **Problem** | Finance has `domains/finance/screens/`, `domains/finance/hooks/`, `domains/finance/components/`, `domains/finance/context/`, `domains/finance/types/`. Health has `dashboardScreen.tsx` and `historyScreen.tsx` at root level + `components/`, `editors/`, `hooks/`, `styles/`, `types/` subdirs. Workouts has `screen.tsx` + `components/`, `hooks/`, `screens/`, `types/`. Routines has `screen.tsx` + `components/`, `hooks/`, `screens/`, `types/`. No two domains have the same internal structure. |
| **Why dangerous** | No predictable structure = no mental model. New developers can't find anything. Adding a new domain requires inventing structure from scratch. |
| **Root cause** | Each domain evolved independently at different times with different patterns. |
| **Refactor** | Standardize to: `domains/{name}/screens/`, `domains/{name}/components/`, `domains/{name}/hooks/`, `domains/{name}/types/`, `domains/{name}/context/` (optional). All domains must follow same blueprint. |

#### B.7 — `_layout.tsx` Screen Registration Explosion

| | |
|---|---|
| **Problem** | `app/_layout.tsx` has 10 `<Stack.Screen>` registrations, 8 of which have IDENTICAL options objects (headerLeft, headerTitle, headerRight). Each is 6 lines of identical JSX. |
| **Why dangerous** | ~50 lines of pure duplication. Every new route requires copy-pasting the same options block. Easy to forget one, creating inconsistent headers. |
| **Root cause** | No `defaultScreenOptions` or helper was created for the common case. |
| **Refactor** | Extract `defaultScreenOptions(onOpenSidebar)` function. Use `Stack.Screen` only for screens that deviate from defaults. ~50 lines → ~10 lines. |

#### B.8 — `toDayKey` / `pad` Duplicated 3 Times

| | |
|---|---|
| **Problem** | `toDayKey()` and `pad()` are implemented in: `utils/dateUtils.ts` (frontend, local time), `convex/finance.ts` (UTC), `convex/health.ts` (local time). `domains/finance/utils.ts` has yet another `toDayKey()`. Three implementations with subtly different timezone behavior (UTC vs local). |
| **Why dangerous** | Timezone bugs are guaranteed. Some paths create day keys in UTC, others in local time. Off-by-one-day bugs across timezone boundaries. |
| **Root cause** | Backend and frontend can't share code directly in Convex architecture. But within backend, deduplication was possible and wasn't done. |
| **Refactor** | Create `convex/shared/dateUtils.ts` with canonical `toDayKey`, `pad`, `parseDayKey`, `ensureDayKey`, `dayKeyToDate` used by ALL backend files. Frontend keeps its own copy in `utils/dateUtils.ts`. Document timezone contract explicitly (UTC for backend, local for frontend). |

#### B.9 — Auth Pattern Inconsistency

| | |
|---|---|
| **Problem** | Some backend queries use `getAuthUserId(ctx)` directly and return empty/null for unauthenticated users. Others use `requireAuth(ctx)` which throws. Mixed patterns within same file (`health.ts` uses both). Finance always throws. |
| **Why dangerous** | Inconsistent auth behavior. Some queries silently return empty data; others throw. Frontend has to handle both patterns. |
| **Root cause** | Queries that existed before `requireAuth` helper was created never migrated. |
| **Refactor** | Establish rule: queries return null/empty for unauthed (graceful). Mutations always throw via `requireAuth`. Migrate all queries to consistent pattern. |

#### B.10 — `getFinanceDashboard` Is a God-Query

| | |
|---|---|
| **Problem** | `getFinanceDashboard` (line 2399-2527) makes 6 parallel DB reads, then performs complex aggregation across all of them: monthly summary, account balances, loan status, savings status. Returns massive composite object. |
| **Why dangerous** | Single subscription invalidates on ANY financial data change. Performance degrades linearly with transaction count. Frontend receives massive payload even when only viewing one section. Convex reactive subscriptions re-fire for any change to any read document. |
| **Root cause** | Optimization attempt to reduce number of subscriptions. Overcorrected — now one subscription covers everything. |
| **Refactor** | Keep individual queries (`getMonthlySummary`, `getAccountBalances`, etc.) as primary API. `getFinanceDashboard` should be removed or made into a non-reactive action for initial load only. Let each screen subscribe to only what it needs. |

### MEDIUM

#### B.11 — `readAccountData` / `readCategoryData` / `readPlanData` / `readLoanData` / `readSavingData` — Unsafe Casts

Every `read*Data` function in `finance.ts` is just `return item.attributes as SomeType`. No validation. If data shape drifts, these silently produce malformed objects.

**Refactor:** Add runtime shape check or use Zod/custom validator on read path.

#### B.12 — Missing Error Boundaries

Only `RouteErrorBoundary` exists in `components/ui/`. No domain-level error boundaries. A crash in one domain card on home screen crashes entire app.

#### B.13 — `components/ui/` vs `ui/components/` — Two UI Component Directories

`components/ui/` contains: DayPlannerModal, KeyboardToolbar, RouteErrorBoundary, Sidebar, SortableList.
`ui/components/` contains: Badge, Button, Card, Chip, Modal, Typography, etc.

Two directories with "UI components" creates confusion. `components/ui/` is really "app-level UI" not "design system UI" but naming doesn't communicate that.

**Refactor:** Rename `components/ui/` to `components/app/` or merge into `ui/`.

#### B.14 — No i18n in Domain Components

`domains/finance/utils.ts` has hardcoded locale `'es-ES'` in `Intl.NumberFormat`. Home screen has hardcoded Spanish strings ("Sin rutina asignada", "Cargando..."). Finance components mix `t()` calls with raw Spanish text.

#### B.15 — `lib/convex/queries.ts` and `lib/convex/mutations.ts` Are Trivial Re-exports

```ts
// queries.ts
export { api } from "convex/_generated/api";
export type { Id } from "convex/_generated/dataModel";
```

These add an indirection layer with zero value. Every import goes through `@/lib/convex/queries` instead of direct `convex/_generated/api`. Costs readability with no benefit.

#### B.16 — Health Dashboard Returns 30+ Fields

`getDashboard` query returns object with 30+ fields covering: weight, steps, calories, medication, monthly progress, weekly progress, injection timing, history arrays, and latest entries. God-object return type.

#### B.17 — `.collect()` Used Without Bounds in Backend

`health.ts` uses `.collect()` without `.take()` in several queries: `getTrackersByType`, `getVolumeForRange`, `weightEvents`, `stepsEvents`, `monthStepsEvents`, `caloriesEvents`, `dayEvents`. Convex guidelines explicitly warn against unbounded `.collect()`.

### LOW

#### B.18 — Dead Code: `financeGoals.ts`, `financeGoalsMigration.ts`

`convex/financeGoals.ts` (9386B) and `convex/financeGoalsMigration.ts` (11B — literally just `//nothing\n`). Goals functionality appears to be integrated directly in `finance.ts` now.

#### B.19 — Stray File at Root: `a` (320B)

File named `a` at project root. Likely accidental.

#### B.20 — `build-1773962646584.aab` in Git

60MB Android build artifact in repo root. Should be gitignored.

#### B.21 — `entrenos.json` (747KB) in Root

Large JSON data file at root. Should be in a data/ directory or excluded from version control.

#### B.22 — Empty Domain Directories

`domains/routines/hooks/` — empty. `domains/routines/components/` — empty. Either use them or remove them.

#### B.23 — `devLog.ts` in Health Domain

Single-line file exporting nothing meaningful. Dead module.

---

## C. Duplication Matrix

| Duplicated Concern | Where It Exists | Why | Canonical Owner | Refactor Path |
|---|---|---|---|---|
| `toDayKey()` / `pad()` | `utils/dateUtils.ts`, `convex/finance.ts`, `convex/health.ts`, `domains/finance/utils.ts` | Backend can't import frontend utils; within-backend dedup never done | `convex/shared/dateUtils.ts` (backend), `utils/dateUtils.ts` (frontend) | Create shared backend module, delete copies |
| Scope resolution (personal/group/all) | 12+ locations in `convex/finance.ts` | Pattern emerged organically, never extracted | `convex/finance/scopeHelper.ts` | Extract `scopedQuery()` generic helper |
| `formatFinanceAmount` / `formatEUR` | Both in `domains/finance/utils.ts` | Different formatting needs, but overlapping intent | `domains/finance/utils.ts` — keep `formatFinanceAmount` only | Remove `formatEUR`, consolidate |
| Auth check pattern | `getAuthUserId` in queries, `requireAuth` in mutations, mixed in `health.ts` | Evolution over time | `convex/authHelpers.ts` | Standardize: queries use `getAuthUserId`, mutations use `requireAuth` |
| Category map construction | `useFinanceOverviewData`, `useFinanceTransactionsData`, `getCategoryBreakdown`, `getMonthlySummary` | Each consumer builds own `Map<Id, string>` from categories | Build once in hook or backend | Return categoryMap from backend query or create `useCategoryMap()` hook |
| Screen header options | 8 identical `Stack.Screen` option blocks in `_layout.tsx` | Copy-paste | Extract `defaultScreenOptions()` function | Single function, 8 call sites |
| `readHealthMeasurementPayload` legacy format handling | 3 branches for `measurement`, `blood_pressure`, `blood_glucose` subtypes | Legacy data migration | Migrate data, remove legacy branches | Run `migrateLegacyHealthMeasurements`, then delete legacy parsers |
| Tracker lookup pattern | `getTrackersByType`, `getTrackerByType`, `ensureTracker`, `ensureTrackerByType` | Different domains evolved different patterns | Unified `getOrCreateTracker()` in shared module | Merge into single pattern |
| `weekVolume` / `stepsHistory` / `ingestedWorkouts` subscriptions | `useWorkoutDay` subscribes to workout AND health data | Cross-domain data need | Dedicated cross-domain summary query | Create `getActivityDaySummary` that returns steps + workout done flags |
| Transaction coercion from Doc | `coerceTransactionFromDoc` called in every query/mutation that reads transactions | `trackerEvents` stores generic docs | Move finance to dedicated table | Dedicated `finance_transactions` table eliminates coercion entirely |

---

## D. Architecture Target State

### Ideal Boundary Rules

```
app/           → Route shells ONLY. Import from domains/, ui/.
                 No business logic. No direct Convex imports.
                 Max 20 lines per route file.

domains/{x}/   → Self-contained feature. May import from:
                 - Own internal modules
                 - ui/ (design system)
                 - hooks/ (global shared)
                 - utils/ (generic helpers)
                 NEVER from another domain.

ui/            → Pure visual primitives. Zero business logic.
                 Zero Convex imports. Zero domain knowledge.

hooks/         → Cross-domain hooks only (auth, cached query, theme).
                 No domain-specific logic.

convex/{x}/    → Backend module per domain. Internal helpers private.
                 Shared utils in convex/shared/.

utils/         → Pure functions. No React, no Convex, no side effects.
```

### Ideal Layering

```
┌─────────────────────────────────────┐
│  app/ (route shells)                │
├─────────────────────────────────────┤
│  domains/{x}/screens/               │  ← orchestration only
│  domains/{x}/hooks/                 │  ← data access + state
│  domains/{x}/components/            │  ← domain UI
│  domains/{x}/context/               │  ← domain-wide state
│  domains/{x}/types/                 │  ← contracts
├─────────────────────────────────────┤
│  ui/ (design system)                │  ← pure visual
│  hooks/ (global shared hooks)       │
│  utils/ (pure helpers)              │
├─────────────────────────────────────┤
│  convex/{domain}/queries.ts         │  ← public queries
│  convex/{domain}/mutations.ts       │  ← public mutations
│  convex/{domain}/helpers.ts         │  ← internal logic
│  convex/{domain}/types.ts           │  ← shared types
│  convex/shared/                     │  ← cross-domain utils
└─────────────────────────────────────┘
```

### Ownership Model

| Layer | Owner | Rule |
|---|---|---|
| `app/{route}` | Route team | Thin shell. `<ProtectedRoute><DomainScreen /></ProtectedRoute>` only. |
| `domains/{x}` | Domain team | Full ownership. No external imports from other domains. |
| `ui/` | Design system team | Changes require visual review. No domain logic. |
| `convex/{x}` | Backend team per domain | Schema changes require migration plan. |
| `convex/schema.ts` | Platform team | All schema changes go through central review. |

### Dependency Rules

```
app → domains → ui, hooks, utils
                ↓
            convex (via hooks only, never direct)

domains ✗→ domains  (FORBIDDEN)
ui ✗→ convex        (FORBIDDEN)
ui ✗→ domains       (FORBIDDEN)
```

### Domain Contract Rules

Each domain exports via `domains/{x}/index.ts`:
- Screen components (for route shells)
- Nothing else (hooks, components are internal)

Cross-domain data sharing goes through:
1. Dedicated Convex queries that aggregate cross-domain data
2. Global hooks in `hooks/` that wrap these queries
3. NEVER direct domain-to-domain imports

---

## E. Refactor Roadmap

### Phase 1: Highest ROI Structural Fixes (1-2 weeks)

> **Goal:** Eliminate biggest duplication and risk with minimal behavioral change.

| # | Change | Impact | Risk | Dependencies |
|---|---|---|---|---|
| 1.1 | Create `convex/shared/dateUtils.ts` with canonical date helpers | Eliminates 4x `toDayKey` duplication, fixes timezone inconsistency | Low | None |
| 1.2 | Extract scope-resolution helper in `convex/finance/` | Eliminates ~400 lines of duplication | Low | None |
| 1.3 | Split `convex/finance.ts` → `convex/finance/{queries,mutations,helpers,types,validation}.ts` | Makes finance backend maintainable | Medium — requires testing all API paths | 1.2 |
| 1.4 | Split `convex/health.ts` → `convex/health/{queries,mutations,helpers,types}.ts` | Same for health | Medium | 1.1 |
| 1.5 | Extract `defaultScreenOptions()` in `_layout.tsx` | ~50 lines → ~10 lines | Very low | None |
| 1.6 | Delete dead files: `a`, `financeGoalsMigration.ts`, `devLog.ts`. Gitignore `.aab` and `entrenos.json`. | Reduces noise | Very low | None |

### Phase 2: Architecture Normalization (2-3 weeks)

> **Goal:** Consistent domain structure. Clean boundaries. Type safety.

| # | Change | Impact | Risk | Dependencies |
|---|---|---|---|---|
| 2.1 | Standardize all domain internal structures to same blueprint | Predictable codebase navigation | Low | Phase 1 |
| 2.2 | Replace `v.any()` with discriminated unions for `trackerEvents.data` | Runtime + compile-time type safety | Medium — requires data migration for malformed records | Phase 1 |
| 2.3 | Replace `v.any()` for `trackerItems.attributes` with per-type validators | Same | Medium | 2.2 |
| 2.4 | Fix cross-domain imports: extract `useActivitySummary` shared hook | Clean domain boundaries | Low | Phase 1 |
| 2.5 | Rename `components/ui/` → `components/app/` | Clarifies directory purpose | Very low | None |
| 2.6 | Standardize auth patterns in queries vs mutations | Consistent behavior | Low | Phase 1.4 |
| 2.7 | Replace unbounded `.collect()` with `.take(N)` in health backend | Prevents future perf cliff | Low | Phase 1.4 |

### Phase 3: Long-Term Scalability Hardening (3-4 weeks)

> **Goal:** Architecture can absorb 3 new domains + 2x complexity without structural changes.

| # | Change | Impact | Risk | Dependencies |
|---|---|---|---|---|
| 3.1 | Migrate finance transactions from `trackerEvents` → dedicated `finance_transactions` table | Decouples domain lifecycles. Eliminates `coerceTransactionFromDoc`. Proper typed schema. | High — data migration required | Phase 2 |
| 3.2 | Decompose `getFinanceDashboard` god-query | Per-section subscriptions = better reactivity perf | Medium | Phase 1.3 |
| 3.3 | Decompose `getDashboard` (health) god-query | Same | Medium | Phase 1.4 |
| 3.4 | Add ESLint import boundary rules (`eslint-plugin-boundaries` or `eslint-plugin-import`) | Enforce domain isolation automatically | Low | Phase 2.4 |
| 3.5 | Add integration tests for critical backend paths (finance CRUD, health logging) | Safety net for future refactors | Medium effort, low risk | Phase 2 |
| 3.6 | Add `domains/{x}/README.md` with domain contract documentation | Developer onboarding, boundary documentation | Very low | Phase 2.1 |
| 3.7 | Evaluate theme system consolidation (cupcake → modern migration path) | Reduces dual-theme maintenance burden | Decision needed from product | None |

---

## F. Non-Negotiable Rules

### Backend Rules

1. **No file > 500 lines** in `convex/`. Split at 300 if possible. 
2. **No `v.any()` on new fields.** All new schema fields must have typed validators.
3. **Scope resolution uses shared helper.** Never copy-paste the personal/group/all branch again.
4. **Queries: bounded reads.** Every `.collect()` must have documented justification or use `.take(N)`.
5. **Auth pattern:** Queries return null/empty for unauthed. Mutations throw via `requireAuth`. No exceptions.
6. **One function per mutation/query.** No god-queries that aggregate unrelated data into composite returns.

### Frontend Rules

7. **Route files are shells.** `app/{route}.tsx` = `<ProtectedRoute><DomainScreen /></ProtectedRoute>`. Max 20 lines.
8. **No cross-domain imports.** `domains/X` never imports from `domains/Y`. Use shared hooks in `hooks/`.
9. **Screens are orchestration-only.** No business logic, no data transformation, no calculation. Delegate to hooks and components.
10. **Design system has no domain knowledge.** `ui/` must never import from `domains/` or `convex/`.

### Schema Rules

11. **New domains get their own tables.** No appending to `trackerEvents` for new feature domains.
12. **All indexes documented.** Every index must have a comment explaining its access pattern.
13. **Schema changes require migration plan.** No "just add a field" changes without documenting impact on existing data.

### Process Rules

14. **New domains must follow standard blueprint.** Copy `domains/_template/` (to be created) not an existing domain.
15. **No hardcoded locale strings in domain components.** All user-facing text through `i18n/`.
16. **No build artifacts in repository.** `.aab`, `.ipa`, large JSON data files must be gitignored.
