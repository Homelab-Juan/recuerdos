# Decision Options — Architecture Audit Phase 3

Read-only synthesis. No decision made here. Sources: `cross-cutting/*.md` §5 options, domain-coupling graph, `CRITICAL_FINDINGS.md` one-liners, feature counts from domain `## 7. Features` sections.

## 1. Cross-cutting options pulled in

### Navigation (`cross-cutting/navigation.md` §5)
- N1 expo-router-first tabs (medium): real URL routes + shared active helper for all in-domain tabs. Does NOT fix dead router code, duplicated deep-links, auth-redirect fan-out, `as any` bypasses.
- N2 in-house convention + tests (small): destination constants, verb rules, unified active matcher, source-level tests. Does NOT fix swipe-tab deep-linkability or back-button divergence.
- N3 worst-offenders-only (small): remove dead declarations, dedup `/settings/user` deep-link, register missing Stack screens. Does NOT fix verb/active-state/`as any` issues.
- N4 deep-linkable nested routes for swipe-tab domains (large): sub-routes for health/workouts/settings tabs. Does NOT fix verb discipline or auth-redirect duplication.

### Theming (`cross-cutting/theming.md` §5)
- T-A adopt RN UI/theming framework (large). Does NOT settle data-vs-chrome palette or stop literals without lint.
- T-B harden in-house tokens + lint/test gate (medium). Does NOT reduce two-theme branch complexity.
- T-C worst-offenders-only token fixes (small). Does NOT fix palette fork, `isModern` fan-out, recurrence.
- T-D split semantic vs data palettes explicitly (small-medium). Does NOT fix enforcement or shadow/overlay sprawl.

### UI components (`cross-cutting/ui-components.md` §5)
- U-A adopt external RN UI framework (large). Does NOT solve badge/amount/bubble duplication, four-dialog-systems choice, theme-branch complexity.
- U-B harden in-house kit + lint/reviews (medium). Does NOT auto-migrate existing drift or prevent prop sprawl.
- U-C token hygiene only (small-medium). Does NOT solve structural duplication.
- U-D tactical worst-offender fixes, no new rules (small). Does NOT stop recurrence or kit gaps.

### State management (`cross-cutting/state-management.md` §5)
- S-A enforce screen→hook→repository→SQLite + one reactivity primitive (medium). Does NOT solve social offline story, kvStore/SQLite preference convergence, server-wins conflict semantics.
- S-B small client store for ephemeral/preference state, SQLite stays persistence (medium-large). Does NOT solve component-level repo reads, capped WorkoutsCard filter, cross-domain imports, sync conflict/cursor behavior.
- S-C worst-offenders-only (small): document social carve-out, fix WorkoutsCard predicate, hook-ify HealthHistoryScreen writes, converge one preference slice. Does NOT solve overlapping primitives or offline friend flows.

### Domain coupling (`cross-cutting/domain-coupling.md` §5)
- C1 strict boundaries via lint + import rules (medium). Does NOT house shared concepts or fix data bugs.
- C2 extract shared kernel for grants/prefs/steps-goal/rebuild hooks (large). Does NOT enforce itself or fix behavioral bugs.
- C3 worst-offenders-only facades + file moves (small-medium). Does NOT stop recurrence or break the sync↔finance backend cycle.

## 2. Coupling graph summary

Mermaid graph in `cross-cutting/domain-coupling.md` §4. Only bidirectional edge is `sync ↔ finance` (client SyncEngine naming finance + `convex/sync ↔ convex/finance` imports both ways). Only repo-level domain→domain edge is `fitness → health` (direct `trackerRepository`/`eventRepository` imports, not via a health barrel). Only Convex-API-level edge is `finance → social` (`api.social.*` direct from four finance hooks). `hogar` is fully isolated. `activity`/`home`/`settings` are pure consumers. Existing `no-cross-domain` lint misses all of this (five domains only, activity exempt, barrel/Cross-Convex imports invisible).

## 3. Critical findings one-liners (`CRITICAL_FINDINGS.md`)

Data loss/corruption: sync pull clobbers unpushed edits; pull cursor skips undecryptable rows; finance deleteTransaction orphans server allocations; fitness deleteRoutine orphans logs/notes; fitness calendar lacks unique constraint; health cross-device setup duplicates trackers; ingestion ensureTracker wipes tracker config; health pre-push uses client UUID as recordId; fitness reorderExercises enqueues raw local id; social listFriends truncates + throws; social removeFriend leaves share_grants; social friend TTL unenforced.
Silent inconsistency: user_preferences remaps only activeBudgetId; WorkoutsCard hides old days past cap; nextInjectionInDays args inverted; getUsersPublicProfiles exposes email unused; steps-goal writes duplicated across fitness/health.
Boundary/resolved (no action): monthly-summaries authority agreed both sides; hogar↔finance money split resolved; future shared chores via grants, no requirement; health↔fitness updatedAt backfill gap, no rows missed.

## 4. Feature counts (domain `## 7. Features`)

- sync: 11 (core 5, secondary 6)
- finance: 54 (core 32, secondary 22)
- fitness: 31 (core 20, secondary 11)
- health: 29 (core 12, secondary 17)
- hogar: 1 (core 1, secondary 0)
- social: 12 (core 10, secondary 2)
- Total: 138

## 5. Three strategic paths (neutral, pick none)

### Path A: unify UI onto one framework + fix critical sync/data bugs first
- Covers: T-A + U-A (or T-A with U-B adapter), N1, plus all CRITICAL_FINDINGS data-loss items (sync pull/clobber/cursor, finance orphans, fitness orphans/unique constraint, health tracker duplication/config wipe/recordId, social truncation/removeFriend/TTL).
- Explicitly leaves for later: S-B store question, C2 kernel extraction, silent-inconsistency items except where touched, token-hygiene-only alternatives.
- Rough total scope: large (framework migration weeks + data-bug fixes across sync/finance/fitness/health/social).

### Path B: in-house lightweight design system, fix bugs in parallel
- Covers: T-B + T-D, U-B (+ U-C hygiene pass), N2, S-A, C1, plus data-loss fixes in parallel sliced per domain.
- Explicitly leaves for later: external framework adoption (T-A/U-A), client store (S-B), shared kernel (C2), deep-linkable nested routes (N4).
- Rough total scope: medium-large (token/kit/lint work + convention enforcement + same bug list, no framework migration).

### Path C: minimal enforcement, prioritize only data-integrity FLAG items
- Covers: N3, T-C, U-D, S-C, C3 (worst-offenders-only across all five concerns) + CRITICAL_FINDINGS data-loss/corruption section only.
- Explicitly leaves for later: everything structural (framework, token system hardening, reactivity primitive unification, lint boundary expansion, kernel, nested routes, silent-inconsistency + boundary items).
- Rough total scope: small-medium (isolated per-file fixes, no new dependencies, no migrations, recurrence expected).
