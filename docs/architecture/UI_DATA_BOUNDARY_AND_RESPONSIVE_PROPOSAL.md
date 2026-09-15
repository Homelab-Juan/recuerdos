# UI data boundary & responsive renditions — decision options

Read-only synthesis, follow-on to `FULL_UI_AUDIT_FINDINGS.md` (branch
`ui-unification/full-visual-audit-2026-09-16`, same branch). **No decision
made here, nothing implemented.** Two parts:

- **Part A (§2–§4)** — an audit of the *existing* mandated boundary
  (`app/routes → domains → hooks → repositories → SQLite`, sync behind an
  interface, `convex/` at the edge). This is an audit of a rule already in
  AGENTS.md, not a proposal to change the architecture: the local-first
  SQLite design stays.
- **Part B (§5–§7)** — for every view catalogued in
  `FULL_UI_AUDIT_FINDINGS.md`, concretely what a **NativeWind-v5
  token-driven desktop rendition (1280×800)** and a **mobile summary
  rendition (390×844)** would look like, tied to
  `docs/architecture/cross-cutting/theming.md`, not ad hoc per view.

Shape per AGENTS.md rule 6: current state, real options with trade-offs,
**no recommendation baked in**. The human picks.

## 1. Scope and method

- **Inputs (treated as input, not decisions):**
  `docs/architecture/FULL_UI_AUDIT_FINDINGS.md` (22 screens + 29 modals
  catalogued, §4 tagged findings, §5 theming cross-check, §6 per-view-type
  options DA/LA/XA/FA/GA/PA/EA), `docs/tasks/full-visual-audit-2026-09-16/ROUTE_INVENTORY.md`
  (modal inventory), `docs/architecture/cross-cutting/theming.md` (token
  system), and current source.
- **Method:** two sequential subagents (one at a time; orchestrator kept
  out of the file-by-file work):
  1. **Boundary audit** — CodeGraph navigation + import-pattern sweeps
     (`convex/` imports outside `convex/`, repository imports inside
     `app/`+`components/`+`shared/ui/`, `useQuery/useMutation/useAction`
     outside the sanctioned surface), every hit verified by reading the
     file; false positives dismissed individually.
  2. **Rendition proposals** — each of the 22 screens + the 29 modals
     (grouped by function) grounded in the actual view code
     (`app/<domain>/`, `domains/<domain>/{screens,views,components}`),
     checked against the `theming.md` token system.
- **Read-only throughout:** no code changes, no dev server, no Playwright
  run, no seeded-data modification, prod never touched.
- **Carried caveats** (from the findings doc): the 102-screenshot walk was
  **cupcake-only** — `modern` was never walked, so "renders identically
  under both themes" claims here are derived from token usage +
  `theming.md`, not visual verification. Seeded-data artifacts (×7/×4
  duplication, all-zero wealth, "TaskF asset", stale April header notes)
  are data-layer findings; the renditions below assume the §4 bounded
  fixes land independently.

## 2. The mandated boundary contract (what was audited)

From AGENTS.md "Architecture" (unchanged by this document):

- Layers: `app/routes` → `domains` → hooks/domain services → `repositories`
  → SQLite.
- SQLite is the **local source of truth**; the UI renders and writes
  locally without waiting for auth, network, or sync.
- Repositories own local persistence and **must not import from
  `convex/`**.
- Screens orchestrate; domain behavior in `domains/`; reusable UI in
  `shared/`; backend behavior in `convex/`. **UI components hold no
  persistence logic.**
- Convex sync runs **behind an interface** (a sync module); the UI must not
  bypass it.

Where the layers actually live (verified):

| Layer | Location |
|---|---|
| Routes/screens | `app/` (`auth`, `finance`, `health`, `hogar`, `oauth`, `settings`, `social`, `workouts`, `index.tsx`, `_layout.tsx`) |
| Domain behavior | `domains/<domain>/{hooks,screens,views,components,types,utils}` (activity, finance, health, hogar, home, routines, settings, social, workouts) |
| Reusable UI | `shared/{ui,hooks,utils}`, `components/{layout,ui}` |
| **Repositories** | `lib/repositories/` — `finance/` (≈40 repos + engines), `fitness/`, `health/`, `writeCounter.ts`, barrel `index.ts` |
| **SQLite layer** | `lib/db/` — `driver.ts` (`getDb`), `schema/` (drizzle), `drivers/` (expo-sqlite / wa-sqlite / webPersistence), `migrations/`, `exportDatabase.ts`, `localDataReadiness.ts` |
| **Sync module (the interface)** | `lib/sync/` — `SyncEngine.ts`, `SyncProvider.ts`, `providers/ConvexSyncProvider.ts` (the only convex transport), `tableMap.ts` (**34 synced tables**), `crypto.ts`/`keyStore.ts`, `restoreState.ts`, `prune.ts`, `useSyncEngine.ts` |
| Convex client setup | `lib/convex/` — `client.ts`, `queries.ts` (re-exports `convex/_generated/api` + `Id`), `mutations.ts` |
| Auth | `lib/auth/` (`AuthRootProvider`, `useAuthState`, `useCurrentUserId`, dev test login) |
| Backend | `convex/` (`auth`, `users`, `sync/`, `finance/`, `social/`, `crons`, `http`, `publicIngestion`) |

Not synced: **anything social** (friendships, friend requests, profiles) —
no social tables exist in the local schema, so the sync module has no route
for them.

## 3. Current state — boundary audit

### Verdict per class

| Class | Verdict | Count |
|---|---|---|
| 1. UI components with persistence logic | **Violations found** | 4 real (+1 gray, 7 dismissed false positives) |
| 2. Hooks bypassing repositories | **Violations found** | 1 real (+4 gray) |
| 3. Repositories importing from `convex/` | **Violations found (minor)** | 1, type-only, zero runtime coupling |
| 4. Local-first / sync-behind-interface | **Gray** (contract intact for synced data) | 0 real, 6 gray sites |

### Class 1 — UI components holding persistence logic (4 real)

| File:Line | Evidence |
|---|---|
| `domains/finance/components/bubble/TransactionsSheet.tsx:163` | Component `useEffect` calls `await splitRepository.listByTransactions(parentIds)` directly (import at :34) to expand split transactions — should go through a domain hook/service. |
| `domains/finance/components/wealth/emergencyWithdrawal.ts:13,23` | Component-layer helper calls `transactionRepository.create(...)` and `wealthRepository.replaceAllocations(...)`; invoked by `EmergencyWithdrawalSheet.tsx:59`. Persistence logic physically located in `components/`. |
| `domains/finance/components/forms/LoanBalanceAdjustmentModal.tsx:73` | Component `save()` calls `await loanBalanceAdjustmentRepository.create({...})` directly (import at :2). |
| `domains/health/components/HealthQuickActionsFab.tsx:26-28` | Component `handleOpen` calls `trackerRepository.list(userId, ...)` twice (import at :2) while the sibling hook `useHealthQuickActions` (imported at :12) already owns the same repository. |

Gray (1): `shared/ui/components/SwipeableTabs.tsx:3,34` — imports
`useWriteCount` from `lib/repositories/writeCounter`. Not persistence logic
(a module-level write-version counter for local reactivity), but a shared
UI component reaching into the repository module.

Dismissed (type-only or pure-math imports, no persistence logic):
`MonthlySummaryView.tsx:6`, `TransactionsManualSection.tsx:2`,
`TransactionsUpcomingSection.tsx:2`, `CycleBoundarySeparator.tsx:6`,
`LoanFormModal.tsx:23,12` (pure `loanMath` + `type { Id }`),
`RecurringFormModal.tsx:6`, `AmortizationFormModal.tsx:11`,
`BudgetScreen.tsx:11`, `app/finance/loans/[id].tsx:4`.

### Class 2 — Hooks bypassing repositories (1 real + 4 gray)

| File:Line | Evidence |
|---|---|
| `domains/finance/hooks/useSplitTransaction.ts:86-90` | Queries the raw drizzle table directly: `getDb()` + `select({ updatedAt: financeTransactions.updatedAt }).from(financeTransactions).where(eq(...convexId...))` (imports at :21-22). Comment at :82 admits it: the repository `getById` was insufficient. Same file uses `splitRepository`/`transactionRepository` correctly elsewhere — the raw read bypasses the repository for one field. |

Gray (4) — hooks touching SQLite directly, but only sync-internal/whole-DB
surfaces for which **no repository exists**:

| File:Line | Why gray |
|---|---|
| `domains/settings/hooks/useUserSettings.ts:14-40` | Reads/writes `syncMeta` (`ingestionSecret`) via raw `getDb()`. Sync-internal table; no repository for `syncMeta`. Literal contract breach (hook → SQLite), but the data is sync-module territory. |
| `domains/settings/hooks/useSyncStatus.ts:2-3,31-70` | Reads `syncQueue`/`syncMeta` via raw `getDb()` for pending/conflict counts, queue age, lastPulledAt. The sync module exposes `getSyncEngine()` (used at :84) but not these metrics. |
| `domains/settings/hooks/useRestore.ts:3` | Imports `hasLocalData` from `@/lib/db/localDataReadiness` directly instead of via `@/lib/sync` (which re-exports it). Rest of the hook correctly goes through sync-module APIs. |
| `domains/settings/hooks/useDatabaseExport.ts:4` | Calls `exportDatabaseToString` (`lib/db/exportDatabase`) — whole-database export; no repository covers it. |

Everything else in `domains/*/hooks` and `shared/hooks` that imports
`lib/repositories` (≈50 files) uses repositories correctly — that is the
sanctioned path (hook → repository).

### Class 3 — Repositories importing from `convex/` (1, type-only)

| File:Line | Evidence |
|---|---|
| `lib/repositories/finance/dashboardRepository.ts:13` | `import type { Id } from '@/lib/convex/queries'`, used at :42/:43/:50. **Type-only** — erased at build, zero runtime coupling — but literally breaches "repositories must not import from `convex/`". `Id<'finance_accounts'>` could be replaced by the local branded `AccountId` already used elsewhere in the same file. |

Every other `convex` hit inside `lib/repositories/` (hundreds) is the local
`convexId` column name or a comment. **No runtime convex imports anywhere
in the repository layer.**

### Class 4 — Local-first / sync-behind-interface (0 real, 6 gray)

Direct convex reads/mutations from hooks:

| File:Line | Classification |
|---|---|
| `domains/social/hooks/useSocialHub.ts:41-47,49-52,59-62` | **Gray.** `useCachedQuery(api.social.friendships.*)` + 4× `useConvexMutation(api.social.friendRequests.*)`. Social data is **not in `TABLE_MAP`** and has no local tables — the sync module has no route for it, so it can't "bypass" sync; it is an un-synced domain. But it is the pattern the contract forbids, and the screens wait on network (`isLoading` from `friends === undefined`) — acceptable only because no local copy exists. |
| `domains/social/hooks/useFriends.ts:32,58` | **Gray.** Same pattern (`listFriends` / `getUsersPublicProfiles`). |
| `domains/settings/hooks/useUserSettings.ts:76-79,107-110` | **Gray.** Direct `convexClient.mutation(api.users.ensureExternalIngestionSecret / regenerateExternalIngestionSecret)` — sync **credentials** (backend behavior for `publicIngestion`) called from a settings hook instead of through the sync module. Sync-adjacent, not app data. |
| `shared/hooks/useViewer.ts:5` | **Gray (minor).** Reads `api.users.viewer` via `useCachedQuery` — legitimate auth identity, but located in `shared/hooks` rather than `lib/auth` or the convex client setup; widely consumed (settings, social). |
| `shared/hooks/useCachedQuery.ts:71` | The wrapper itself is `convex/react` `useQuery` + AsyncStorage cache — legitimate shared utility; the findings are in its consumers above. |
| `shared/utils/resolveErrorMessage.ts:1` | `import { ConvexError } from 'convex/values'` (type-narrowing util). Benign. |

Local-first rendering — **no violation found**:

- `app/_layout.tsx:15-18` starts SQLite at module evaluation,
  "deliberately not awaited by rendering: repositories can render their
  empty/stale state and refresh when ready." All data screens read via
  repositories through hooks; spot-checks (`HomeScreen`, finance screens)
  show no network/auth gating of local data.
- No UI writes go straight to Convex for synced domains —
  finance/fitness/health writes go local-first through repositories. The
  only direct-to-Convex writes are the social friend-request mutations (no
  local copy) and the ingestion-secret mutations (credentials).
- Sync paths that can delete/corropt local data: `SyncEngine` applies remote
  changes (including tombstones via `deletedAt`) with dedicated regression
  tests (`lib/sync/SyncEngine.delete.test.ts`, `deletedAt.test.ts`,
  `postPull.test.ts`, `repositorySharing.test.ts`); no contract-breaking
  corruption paths found in this audit's scope.

### Legitimate convex-touching surface (confirmed, not a violation)

`lib/convex/{client,queries,mutations}`, `lib/sync/**` (the interface),
`lib/auth/**`, `app/_layout.tsx:3,66` (wires client into auth provider +
`useSyncEngine()`). No file outside those surfaces imports `convex/...` at
runtime (sweep verified; all remaining hits are `import type { Id }` or
comments).

### Overall

The **local-first core (finance/fitness/health) is intact** — repositories
never import convex at runtime, the UI renders from SQLite without waiting
on auth/network, and all sync flows through `lib/sync`. The leaks are: (a)
four component-layer files calling repositories directly instead of hooks;
(b) one hook reading a raw table; (c) settings/social hooks touching convex
or sync-internal tables directly; (d) one type-only convex import inside a
repository.

## 4. Options — boundary remediation (trade-offs only)

Per class; the classes are independent, so mixes are fine. No class option
changes the mandated architecture — they only move code to where the
contract says it belongs.

### B1 — The 4 components with persistence logic

**Option B1a — Move the call sites into domain hooks (minimal, mechanical).**
`TransactionsSheet` → a `useSplitTransactionsFor(parentIds)` hook (or extend
an existing transactions hook); `emergencyWithdrawal.ts` →
`useEmergencyWithdrawal` hook in `domains/finance/hooks`;
`LoanBalanceAdjustmentModal.save` → `useLoanBalanceAdjustment` hook;
`HealthQuickActionsFab` → route the two `trackerRepository.list` calls
through the already-imported `useHealthQuickActions`.
- Trade-off: smallest diff, no new public surface, each fix is
  independently shippable with a regression test; but four separate touch
  points in two domains, and the gray `SwipeableTabs` → `writeCounter`
  reach would remain unless a rule is added (B1c).

**Option B1b — Accept as-is, record as documented exceptions.**
- Trade-off: zero change; the local-first guarantee is unaffected (these are
  local writes through repositories, just from the wrong layer); but the
  audit finding stays open, the precedent persists, and the
  "components hold no persistence logic" rule is then unenforced in the
  two most-active domains (finance/health).

**Option B1c — Add an architectural lint gate (in `eslint-rules/`): no
`lib/repositories` imports from `app/`, `components/`, `shared/ui/`; no
runtime `convex/` imports outside `lib/{convex,sync,auth}`.**
- Trade-off: prevents recurrence of all four classes at once, and the
  `SwipeableTabs` gray case becomes a one-line fix; but the gate must be
  tuned against the ≈50 legitimate hook→repository imports (the rule is
  path-scoped, so they stay legal), existing violations need to be fixed
  first or grandfathered, and a new eslint rule is maintenance surface of
  its own.

### B2 — The one raw-table hook read (`useSplitTransaction.ts:86-90`)

**Option B2a — Add the missing repository method** (e.g.
`transactionRepository.getUpdatedAtByConvexId(convexId)`) and use it; the
comment's stated reason ("getById is insufficient") becomes a test on the
repository.
- Trade-off: one small repository addition, removes the only direct
  hook → drizzle read in the codebase; but it adds a method whose sole
  caller is that one hook (a tiny API surface for one field).

**Option B2b — Accept, keep the comment.**
- Trade-off: zero change; a single-field read with a documented reason; but
  it is the only place a hook speaks drizzle directly, and it is exactly
  the pattern B1c's gate would have to special-case.

### B3 — The type-only convex import in `dashboardRepository.ts:13`

**Option B3a — Replace `Id<'finance_accounts'>`/`Id<'users'>` with the
local branded types** (`AccountId` is already used in the same file).
- Trade-off: two-line change, makes the repository layer convex-free even
  in type space; but local branded types and convex `Id` are distinct
  identities — the boundary where local ids meet synced `convexId` values
  still needs the mapping (which the sync layer already owns).

**Option B3b — Accept (type-only, erased at build).**
- Trade-off: zero runtime coupling; but "must not import from `convex/`"
  is worded absolutely, and a type-only breach is still a breach the gate
  (B1c) would catch.

### B4 — The gray sites (settings sync-internal reads, social direct-convex, `useViewer`)

**Option B4a — Expose what's needed through the sync module:** add
`getSyncMetrics()` (pending/conflict counts, queue age, lastPulledAt) and a
`syncMeta` accessor to `lib/sync/`; route the ingestion-secret mutations
through the sync module (they are credentials for it); move `useViewer`
into `lib/auth/` or `lib/convex/` (it is auth identity).
- Trade-off: every gray site becomes "go through the interface", and
  `useSyncStatus` stops reading sync-internal tables it shouldn't see; but
  it adds public API to `lib/sync/` (two new exports), and moving
  `useViewer` touches every consumer's import.

**Option B4b — Record social as an explicitly un-synced domain** (no local
tables by design; direct convex is the only path) **and accept the
settings gray sites** (sync-internal tables, no repository by design).
- Trade-off: zero code change, and the findings become documented
  decisions rather than open violations; but the "hook → convex directly"
  pattern in `useSocialHub`/`useFriends` stays as a precedent for future
  un-synced domains, and the `syncMeta` direct reads remain a bypass of
  the interface.

**Option B4c — Fix the two trivial import-hygiene sites only**
(`useRestore.ts:3` → import `hasLocalData` from `@/lib/sync` where it is
already re-exported; `useDatabaseExport` stays — whole-DB export has no
repository).
- Trade-off: one-line fix to the one true inconsistency; but the remaining
  gray sites stay gray under this option.

Any picked option ships in small, independently-shippable batches with
their own regression gates (rule 6). The B1c gate is the only option that
touches the lint config; everything else is source-only.

## 5. Current state — responsive renditions

### Baseline (what the walk found; `FULL_UI_AUDIT_FINDINGS.md` §6)

All 22 screens render **the identical content stacked vertically** at both
widthes — no sections hidden, **nothing clipped** in the 102 screenshots;
all 29 modals render as near-full-screen centered cards (Sheet
`min(560, vw−2·pad)`, max-height `vh−24`) or full-width bottom sheets on
mobile. "Mobile shows only the useful summary" is therefore a **new**
behavior — today mobile is a compressed copy of desktop, not a summary.
The 7-chip finance bar becomes a horizontal scroll row; dense tables fit
(5-column summary table, 9-row hour table; the 31-cell month row is the
tightest fit, still legible).

### Two component stacks (decides what "token-driven" means per view)

1. **Legacy RN stack** — `useTheme()` + inline `colors.*` + **~25
   `isModern` branches** in shared primitives (`Card, Button, Chip, Badge,
   Input, IconButton, SwipeableTabs, ThemedCard, BottomNav, ThemedFrame,
   PickerField, DatePickerField, TimePickerField, AppShell, Header,
   GlobalTabBar, Sidebar, FinanceSectionChips, SplitTransactionSheet,
   DayCard` — `theming.md` §3.8). Theme-correct by construction, but the
   fan-out is a *maintenance* risk (a third theme means editing all ~25).
2. **Reusables-style `views/`** (web-first, `domains/*/views/`):
   `monthly-summary`, `spending-by-hour-store`, `plan-vs-actual`,
   `health-trends`, `steps-goal-history`, `workout-timeseries` — plain
   `className` NativeWind (`bg-card`, `border-border`, `text-text`,
   `text-subtext`, `bg-surface-container-low`, `bg-accent`, `bg-primary`,
   `bg-success`, `text-success`, `text-danger`, `text-primary`) → follow
   **both themes automatically** for every key in the CSS-var bridge; no
   key outside the bridge is reachable from className. **These six views
   are already two-theme-ready as-is.**

### Token vocabulary (all §6/§7 mentions resolve to these)

- **`ThemeColors`** (`shared/ui/theme/themes.ts`): `primary, primarySoft,
  primaryContainer?, onPrimaryContainer?, accent, accentSoft, background,
  card, cardAlt?, inputBg, border, navbar, text, subtext, success,
  successSoft, danger, dangerSoft, actionEdit, actionDelete,
  surfaceContainerLowest?/Low?/base?/High?/Highest?, surfaceBright?,
  onPrimary?, onSecondary?, onSecondaryContainer?, onSurface?, outline?,
  outlineVariant?, surface?, shadow?`.
  - **cupcake**: `primary=V.goldDark`, `accent=V.gold`, `background=V.cream`
    (→ `transparent` + wallpaper via `useWallpaper`), `card=V.creamLight`,
    `cardAlt=V.creamDark`, `inputBg='#EDE8DC'` (raw hex, theming §3.7),
    `border=V.gold`, `text=V.text`, `subtext=V.textMuted`, `success
    '#526E52' / danger '#7F473B'` (hand-picked, §3.7), **no `onPrimary`**
    (undefined in cupcake → `?? '#fff'` fallbacks, §3.4), **no `warning`**
    (§3.9).
  - **`modern`** (UI label "Serene Pulse" — label drift, findings
    §4.16/§5.3): all `M.*` tokens, `onPrimary` populated, fonts
    Manrope/Inter.
- **Theme-independent `tokens`** (`tokens.ts`): `spacing {4,8,12,16,24,32,40,48}`,
  `radius {sm 10, md 14, lg 18, xl 24}`, `fontSizes {titleXL 32 … micro
  11}`, `lineHeights`, `textWeights`, `shadows {sm,md,lg}`.
- **CSS-var bridge** (`ThemeProvider.tsx:85-116`, ~34 vars):
  `--color-primary(-soft/-container)`, `--color-on-primary-container`,
  `--color-accent(-soft)`, `--color-background`, `--color-card(-alt)`,
  `--color-input-bg`, `--color-navbar`, `--color-border`, `--color-text`,
  `--color-subtext`, `--color-success(-soft)`, `--color-danger(-soft)`,
  `--color-action-edit`, `--color-action-delete`, `--color-surface-container*`
  (5), `--color-surface`, `--color-shadow`, `--color-surface-bright`,
  `--color-on-primary`, `--color-on-secondary(-container)`,
  `--color-on-surface`, `--color-outline(-variant)`, `--radius-{sm,md,lg,xl}`.
- **Doc-drift correction (verify before deciding):** `theming.md` §3.9
  lists `accent / inputBg / navbar / cardAlt` as *omitted* from the bridge
  — the current `ThemeProvider.tsx:92-99` **does** map them; that part of
  the gap list is stale. The genuine bridge gaps that remain: **`warning`**
  (no `ThemeColors` key at all — `SyncStatusIndicator.tsx:38` TODO;
  className code cannot reach it) and **cupcake `onPrimary`** (the var
  falls back to `colors.card` — a light cream — so `text-on-primary` on a
  filled `bg-primary` is wrong in cupcake; every consumer instead writes
  `colors.onPrimary ?? '#fff'`, §3.4).
- **Data-color carve-out** (theming §4 / findings §5.2): `ColorPickerField`
  16-swatch grid (`#EF4444`…`#10B981` + Auto) and `pillarColors`
  (`income '#22C55E'`, `expense '#EF4444'`, `savings '#3B82F6'`,
  `investment '#F59E0B'`) are **user content**, intentionally stable
  across themes — cited below as `data-color`, never as a gap.
- **Shell (both widths, token-driven):** `Header` (`bg-navbar`), 5-tab
  `GlobalTabBar` (bottom), domain chip bars (finance 7
  `FinanceSectionChips` [isModern :19], workouts 3, health 3), FAB
  (`bg-primary`, `Plus color="#fff"` literal — §3.4). At 1280×800: content
  ≈1280 wide, ~660px tall after header+tab bar; at 390×844: single column,
  tab bar overlays.

## 6. Per-view rendition proposals

Per view: **Today** (grounded), **Desktop 1280×800** (concrete layout +
full detail), **Mobile 390×844 summary** (exact content, order,
collapsed/hidden, drill-in), **Theming fit** (token-driven under cupcake
AND `modern`?), **§6 mapping** (findings §6 option IDs — reference only, no
recommendation).

### 6.1 `/` — Home (`HomeScreen`)

- **Today:** four stacked sections, one centered column: **NET WORTH**
  (value + 4 StatCards: Checking, Available net, Savings, Investments —
  each `?` → help `Sheet`), **MES** (4 StatCards: Ingresos, Gastos
  [`danger`], Crédito [`primary`], Fijos), **ACTIVITY** (workouts + health
  cards), **QUICK ACTIONS** (add transaction / open finance). Audit: top
  RESUMEN row reads four zeros while populated MES is below (finding 1).
- **Desktop:** single centered column max-w ≈960: NET WORTH — 4 StatCards
  in one row (22% each; `card` surface, `border` outline, `subtext`
  labels, `text` values, negative → `danger`); MES — 4 StatCards in one
  row (same tokens); ACTIVITY + QUICK ACTIONS as 2 columns (50/50, gap
  `spacing.16`), each 2 tiles stacked.
- **Mobile (summary), in order:** ① MES — only the two populated StatCards
  (Ingresos, Gastos) full-width + "Abrir finanzas" button; ② NET WORTH as a
  single line (value + "4 cuentas" caption), tap → `/finance`; ③ ACTIVITY —
  2 tiles side-by-side (1 metric each); ④ QUICK ACTIONS — 1 tile.
  Collapsed/hidden: Savings/Investments/Available cells (→ inside `/finance`
  hero), second activity metric rows. Drill-in: any tile → its route; `?`
  → help `Sheet` unchanged.
- **Theming fit:** yes — only `subtext/success/danger/primary` +
  `StatCard`/`DataCard` primitives; zero hex in home sources (theming §2).
- **§6 mapping:** desktop = DA1 (parity), mobile = DA2 (summary + drill-in).

### 6.2 `/finance` — Resumen / Movimientos

- **Today:** `SwipeableTabs` (isModern) + FAB. **Resumen** = hero
  **SALDO TOTAL** metric grid (6 cells: Total net, Disponible,
  Ahorros+Inversiones, Préstamos, Recurrentes budget-vs-actual) + two burn
  bars + "Ver cuentas". **Movimientos**: scope/kind chips, `FiltersSheet`,
  collapsible upcoming/manual sections, day-grouped `FinanceTransactionRow`
  (time, title, category+store, account, signed amount `success`/`danger`,
  **unlabeled third column** = running balance — finding 24, pending tag
  `bg-card-alt`, split badge, pencil).
- **Desktop:** 2-column main (≈62/38, gap 16, `card` panels): left — month
  nav + Movimientos list with **full 3-column rows** (the third column gets
  a real "Saldo" label — the finding-24 fix); right rail — hero 6-cell
  2×3 grid + both burn bars + "Ver cuentas". Filter row above list.
- **Mobile (summary):** Resumen: ① SALDO TOTAL value + Disponible; ② mes
  burn bar (one line "Gastos 34% de ingresos"); ③ last 3 Movimientos rows
  (name + amount only — running balance & badges hidden); ④ "Ver todo" →
  full Resumen. Movimientos tab: filter chips + 10 latest rows (3rd column
  & badges hidden), "Ver todo" → full list. Collapsed/hidden:
  loans/recurring cells, 4th+ rows, upcoming/manual collapsibles.
- **Theming fit:** mostly yes. Flags: FAB + `FilterActiveBadge`
  `onPrimary ?? '#fff'` (§3.4); `SwipeableTabs` modern stylesheet
  `#8b6b45` (§3.9).
- **§6 mapping:** dashboard DA1/DA2; list LA1 (parity) / LA2 (hide
  balance+badges on mobile).

### 6.3 `/finance/budget` — Burbujas / Plantillas

- **Today:** 4-mode `ViewToggleGroup` — bubble / list / table / funding —
  plus Plantillas tab. **BubbleCanvas** (canvas: "Ingresos" bubble
  `#7c9070`, category bubbles sized by planned/realized, wealth pillars
  `#9b6fc4`/`#d9a441`, text `#3a3631`/`#FFFFFF` — §3.5; tap →
  `TransactionsSheet`); **PillarListView** (4 pillar cards, `pillarColors`
  data-color); **YearGrid** (12 month cols + `SummaryBlock` 5 rows; zebra
  `'#EBE8E0'` §3.3; `EditableBudgetCell` → `BudgetRuleFormModal`);
  **MonthlyFundingView** (3-col summary + warning + transfers). Plantillas:
  budget rows + `CategoriesStoresBar` (findings 7, 11).
- **Desktop:** 2 columns (64/36): left — active view at full size (bubble
  canvas ≈700px; table mode = `YearGrid` full width, sticky label column
  `surface-container-low`, zebra rows — *tokenize zebra to `cardAlt`/
  `surfaceContainer` for this rendition*); right rail — `SummaryBlock` +
  current-month funding summary (3 numbers + warning line) +
  `BudgetSwitcher`. Plantillas: full-width `DataCard` rows.
- **Mobile (summary):** ① current-month burn: 3 numbers (Planificado /
  Realizado / Restante) + 1 bar; ② 4 pillar mini-cards (data-color dots,
  name, month total — tap → that pillar's list); ③ top 3 rows of active
  list; ④ chips to switch view mode + "Plantillas" tab. Collapsed/hidden:
  year strip (desktop-only, GA2), funding view (tap → full sheet),
  deviation toggle.
- **Theming fit:** **NOT token-driven as-is for the bubble view** —
  `BubbleCanvas`/`bubbleData`/`layout.ts` chrome palette (`#7c9070`,
  `#9b6fc4`, `#d9a441`, `#bdb6a4`, `#a89c89`, `#3a3631`/`#FFFFFF`) never
  responds to theme switch (§3.5); only `pillarColors` is the documented
  carve-out (data). Also: `YearGrid` zebra `#EBE8E0` (§3.3),
  `SummaryBlock` divider `rgba(0,0,0,0.06)` (§3.10),
  `useBudgetPillarViewData` `'#9b8bc4'`/`'#d9a441'` pseudo-nodes (§3.6),
  `#fff` icons (§3.4), `TransactionsSheet` pressed `'#f5f5f5'` (§3.10).
- **§6 mapping:** grid family GA1/GA2; numbers DA2; rule/goal forms
  FA1/FA2; `TransactionsSheet` XA1/XA2.

### 6.4 `/finance/wealth` — Resumen / Configuración

- **Today:** `AnnualProvisioningCard` (hero quota + obligation rows); 3-
  column totals (Total savings | Allocated | Free); **AHORROS** goal cards
  (progress bar, target, deadline, pace) + reserve cards; **INVERSIONES**
  asset `DataCard`s + groups + "+ Añadir activo"; Configuración tab
  (group mgmt, goal priority, allocation). Audit: broken-empty (all-zero,
  "TaskF asset", self-contradictory top-up — finding 10).
- **Desktop:** 2 columns (55/45): left — `AnnualProvisioningCard` +
  3-number totals row + AHORROS list (progress bars `primary` on `cardAlt`
  track); right — INVERSIONES (asset cards, type chips `accentSoft` bg /
  `text`) + groups + "Añadir" buttons; Configuración full-width rows via
  tab.
- **Mobile (summary):** ① totals — 3 numbers (or only non-zero, DA3-style
  collapse); ② top 2 savings cards (progress + 1 line each); ③ INVERSIONES
  as a single line "N activos · X €" (tap → tab); ④ FAB.
  Collapsed/hidden: `AnnualProvisioningCard` (tap chip → sheet), full goal
  list, groups, settings tab content.
- **Theming fit:** chrome is token-based but **shadow/border literals break
  the promise** (§3.10: 6 one-off literals incl. `#000`, `#cbbfa9`).
- **§6 mapping:** dashboard DA1/DA2; goal/reserve sheets XA1/XA2.

### 6.5 `/finance/recurrentes`

- **Today:** `CategoriesStoresBar`, `AnnualProvisioningCard`,
  `RecurringYearGridView` (PREVISIÓN ANUAL), 3-column monthly totals,
  filter/sort chips, `SortableList`: `RecurringCardRow` (name, kind badge,
  signed amount `success`/`danger`, freq, account, pencil) and
  `LoanProgressCard` (progress `primary`, remaining, current installment).
  Audit: each rule rendered ×7 (14 rows for 2 entities), PREVISIÓN all 0
  (finding 3); shadows `:268,449,815` (§3.10).
- **Desktop:** full-width stack widened: `CategoriesStoresBar`;
  `AnnualProvisioningCard`; PREVISIÓN grid (13 cols,
  `surface-container-low` header); 3-number totals row; filter/sort row;
  **2-column card list** (52/48): recurring rows left, loan cards right
  (each `card` surface; progress `primary` on `cardAlt`).
- **Mobile (summary):** ① 3-number totals (1 row); ② **deduped entity
  list** (LA3): one row per real rule — name, monthly-normalized amount,
  ×N count badge (e.g. "Nómina · +3.100,00/mes · 7") — tap → full
  month-expanded list; ③ top 2 loan cards. Collapsed/hidden:
  `CategoriesStoresBar`, `AnnualProvisioningCard` (chip → sheet),
  PREVISIÓN ANUAL (desktop-only; "Ver año" link), sort buttons.
- **Theming fit:** tokens + `text-success/danger` OK; shadow fallback
  literals (§3.10) theme-neutral but bypass `tokens.shadows` — flag.
- **§6 mapping:** list LA1/LA2/LA3 (LA3 requires the dedup fix — findings
  §7 follow-up); numbers DA2; forms FA1/FA3.

### 6.6 `/finance/configuration` ≡ `/finance/accounts` — `AccountsScreen`

- **Today:** 5 account `DataCard` rows (name, type, balance; credit cards:
  limit, payment/reset day, cycle total; share → `ShareAccountModal`;
  pencil → `AccountFormModal` — placeholder "Banco principal", finding 25;
  billing-cycle repair; sort; drag reorder; totals liquid/credit). Audit:
  same screen at two URLs, no chip state (finding 6).
- **Desktop:** 2-column account grid (cards 50% wide, `card` surface,
  balance `text`/`danger`, credit-limit caption `subtext`, cycle badge
  `cardAlt`) + top totals row (Líquido | Crédito | Neto) + sort; 5 cards →
  3+2.
- **Mobile (summary):** ① totals row (Líquido | Crédito); ② first 2 account
  cards (full content); ③ "Ver las N cuentas" → current full list.
  Collapsed/hidden: cards 3–5, sort buttons.
- **Theming fit:** yes (`colors.*` + `DataCard`) except the two shadow
  literals (§3.10).
- **§6 mapping:** list LA1 (parity — 5 rows fit) / LA2 (totals+2). Needs the
  findings §4.6 URL/label decision first; rendition is identical either way.

### 6.7 `/finance/categories`

- **Today:** `CategoryList`: root `DataCard` rows (color dot — **data-color
  from stored category**, name, child count, shared); tap →
  `CategoryFormModal` (name, `ColorPickerField` 16 fixed swatches + Auto —
  documented carve-out; parent `PickerSheet`; subcategory rows);
  `ShareCategoryModal`.
- **Desktop:** 2-column row grid (rows 50% wide: dot 12px `data-color`,
  name `text`, child-count badge `cardAlt`, share icon `subtext`) + add
  button; empty → `EmptyState`.
- **Mobile (summary):** ① header + count ("N categorías"); ② first 4 rows
  (full); ③ "Ver todo"; "+ Añadir" always visible. Collapsed/hidden: rows
  5+.
- **Theming fit:** yes — chrome tokens only; swatches = documented
  data-color carve-out (findings §5.2).
- **§6 mapping:** list LA1/LA2 (same shape as stores).

### 6.8 `/finance/stores`

- **Today:** `StoreList`: `DataCard` rows (name, `primary` leading dot,
  share icon) + "+ Añadir" → `StoreFormModal`. Audit: 11 rows incl. ×4
  duplicates (finding 4).
- **Desktop:** 2-column row grid (same tokens as categories, no color dot).
- **Mobile (summary):** ① header + count; ② first 3 rows; ③ "Ver todo";
  "+ Añadir" visible. Collapsed/hidden: rows 4+ (and the duplicates, if the
  dedup fix lands).
- **Theming fit:** yes (`DataCard` + `colors.primary`).
- **§6 mapping:** list LA1/LA2/LA3 (dedup first, per finding 4).

### 6.9 `/finance/summary` — `MonthlySummaryView` (Reusables)

- **Today:** h1 + `SummaryTable` (5 cols: month / ingresos / gastos /
  crédito / neto; `bg-surface-container-low` header — **4 saved rows, not
  empty**) + `MonthCard` per month (5 `EntrySection`s: category totals,
  recurrings, loans, savings contributions, account movements). All
  `bg-card`/`text-text`/`text-subtext` classNames.
- **Desktop:** table full width; MonthCards in a **3-column grid** (min-w
  300 → 3 across at 1280, gap 16); entry sections unchanged (labels
  `subtext`, amounts `text`, empty → "—" `muted`).
- **Mobile (summary):** ① current-month card (5 sections; recurring+savings
  collapsed to one line each with counts); ② 1 line per older saved month
  ("mes · neto"); ③ "Ver tabla" → full view. Collapsed/hidden: full 5-col
  table (fits at 390 today, but 2nd+ month cards scroll under), per-section
  entries beyond first 3.
- **Theming fit:** **fully token-driven** (bridge keys only) — identical
  under both themes as-is.
- **§6 mapping:** GA1 (parity) / GA2 (mobile current month + totals; table
  desktop-only).

### 6.10 `/finance/spending-by-hour-store` (Reusables)

- **Today:** two coverage lines ("21 de 33 … hora" / "14 de 33 … tienda" —
  counts don't reconcile, finding 5); **HourTable** (hora / count / amount,
  17 rows) and **StoreTable** (tienda / count / amount, duplicates —
  finding 4), each in a `Card`.
- **Desktop:** 2 columns (50/50): HourTable left, StoreTable right (equal
  height, internal scroll if > ~12 rows); tables keep
  `border-border`/`surface-container-low`.
- **Mobile (summary):** ① 2 coverage lines (keep — they're the caveat);
  ② HourTable full (17 rows fit at 390); ③ StoreTable collapsed → header +
  top 3 rows + "Ver todas las N". Collapsed/hidden: store rows 4+.
- **Theming fit:** **fully token-driven** (bridge keys only).
- **§6 mapping:** GA1 / GA3 (demote the store table only).

### 6.11 `/finance/loans/[id]` — `LoanDetailScreen`

- **Today:** unknown id → "Cargando…" forever, no not-found, no back
  (finding 9, data-dead). With a loan: 4-stat grid (principal, remaining,
  paid, installments), progress bar, `LoanReviewBanner`, tranche list,
  `LoanInterestByYearChart`, rate-periods + amortization-event lists,
  warnings; modals (edit / amortization / rate review / balance
  adjustment).
- **Desktop (with data):** 2 columns (55/45): left — 2×2 stat grid (`card`
  surfaces, remaining `primary`) + progress bar (`primary` on `cardAlt`) +
  tranches + rate periods; right — interest-by-year chart (bars `primary`,
  axis `border`) + amortization events + warnings (`dangerSoft` bg, `danger`
  text) + notifications. **Not-found (EA2):** `Card` "Préstamo no
  encontrado" + "Volver a Recurrentes" button (`bg-primary`/`onPrimary`).
- **Mobile (summary):** ① 3 numbers in one row (Cant. prestada / Restante /
  Cuota actual); ② progress bar + "N cuotas restantes"; ③ one action
  ("Editar"); ④ not-found card when id unknown. Collapsed/hidden: tranches,
  chart, rate periods, amortization list, warnings → "Ver detalle
  completo".
- **Theming fit:** tokens OK (`danger/success` for progress); the dead state
  is a data-flow issue, not theming.
- **§6 mapping:** detail XA1/XA2; dead state EA1/EA2.

### 6.12 `/workouts` — Workouts / Rutinas

- **Today:** **Workouts**: `DayStripDatePicker` (dots, ‹/› scroll window
  only — **web limitation: can't reach August**, finding 18); monthly goal
  card; steps gauge (selected-day steps `TitleM` + "▽ N días" badge);
  per-day routine/workout cards / notes / dashed empty state that **never
  renders** (finding 19); goal math contradicts itself (finding 20).
  **Rutinas**: `RoutineRail` (chips + "Nueva rutina" footer →
  `CreateRoutineModal`, finding 23), `SortableList` of `ExerciseRow`
  (name, sets×reps, sides, notes; pencil/trash), inline
  `ExerciseForm`. `DayCard` carries an `isModern` branch (:47, §3.8).
- **Desktop:** day strip full width; 2 columns (60/40): left — steps gauge
  (big number + 2 sub-cards) + selected-day routine/workout cards
  (`ThemedCard`, HR `text`, duration `subtext`) + notes; right — monthly
  goal card + "Día sin rutina" empty state (once finding 19 is fixed) +
  `DayPlannerModal` trigger. Rutinas: rail (chips vertical) left,
  `ExerciseRow` list right (sets×reps `tabular-nums`).
- **Mobile (summary):** ① day strip (keep — core interaction; **needs a web
  month picker to reach August**, finding 18); ② today's steps + goal (1
  line each); ③ selected day's first workout card (or the empty-state
  line); ④ Rutinas tab: rail chips + first 3 exercises. Collapsed/hidden:
  required/remaining sub-cards, exercise rows 4+, notes editor.
- **Theming fit:** `useTheme` + primitives; `DayCard` isModern branch is
  inside a shared primitive (consistent across themes by construction). No
  domain literals.
- **§6 mapping:** dashboard DA1/DA2 (DA2 applies only to the gauge/goal
  cards — the day strip stays).

### 6.13 `/workouts/timeseries` — `WorkoutTimeSeriesView` (Reusables)

- **Today:** `WorkoutCard` per imported workout (name, date · minutes;
  avg/max HR, energy; two `SeriesChart`s — HR line `colors` token via
  `useTheme`, energy). 4 seeded workouts (Aug 2026).
- **Desktop:** 2-column `WorkoutCard` grid (min-w ~420), each: header (name
  `text`, date·minutes `muted`), stats row, HR chart (line `primary`, area
  `primarySoft`), energy chart (line `accent`).
- **Mobile (summary):** ① most recent workout card full (both charts —
  they're the content); ② one line each for the rest ("date · name · min");
  ③ "Ver todos" → current stacked list. Collapsed/hidden: older cards'
  charts.
- **Theming fit:** yes — `Card`/`Text` + `useTheme` colors for series
  (tokens, not literals).
- **§6 mapping:** LA1 (parity — 4 cards fit) / LA2 (1 card + lines).

### 6.14 `/workouts/plan-vs-actual` — `PlanVsActualView` (Reusables)

- **Today:** `PlanVsActualHeatmap` (`role="grid"`: 31 cells/row, one row
  per populated month — **only August 2026 renders**, finding 21; **cell
  states are bridge tokens**: planned `bg-accent`, actual `bg-primary`,
  both `bg-success`, empty `bg-surface-container-low` → theme-follows);
  4-item legend; stats line; `ActualActivityTable` (date / volume — the
  only place per-day volume is visible).
- **Desktop:** heatmap card full width (12 month rows when populated — show
  empty months as `surface-container-low` rows, fixing the "year map
  renders 1 month" reading, finding 21); legend above; stats line below;
  `ActualActivityTable` full width (2 cols).
- **Mobile (summary):** ① current-month row (31 cells — today's fit) +
  legend; ② stats line (3 numbers); ③ `ActualActivityTable` top 5 rows +
  "Ver todo" (GA3 toggle). Collapsed/hidden: other months (desktop-only,
  GA2). Drill-in: cell tap → day detail (none exists yet — noted as gap,
  not a decision).
- **Theming fit:** **yes — the cleanest two-theme view in the app** (all
  `STATE_CLASSES` are bridge keys).
- **§6 mapping:** GA1 / GA2 (+ GA3 for the volume table).

### 6.15 `/health` — dashboard / history / config

- **Today:** dashboard: weight card (`WeightTrendBars` — **hardcoded teal
  `#5BB8AD`/`#4CB3A7`/`#B9E3DD` — §3.1**), steps card, calories card,
  measurements, **Medicación table** (raw untranslated zone values —
  finding 12), `InjectionCycleCard` (raw key leak — finding 12),
  first-paint "no está configurado" transient (finding 14); FAB →
  `HealthActionPickerModal` (6-tile grid, `rgba(0,0,0,0.5)` overlay —
  §3.10) → `EntryEditModal` ×6 (Guardar enabled on empty — finding 26).
- **Desktop:** 2 columns (55/45): left — weight card (trend chart
  *tokenized*: line `success`, area `successSoft`, track `cardAlt` —
  replacing the §3.1 literals) + steps + calories; right — measurements,
  Medicación (localized zones — finding 12), injection cycle (cycle strip
  `primary` dots on `cardAlt`, day cells `cardAlt`/`primary`).
- **Mobile (summary):** ① weight (value + delta + 1-line trend); ② steps
  gauge (today / goal, 1 line); ③ next injection ("en N días" + med name);
  ④ FAB. Collapsed/hidden: calories, measurements, full cycle strip,
  side-effects history → "Ver todo". History/config tabs unchanged.
- **Theming fit:** **NOT token-driven as-is for the chart** — the teal
  literals stay identical under both themes while the surrounding
  `colors.card`/`border` changes (§3.1); the `rgba` overlay (§3.10).
  Everything else: tokens.
- **§6 mapping:** dashboard DA1/DA2; injection cycle XA1/XA2; entry forms
  FA1/FA2.

### 6.16 `/health/trends` — `HealthTrendsView` (Reusables)

- **Today:** **stale header note** ("32 de 34 … abril de 2026" contradicts
  the Jun–Aug series — finding 13); 3 `NumericSection`s (steps
  `colors.primary`, weight `colors.success`, calories `colors.accent`) —
  each `TrendChart` + summary line; **Mediciones** `MeasurementCard`s;
  **InjectionsTable** (raw values — finding 12).
- **Desktop:** 3 chart cards in a row (min-w 320 → 3 across); measurements
  in a 3-column grid below; injections table full width. (Charts already
  token-colored — `primary`/`success`/`accent`.)
- **Mobile (summary):** ① steps chart (full) + its summary line; ② weight
  chart (full) + line; ③ 1 line "Calorías: n puntos · min–max" + "Ver
  todo"; ④ injections: 3 latest rows. Collapsed/hidden: calories chart,
  measurements grid, injections 4+.
- **Theming fit:** **yes — fully token-driven** (bridge keys + `useTheme`
  series colors).
- **§6 mapping:** GA1 / GA2 (mobile 2 charts + totals; full set desktop).

### 6.17 `/health/goal-history` — `StepsGoalHistoryView` (Reusables)

- **Today:** `GoalHistoryChart` (SVG: steps line `stroke=colors.primary`,
  goal step-function `stroke=colors.accent` dashed, baseline `colors.border`;
  min–max + date-range labels); `GoalChangesTable` (3 rows sharing one seed
  date — finding 15).
- **Desktop:** 2 columns (60/40): chart left (taller, h 260), goal-changes
  table right (3 cols, `surface-container-low` header) + default-goal
  caption.
- **Mobile (summary):** ① chart (h 150, as today); ② full goal-changes
  table (3 rows — it's short); nothing hidden (the view is already
  compact — keep parity).
- **Theming fit:** **yes — fully token-driven** (`primary`/`accent`/`border`).
- **§6 mapping:** GA1 (parity at both widths).

### 6.18 `/hogar`

- **Today:** `EmptyState` only — "Próximamente — Mascotas, Quehaceres,
  Despensa" centered (finding 29, intentional placeholder). Zero
  `useTheme` imports — inherits `Screen` (`colors.background`) +
  `EmptyState` (tokens).
- **Desktop:** identical centered `EmptyState` on `background` (wallpaper
  in cupcake), inside the standard shell.
- **Mobile (summary):** identical (PA1) — or the tab hidden on mobile until
  content exists (PA2 — new nav behavior, flagged as a decision).
- **Theming fit:** yes by inheritance; nothing to break.
- **§6 mapping:** PA1 / PA2.

### 6.19 `/social`

- **Today:** **hard error on dev** — `RouteErrorBoundary` fallback is the
  entire page (`role="alert"`, dev-only `! [CONVEX …]` badge — finding 28,
  stale build). Healthy render: `AddFriendCard` (my id + copy, target
  input, send; success/error lines `success`/`danger`), `FriendsListCard`
  (avatar, name, remove), `PendingRequestsCard` (accept/reject
  `success`/`danger`, cancel).
- **Desktop (healthy):** 2 columns (50/50): left — friends list (rows:
  avatar on `cardAlt`, name `text`, shared-account caption `subtext`, remove
  `actionDelete`); right — add-friend card + pending cards (status badge
  `cardAlt`, accept `success` / reject `danger`). **Error state
  (EA1/EA3):** centered alert card `bg-card` with `border`, `danger`
  message, retry `bg-primary`/`onPrimary`; dev badge `cardAlt` bg /
  `subtext` text (desktop only, EA3).
- **Mobile (summary, healthy):** ① add-friend card (compact: my id +
  send); ② 3 latest friends; ③ pending count line ("N pendientes" →
  expand). **Error state: retry-only card** (title + retry; no dev badge,
  EA3). Collapsed/hidden: outgoing requests list (→ expand).
- **Theming fit:** tokens OK; the *state* itself (error page on a 1/5 tab)
  is the issue, not theming.
- **§6 mapping:** EA1/EA2/EA3.

### 6.20 `/settings/user`

- **Today:** `SwipeableTabs` General | Modelos de IA. General:
  `SyncStatusIndicator` (**`warning` token missing —
  `SyncStatusIndicator.tsx:38` TODO, §3.9**), `ProfileCard`, theme
  `ThemeSelector` (Cupcake / **"Serene Pulse" — label drift vs `modern`**,
  finding 16), `IngestionSecretCard` (**full plaintext `rcd_…` + Copiar +
  regenerate**, finding 16), export-DB card, `SyncLogsCard`, sign-out
  `Button danger` → `ConfirmDialog` → `/auth/signin` (bypasses orphaned
  `/auth/signout`). Models tab: model rows.
- **Desktop:** 2 columns (50/50): left — sync status, profile, theme
  selector (two option cards, selected ring `border` + `bg-primary`
  check), secret card (secret in a `code` block `cardAlt` bg / `text`,
  copy + regenerate); right — export, sync logs (scrollable, max-h ~360,
  rows zebra *via tokens* when tokenized), sign-out card.
- **Mobile (summary):** single column, today's order (already compact):
  sync status → profile (1 line) → theme (2 chips) → secret (collapsed to
  "••••" + reveal — *optional bounded fix of finding 16*) → export → logs
  (3 latest rows + "Ver todo") → sign-out.
- **Theming fit:** chrome tokens OK; **`warning` is a true token gap** (no
  key, no CSS var — §3.9); "Serene Pulse" label drift (finding 16).
- **§6 mapping:** no §6 type covers settings — parity (DA1) + EA for the
  sign-out confirm; the secret-visibility and `warning` items are §4
  bounded findings, not rendition options.

### 6.21 `/auth/signin`

- **Today:** centered `Card` (max-w 400): `TitleL`, 3 stacked `Button`s —
  GitHub (`primary`), Google (`secondary`), **dev test-login
  (`__DEV__`-only, visually identical to OAuth, no dev marker — finding
  17**); `PublicOnlyRoute` bounces authenticated users to `/`.
- **Desktop:** centered card (400px) — same at both widths (auth screen;
  no summary needed). **EA2 variant:** dev button gets a visible `Badge`
  ("dev") `cardAlt` bg / `subtext` text + `outline` border, distinct from
  the two OAuth buttons.
- **Mobile:** identical (card fills width minus 40 padding).
- **Theming fit:** yes (primitives only); the indistinguishable dev button
  is a UX/branding decision (EA2), not a token problem.
- **§6 mapping:** EA1 / EA2.

### 6.22 Log-only routes (context, no rendition)

`/auth/signout` — action route (signs out on render, redirects); **orphan,
zero inbound links** (findings §3). `/oauth/callback` — programmatic
target, renders `null` by design. Neither has a screen; excluded from
renditions (kept so the 24-route file count reconciles with the 22
screens).

## 7. Modal groups (≈29 modals, grouped by function)

All via `Sheet`/`SharedEditorModal`: centered card
`min(560, vw−2·pad)`, max-h `vh−24` (at 390×844 ≈ full-screen card);
`sheetPosition="bottom"` = full-width bottom sheet; confirmations are
`ConfirmDialog` (excluded). **Desktop 1280×800, every group:** centered
560px card, `bg-card` surface, `border-border` 1px (2px ornament in cupcake
— isModern), `radius-lg`, `shadow.md`; long sheets keep internal scroll
with a pinned header (`navbar` bg) + footer action row. **Mobile 390×844:**
near-full-screen card as today (nothing clipped anywhere — findings §6
baseline).

| # | Group | Desktop rendition | Mobile rendition | Theming fit / flags | §6 mapping |
|---|---|---|---|---|---|
| 7.1 | **Transaction editor & split** (`FinanceTransactionEditorModal`, `SplitTransactionSheet`, `SplitTransactionConflictModal`) | 560px; two-column field layout (name/amount left, date/account right); category tree full height (max 420) with sticky header | single column; **FA2 grouping**: *Básico* (kind, amount, name, date) / *Cuentas* / *Clasificación* / *Avanzado* (split, allocations) — first section open | `inputBg` (bridge); `PickerField`/`DatePickerField`/`TimePickerField` isModern branches; `SplitTransactionSheet:109` branch; no literals | FA1 / FA2 / FA3 (amount-only quick-edit) |
| 7.2 | **Filters** (`FiltersSheet`) | 560px bottom-anchored; 2-column (pickers left, ranges right); result-count bar pinned | bottom sheet, sections stacked; keep both buttons (fix the disabled-Limpiar affordance — finding 27) | tokens; `FilterActiveBadge` `#fff` flag (§3.4) | FA1 |
| 7.3 | **Account forms & sharing** (`AccountFormModal`, `ShareAccountModal`) | 560px; type chips row, then 2-column credit grid (8 sub-fields); share sheet 420px | FA2 sections *Básico* (name, type, currency) / *Crédito* — credit section only when type=credit | tokens only; placeholder "Banco principal" is a finding-25 bounded fix | FA1 / FA2 |
| 7.4 | **Category & store forms** (`CategoryFormModal`, `StoreFormModal`, share sheets) | 560px; swatch grid 4×4 (44px targets, `data-color` fills, selected ring `border`) | swatch grid 4×4 (tap targets ~44px — the tightest grid found); name field first | chrome tokens; **swatches = documented data-color carve-out** (stable across themes by design) | FA1 (no field hiding — the grid is the content) |
| 7.5 | **Recurring & loan forms** (`RecurringFormModal`, `LoanFormModal`, `AmortizationFormModal`, `RateReviewSheet`, `LoanBalanceAdjustmentModal`) | 560px, 2-column field grid (loan: *Básico* row pair / *Interés* / *Fechas*); rate review 420px | **FA2 sectioning is the fix for the mobile header-overflow**: loan = *Básico* / *Interés* / *Fechas* — first open; recurring = *Básico* / *Programación*; FA3 alternative: inline amount/frequency quick-edit from `RecurringCardRow` | tokens only (`inputBg`, chips); placeholders that read as pre-computed are finding-25 bounded fixes | FA1 / FA2 / FA3 |
| 7.6 | **Budget create & rules** (`GlobalCreateFab` chain, `CreateBudgetModal`, `BudgetSettingsModal`, `TransactionsSheet`) | chain sheets 560px centered; `TransactionsSheet` 640px list card (rows with labeled columns); rule form 2-column | chain unchanged (each sheet is a single step); `TransactionsSheet` near-full-screen with **deduped planned section** (one row per rule ×N — requires the data fix, LA3 note) | `pillarColors` = carve-out; `TransactionsSheet` pressed `#f5f5f5` (§3.10); type-picker step-count inconsistency is finding 22 | forms FA1/FA2; `TransactionsSheet` XA1/XA2 (mobile: compact "category — planned/realized" card → tap for full list) |
| 7.7 | **Funding** (`FundingSourcePreferencesModal`) | 640px; 2-column (categories left, accounts right, `SortableList` rows `surface-container-low`/`card`) | single column, categories collapsible | tokens except the `#fff` check (§3.4) and the raw `common.empty` key (content bug — finding 11, not theming) | FA1 |
| 7.8 | **Wealth sheets** (goal/reserve detail, contribution, top-up, withdrawal, add-asset/group, pickers, help) | 560px (detail sheets 640px with ledger table 3 cols); top-up/withdrawal 420px with allocation `DataCard`s | near-full-screen as today; top-up shows available-capacity line above amount field (fixes finding 10 reading) | tokens (`progress` `primary` on `cardAlt`, badges `success`/`primary`) | detail XA1/XA2; forms FA1 |
| 7.9 | **Workout modals** (`DayPlannerModal`, `WorkoutDetailModal`, `CreateRoutineModal`, `EditExerciseModal`) | 560px centered (planner 640px bottom sheet) | as today (near-full-screen cards) | `useTheme` + primitives; no literals. **Reachability is the finding-18 [decision] (web month picker), not a rendition** | FA1 |
| 7.10 | **Health entry forms** (`HealthActionPickerModal`, `EntryEditModal` ×6, `InjectionDayEditor`) | 480px; injection form 2-column (med/dose \| site chips) | near-full-screen; FA2 grouping for measurements (body fields / circumferences); **validation gap (empty-Guardar, finding 26) exists in either layout** | tokens; overlay `rgba(0,0,0,0.5)` literal flag (§3.10) | FA1 / FA2 |

*(Auth is not a modal: the dev test-login is a button on `/auth/signin` —
§6.21. Dead/unmounted exports `BudgetDetailModal`, `CategoryTransactionsModal`,
`ShareStoreModal` are excluded per `ROUTE_INVENTORY.md`.)*

## 8. Cross-cutting theming flags

### 8.1 Where token-driven two-theme rendering is **not** possible as-is

1. **`/finance/budget` Burbujas** (`BubbleCanvas` + `bubbleData` +
   `layout.ts`): entire bubble palette (`#7c9070`, `#9b6fc4`, `#d9a441`,
   `#bdb6a4`, `#a89c89`, text `#3a3631`/`#FFFFFF`) never responds to theme
   switch (§3.5). Only `pillarColors` qualifies for the data-color
   carve-out; the rest is chrome.
2. **`/health` dashboard** (`HealthDashboardSection`): weight-trend chart
   `#5BB8AD` ×3, `#4CB3A7` ×2, `#B9E3DD` track (§3.1).
3. **`/finance/budget` Tabla** (`YearGrid`): zebra `#EBE8E0` (§3.3).
4. **`onPrimary ?? '#fff'`** consumers (`BudgetScreen:72,238`,
   `FloatingActionButton:29`, `FilterActiveBadge:51`,
   `FundingSourcePreferencesModal:262`): white in cupcake (no `onPrimary`),
   token in modern — a per-theme difference that is not token-driven
   (§3.4).
5. **`/settings/user` `SyncStatusIndicator`**: `warning` doesn't exist as a
   token or CSS var (§3.9) — the only key with no path at all.
6. **`SwipeableTabs`** modern stylesheet `borderBottomColor '#8b6b45'`
   (§3.9) — affects every `SwipeableTabs` screen (`/finance`,
   `/finance/budget`, `/finance/wealth`, `/settings/user`).
7. **Shadow/overlay one-offs** (§3.10): `WealthScreen` (6),
   `AccountsScreen` (2), `RecurrentesScreen` (3), `SortableList`, FAB,
   `SummaryBlock` divider, `TransactionsSheet` pressed, picker overlays —
   theme-neutral values that bypass `tokens.shadows`.
8. **Doc-drift note:** `theming.md` §3.9's claim that `accent/inputBg/
   navbar/cardAlt` are missing from the bridge is **stale** — current
   `ThemeProvider.tsx:92-99` maps them; re-verify §3 line numbers before
   the decision (several items have already been fixed, e.g. the
   pending-tag chip and `#999` chevrons now use `bg-card-alt`/`subtext`).

### 8.2 Data-color carve-outs (stable across themes by design — not gaps)

`ColorPickerField` 16 swatches (category form); `pillarColors` 4 pillar
hexes (bubble canvas, pillar picker, `PillarListView` cards); category
`data-color` dots in lists.

### 8.3 `isModern` fan-out (~25 branches, §3.8)

All in shared primitives (listed in §5) → every rendition above inherits
consistent two-theme chrome through them; the fan-out is a *maintenance*
risk (a third theme means editing all ~25), not a per-view rendering gap.

### 8.4 Caveats

- The 102-screenshot walk was **cupcake only** (`modern` never walked) —
  every "renders identically under both themes" claim above is derived
  from token usage + `theming.md`, not visual verification on `modern`.
- Seeded-data artifacts (×7/×4 duplication, all-zero wealth, "TaskF
  asset", stale April notes) are data-layer findings; renditions assume
  the §4 bounded fixes land independently.

## 9. Options — how the renditions ship (trade-offs only)

The per-view content above is the *what*; these are the *sequencing*
options. Per-view-type option picks (DA/LA/XA/FA/GA/PA/EA in
`FULL_UI_AUDIT_FINDINGS.md` §6) are independent per type — mixes are fine —
and are referenced, not re-debated, in each §6 entry above.

**Option R1 — Ship renditions as-is on the current token set.**
The six Reusables `views/` are already two-theme-ready; the legacy-stack
views render today's chrome.
- Trade-off: fastest path, zero theming prerequisites; but the §8.1 list
  stays: bubble/health-chart/zebra/onPrimary/warning surfaces would be
  re-built *around* the literals, and the cupcake vs modern difference in
  those views persists.

**Option R2 — Theming-tokenization batch first, then renditions.**
One bounded batch fixes §8.1 (bubble palette → theme-keyed or
data-color carve-out; health chart → `success`/`successSoft`/`cardAlt`;
`YearGrid` zebra → `cardAlt`; `onPrimary` consumers → real `onPrimary`
token with a cupcake value; add the `warning` token + CSS var;
`SwipeableTabs` `#8b6b45` → token; shadow one-offs → `tokens.shadows`),
plus the `theming.md` §3 doc-drift correction (§8.1.8).
- Trade-off: every later rendition is provably two-theme by construction,
  and the a11y floor (axe on the 8 floor routes) runs on clean tokens; but
  it is a theming change that touches shared primitives and canvas/chart
  code — its own regression gate, and it delays every rendition batch.

**Option R3 — Mixed per-view: each rendition batch carries the
tokenization it needs.**
- Trade-off: no batch is blocked on a global theming pass, and each
  ships with its own regression gate (rule 6); but the same literal
  (e.g. `onPrimary ?? '#fff'`) may be fixed in two batches by two people,
  and §8.1 shrinks only as fast as the renditions that touch it.

All three keep the a11y floor intact and the existing route set unchanged;
any picked option ships in small, independently-shippable batches with
their own regression gates (rule 6).

## 10. Status and next steps

- **This document describes state and options only. Nothing is implemented
  here.** No code changed, no data changed, no Playwright run, prod never
  touched.
- **What the human would need to pick:**
  1. **Boundary (§4):** per class B1a/B1b/B1c, B2a/B2b, B3a/B3b,
     B4a/B4b/B4c (independent; mixes fine) — plus whether any option
     executes (all are small, each with its own regression gate).
  2. **Renditions:** one §6 option per view type (DA/LA/XA/FA/GA/PA/EA in
     `FULL_UI_AUDIT_FINDINGS.md` §6) — the per-view proposals in §6/§7 of
     this doc map each view to its option IDs; and the theming
     prerequisites R1/R2/R3 (§9).
  3. **Prerequisite data fixes** (renditions that assume them): the
     ×7/×4 dedup question (findings §7 — seed artifact or repository
     bug? a data-layer check precedes any LA3 option), the finding-24
     running-balance label, the finding-9 loans not-found.
- **Follow-ups (in no particular order):**
  - Re-run the visual audit on the **modern** theme (this and the prior
    walk were cupcake-only — §1, §8.4).
  - Correct `theming.md` §3 doc drift (`accent/inputBg/navbar/cardAlt`
    already bridged; re-verify the whole §3 line-by-line) — a doc-only
    change.
  - `/social` fix (stale dev build, findings §4.28) — the EA options for
    that tab are moot until it renders.
- **Verification performed for this document:** two sequential read-only
  subagents — (1) boundary audit: import-pattern sweeps across `app/`,
  `components/`, `shared/`, `domains/`, `lib/` + CodeGraph navigation,
  every hit verified by reading the file (false positives dismissed
  individually, §3); (2) rendition proposals: the 22 screens + 29 modals
  grounded in current source (`app/<domain>/`,
  `domains/<domain>/{screens,views,components}`), checked against
  `theming.md`. No code changes, no dev server, no seeded-data
  modification.
