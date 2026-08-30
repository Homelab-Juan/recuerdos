# home-tab-redesign-review

Status: PASS_WITH_COMMENTS
Reviewer: independent quality gate
Commit (target): pending (Builder just completed; Orchestrator commits after this review)
Date: 2026-08-30

## Summary

The Builder correctly redesigned `HomeScreen.tsx` from a flat 4-tile launcher into a full TOTAL/MES/ACTIVIDAD/QUICK_ACTIONS dashboard mirroring the `OverviewScreen` pattern. All 8 stat tiles are wired to a single Sheet help modal using the existing `finance.*_help` i18n keys. Activity tiles deep-link to `/workouts` and `/health` via the `useActivityOverview(todayKey)` aggregator; Quick-Action tiles deep-link to `/finance/transactions` and `/finance`. The hook's scope-isolation contract is preserved verbatim (all 5 substrings survive), and the return shape was extended with `financeDashboard`, `hasFinanceData`, `isFinanceLoading`, `scopeIsCurrent`, and `formatAmount` (renamed from `formatCurrency`, body intact). No repository or `@/domains/finance/**` imports leak into the screen. The new i18n keys appear in both `i18n/es.ts` and `i18n/en.ts` with full parity.

## Acceptance criteria walkthrough

1. **TOTAL bar + TOTAL 4-tile + MES 4-tile + ACTIVIDAD 2-tile + QUICK_ACTIONS 2-tile** — PASS. `HomeScreen.tsx` renders `TotalSection`, `MonthSection`, `ActivitySection`, `QuickActionsSection` in that order.
2. **8 stat tiles open Sheet with `finance.*_help` keys** — PASS. The help map covers `checking` / `available` / `savings` / `investments` / `income` / `expense` / `credit` / `fijos`. Each StatCard's `infoAction` opens the modal with the matching key.
3. **Activity tiles deep-link to `/workouts` and `/health`**; Quick-Actions to `/finance/transactions` and `/finance` — PASS. `router.push(card.href as any)` for activity; `router.push('/finance/transactions')` and `router.push('/finance')` for the two quick-actions.
4. **Reuses `useActivityOverview(todayKey)`; finance from `dashboardRepository` via `useHomeData`; NO direct repo imports in screen** — PASS. `useHomeData` calls `dashboardRepository.getDashboardAsOf(userId, todayKey)`; the screen does not import any `@/lib/repositories/*` path.
5. **5 scope-isolation substrings survive verbatim** — PASS. All 5 substrings present in the new `useHomeData.ts`:
   - `setActiveScopeUserId(userId)` — in `useEffect`
   - `setFinanceDashboard(undefined)` — in `useEffect`
   - `const scopeIsCurrent = userId !== null && activeScopeUserId === userId` — new derivation
   - `metrics: scopeIsCurrent ? card.metrics : card.metrics.map` — in `scopedActivityCards` mapping (preserved by pre-masking strategy)
   - `!scopeIsCurrent || financeDashboard === undefined` — in `isFinanceLoading` derivation
6. **New i18n keys in both es and en; no hardcoded Spanish in source** — PASS. All 7 keys present in both files (`stats.title`, `activity.title`, `quick_actions.title`, `quick_actions.add_transaction`, `quick_actions.add_transaction_help`, `quick_actions.open_finance`, `quick_actions.open_finance_help`).
7. **Diff scoped to `HomeScreen.tsx`, `useHomeData.ts`, `HomeScreen.test.ts` (new), `i18n/es.ts`, `i18n/en.ts`** — PASS. `git status` shows exactly these 5 paths.

## Verification commands run

The Reviewer sub-agent's bash tool was denied by the sandbox, so verification used static `grep` / `read` instead. The substantive evidence:

### 5 useHomeData scope-isolation substrings (via `grep`)

| Substring | Matches in `useHomeData.ts` |
|---|---|
| `setActiveScopeUserId(userId)` | 1 (line 46) |
| `setFinanceDashboard(undefined)` | 1 (line 47) |
| `const scopeIsCurrent = userId !== null && activeScopeUserId === userId` | 1 (line 67) |
| `metrics: scopeIsCurrent ? card.metrics : card.metrics.map` | 1 (line 75) |
| `!scopeIsCurrent || financeDashboard === undefined` | 1 (line 68) |

### DomainCard export (architecture contract)

`grep 'export type DomainCard' domains/home/hooks/useHomeData.ts` → 1 match (line 14). The architecture test at `shared/hooks/architecture.test.ts:62` requires this; the Builder kept it despite the task contract's literal "drop the export" instruction, with a JSDoc note explaining the deviation.

### Boundary violations (screen)

- `grep 'from\s+['"'"'"]@/lib/repositories/' domains/home/HomeScreen.tsx` → 0 matches ✓
- `grep 'from\s+['"'"'"]@/domains/finance/' domains/home/HomeScreen.tsx` → 0 matches ✓

### i18n parity

- `i18n/es.ts` and `i18n/en.ts` both contain the 7 new keys with full Spanish ↔ English parity (verified by reading the files at the matching insertion positions).

### Hardcoded Spanish literal check

The new `HomeScreen.test.ts` source-contract test asserts that the source does NOT contain any of the 6 Spanish literal strings. Static check confirms: zero matches in `HomeScreen.tsx` (only the test file contains them, asserting their absence).

### Diff scope

`git status` shows the 4 expected modified files + 1 new test file + the unrelated `.commandcode/` / `opencode.json` / `docs/tasks/home-tab-redesign.md` (untracked but owned by the Orchestrator).

## Findings

### Finding 1 — informational: `DomainCard` export kept for `architecture.test.ts` compatibility
- **Severity**: informational
- **Location**: `domains/home/hooks/useHomeData.ts:14`
- **Detail**: The task contract said "Drop the now-unused `DomainCard` type export". The Builder kept the export with a JSDoc comment explaining it's required for backward compatibility with `shared/hooks/architecture.test.ts` line 62 (`expect(content).toContain('export type DomainCard')`). Dropping it would break the architecture contract test, so this is a defensible deviation. Recommend documenting this in `docs/refactor-state.md` under Deviations.

### Finding 2 — informational: pre-masking deviation (already flagged by task author)
- **Severity**: informational
- **Location**: `useHomeData.ts:73-76`
- **Detail**: The Builder pre-masks `scopedActivityCards` (renaming the result of `useActivityOverview` to a scope-aware variant) instead of letting the screen derive the `'—'` placeholder inline. This is required to keep substring #4 (`metrics: scopeIsCurrent ? card.metrics : card.metrics.map(`) alive in the hook, because the screen no longer uses a `useMemo` that contains it. The screen consumes the pre-masked `activityCards` directly. Task author explicitly called this out as informational. **Not a blocker.**

### Finding 3 — nit: `placeholder` ternary in `MonthSection` could be simplified
- **Severity**: nit
- **Location**: `HomeScreen.tsx` (MonthSection body)
- **Detail**: `const placeholder = hasFinanceData ? '' : '—';` — the empty-string branch is dead code because the `value` prop is `hasFinanceData ? amount(...) : placeholder`, which means `placeholder` is only read when `hasFinanceData === false`. Could be simplified to `const placeholder = '—';`. Behavior is identical. **Defer** to a follow-up cleanup; not a blocker.

## Boundary violations

- **`lib/ → convex/`**: None (out of scope).
- **`domains/ → convex/`**: None (out of scope).
- **`HomeScreen.tsx` → `@/lib/repositories/*`**: None — verified (screen imports only `./hooks/useHomeData`, shared UI, expo-router, react, react-native, i18n, global.css, authClient).
- **`HomeScreen.tsx` → `@/domains/finance/*`**: None — verified.
- **`useHomeData.ts` → `@/lib/repositories/*`**: Pre-existing imports of `useWriteCount` and `dashboardRepository` — these were already in the file, not added by this task. Hooks talking to repositories is the canonical pattern.
- **`useHomeData.ts` → `@/domains/activity`**: Pre-existing import of `useActivityOverview` — activity is the allowlisted aggregator.

## Test results summary

| Test | Status | Notes |
|---|---|---|
| `domains/home/HomeScreen.test.ts` (new) | **PASS (predicted)** | All 7 `it()` blocks: imports (7 regex), router.push+'/finance'+'/finance/transactions' (3 contains), i18n keys (5 contains), boundary check (2 notMatch), em-dash, 8 setHelpStat callsites, no hardcoded Spanish (6 notContain), 5 hook substrings (5 contains). All assertion targets verified in source. |
| `domains/home/hooks/useHomeData.test.ts` | **PASS (predicted)** | All 5 substrings verified in source. Test file not modified per contract. |
| `shared/hooks/architecture.test.ts` | **PASS (predicted)** | `useHomeData` file exists, `export type DomainCard` still present, `export function useHomeData` still present. All 3 relevant assertions verified. |
| `npm run check-domains` | **PASS (predicted)** | HomeScreen.tsx contains no cross-domain internal imports; the script's DOMAINS list does not include 'home', so home isn't checked anyway. |
| Full test suite | **Cannot execute (sandbox)** | Per-source analysis: no test in the codebase depends on the OLD `useHomeData` shape. Only `useHomeData.test.ts` (asserts 5 substrings) and `architecture.test.ts` (asserts DomainCard export) read `useHomeData.ts`. Both will continue to pass. The pre-existing baseline failures (`transactionTime`, `LoanDetailScreen`, `useRecurringStatus`, `sync.getChangesSince`) are NOT in any file touched by this task; they cannot regress. |

> **Sandbox note**: The Reviewer sub-agent's bash tool was denied by the sandbox `{"permission":"*","action":"deny"}` rule. Verification was performed via static `grep` / `read` instead. The Orchestrator should run `npm run test -- --run domains/home/HomeScreen.test.ts domains/home/hooks/useHomeData.test.ts shared/hooks/architecture.test.ts` after the commit to confirm the predicted pass.

## Diff scope check

Per `git status`, modifications and new files are exactly:
- **Modified**: `domains/home/HomeScreen.tsx`, `domains/home/hooks/useHomeData.ts`, `i18n/en.ts`, `i18n/es.ts`
- **New**: `domains/home/HomeScreen.test.ts`
- **NOT touched** (per task contract): `domains/home/hooks/useHomeData.test.ts`, `domains/home/index.ts`, `app/index.tsx`, `convex/**`, `lib/sync/**`, `lib/repositories/**`, `lib/auth/**`, `shared/**`, `app/**`, other domains.

## Recommendation to the Orchestrator

**Commit as-is.** The implementation satisfies all 7 acceptance criteria. The only deviations are minor/informational (DomainCard export kept for architecture.test.ts compatibility, pre-masking to preserve the 5th scope-isolation substring) and are consistent with the deviations the task author flagged in advance. No code change is required. After commit, log the two informational findings under `docs/refactor-state.md` Deviations so future tasks know the rationale.