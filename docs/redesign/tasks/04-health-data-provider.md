# 04 — Health data provider (behavior-preserving)

Binding decisions: D6b (this task), D7. Read first: DECISIONS.md D6/D7, FINDINGS.md §5, §10.
**Zero visible change. Existing health e2e passes unchanged — no spec edits.**

## Goal
Extract the health data-loading logic from the monolithic `HealthPanel.load()` into a shared hook
or provider (`useHealthData`) above the future Health pages, so Summary/Trends/Measurements/
Settings (tasks 15–18) consume one consistent data source — including device status for the
Health Settings/paired pill — without refetch storms or stale-state bugs.

## Likely files
- new `web/src/health/useHealthData.ts` (or `HealthDataProvider.tsx`)
- `web/src/health/HealthPanel.tsx` (consume the hook; rendering unchanged)
- `web/src/App.tsx` only if provider placement requires it (panel-local state is acceptable if
  pages share via context within the health outlet)
- no e2e files (unchanged by requirement)

## Steps
1. Inventory current load semantics and preserve them exactly: AbortController/signal param and
   the abort-guard that prevents a stale error surfacing after a newer load (prior bug class),
   `ready` flag (first load settles → pairing token stays mounted, no flicker), `loading` vs
   refresh-in-place, `error` clearing rules, `deviceUnknown`, `compFailedKinds` per-kind failure
   tracking, 401 → `onSessionExpired` routing.
2. Expose state + `refresh()` (and `load(signal?)` if still needed by callers). Keep fetch
   orchestration identical: device status, measurement events (latest), weight series, prominent
   composition series, secondary-kind discovery.
3. `HealthPanel` reads from the hook; DOM/testids unchanged. Do not change `api.ts`, `series.ts`,
   `metrics.ts` semantics (unit tests pin them).
4. Note in code (one short comment) how pages should consume it (no per-page refetch on mount
   beyond refresh-on-focus behavior already present).

## Acceptance criteria
- Health dashboard renders identically (empty, paired, weight-only, composition, trend, detail).
- Refresh keeps the panel mounted (no skeleton flash regressing the `ready` behavior); aborted/
  superseded loads cannot set error or stale data (covered by existing health e2e + any unit test
  you add for the hook's race handling).
- Existing e2e passes **without spec modifications**; Vitest suite still 63+ green.

## Gates
- Fast: typecheck, lint, Vitest.
- E2E (relevant): `bash web/e2e/run-health-e2e.sh` unchanged. (Full set is task 15's gate, not this
  task's — but if offline-finance or auth breaks, that's yours: stop and report, don't patch specs
  to hide it.)

## Out of scope
- Page layout splits (15–18), device-settings relocation (18), any copy/testid changes.

## Amendment D10 — characterization tests first (binding)

**D10. Model tiers.** Set `strong` for the risky tasks: 02 (router and focus), 03 (finance runtime provider), 04 (health provider), 09 (sheet primitive), 12 (transfer privacy and offline parity). Everything else is `standard`. Tasks 03 and 04 start with characterization tests that lock current behavior (logout-with-pending gate, multi-tab dispose, Finance to Health to Finance keeping queued operations, Health load abort and stale-response handling) before any refactor. Those tests must pass before and after the change.

Acceptance addendum for this task: this is a `strong`-tier task. **Before any refactor**, add characterization tests locking current behavior — Health load abort handling and stale-response handling (a superseded/aborted load must not surface its error or data), plus refresh-keeps-panel (`ready` semantics). They must pass on the unmodified code first, then pass unchanged after the extraction.

Then update PROGRESS.md, commit, stop.
