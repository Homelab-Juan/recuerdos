# 03 — Finance runtime provider (behavior-preserving)

Binding decisions: D6a (this task), D7 (full gate set). Read first: DECISIONS.md D6/D7,
FINDINGS.md §3, §4, §10. **Zero visible change. Existing e2e must pass unchanged — no spec edits.**

## Goal
Lift the finance offline runtime out of `FinancePanel` into an app-level provider mounted above
the router outlet, so finance pages (tasks 11–14) are pure views that mount/unmount freely while
the runtime, sync reporting and logout-with-pending gate keep working exactly as today.

## Likely files
- new `web/src/finance/FinanceProvider.tsx` (or provider inside `store.ts` — pick the shape that
  keeps `initFinance`/`dispose` semantics obvious)
- `web/src/finance/FinancePanel.tsx` (consume context instead of owning init/dispose)
- `web/src/App.tsx` (provider placement; `principalKey` remount semantics preserved)
- no e2e files (unchanged by requirement)

## Steps
1. Map the current lifecycle precisely before moving anything: `initFinance` once per
   `principalKey`, `dispose` on unmount/principal change, `onRuntimeReady` ref for the logout
   gate, `onSyncStatus` reporting, `runtime.refreshPending()/discardPending()/diagnostics()`,
   multi-tab leader behavior inside the runtime. Preserve all of it.
2. Provider owns: runtime state (ready/failed/storage-unavailable), `syncStatus` state, pending-op
   snapshot used by the logout gate. Expose via context: `{ runtime, syncStatus, ... }` plus the
   existing callbacks. Principal change (logout/login as another user) must fully dispose and
   re-init — never leak one principal's collections, queue or CSRF into the next (AGENTS.md §6).
3. `FinancePanel` becomes a consumer: same props surface it needs today (scope, onSessionExpired)
   or context-only — keep the rendered output byte-identical in behavior and testids.
4. Verify the mounted-hidden FinancePanel pattern still works during the transition (tasks 11+
   remove the need), and that unmounting FinancePanel mid-session no longer disposes the runtime.

## Acceptance criteria
- No visible change anywhere; finance/health/settings flows behave identically.
- Runtime survives panel unmount/remount within one principal; disposed exactly once per
  principal switch/logout (no double-dispose errors in console/e2e).
- Logout-with-pending gate, sync badges (Household card + Settings This device), conflict and
  offline flows all pass the existing suites **without spec modifications**.

## Gates
- **Full gate set (D7):** typecheck, lint, Vitest, `go vet ./...`, `CGO_ENABLED=0 go test ./...`,
  `make docs-check`, and all four e2e scripts (auth, finance, health, offline-finance). Compare
  against FINDINGS §8 baseline; record exact outcomes in PROGRESS.md note.

## Out of scope
- Any UI/layout/copy change; page extraction (11+); health provider (04); runtime feature work.

## Amendment D10 — characterization tests first (binding)

**D10. Model tiers.** Set `strong` for the risky tasks: 02 (router and focus), 03 (finance runtime provider), 04 (health provider), 09 (sheet primitive), 12 (transfer privacy and offline parity). Everything else is `standard`. Tasks 03 and 04 start with characterization tests that lock current behavior (logout-with-pending gate, multi-tab dispose, Finance to Health to Finance keeping queued operations, Health load abort and stale-response handling) before any refactor. Those tests must pass before and after the change.

Acceptance addendum for this task: this is a `strong`-tier task. **Before any refactor**, add characterization tests locking current behavior — the logout-with-pending gate, multi-tab dispose, and Finance → Health → Finance navigation keeping queued operations queued (no loss, no replay under another principal). They must pass on the unmodified code first, then pass unchanged after the provider lift. (FINDINGS §10: this lifetime is the critical path.)

Then update PROGRESS.md, commit, stop.
