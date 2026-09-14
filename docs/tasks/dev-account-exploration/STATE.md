# Dev account seed + exploration — STATE.md

Initiative: seed e2e-dev@recuerdos.local with trigger-aware data, then active
functional exploration across finance/fitness/health.
Branch: `dev-account-seed-and-exploration-2026-09-14` (off master @ 4f2ade70).
Convention: AGENTS.md long-running-session state file. Updated after every
completed step, committed immediately, before starting the next.

## Done
- [2026-09-14] Setup: branch created off master (4f2ade70, clean tree);
  STATE.md + SCHEMA_UI_GAPS.md skeleton created. (commit: 35a9521a)
- [2026-09-14] Task S (seed): `scripts/seed-dev-account-data.ts`
  (`npm run seed:dev-account`, in-app `?seed=dev-account`), repository-level
  writes (not raw inserts); finance 23 txs over 2026-06/07/08 + 2 accounts /
  7 categories / 2 stores / 2 recurrings, fitness 8 assignments + 60 logs +
  4 watch workouts w/ samples, health 5 trackers + 12 steps events + weights /
  calories / measurements + injection + cycle-day. Trigger-consistency proven
  in-app + server inline-query. tsc/eslint clean, suite 16 failed = baseline.
  (commit: fdfbec3a)
  Out-of-scope flags from S (not fixed): listFriends double-paginate crash;
  local-vs-server summary nested-shape divergence.
- [2026-09-14] Task F (finance exploration): actively explored the shared
  authenticated browser session across `/finance`, `/finance/summary`,
  `/finance/budget`, `/finance/wealth`, `/finance/configuration`, and
  `/finance/recurrentes`; Cupcake restored and confirmed active. Catalogued 3
  Finance-only schema/UI gaps in `docs/architecture/SCHEMA_UI_GAPS.md`:
  transaction `participants`, `externalRef`, and `tags` have schema/sync
  support but no Finance create/view path. Fixed and separately tested the
  proven stable investment-asset id lookup bug after sync write-back
  (`11ec9f20`), and separately fixed reader refresh after id write-back
  (`18e73a6e`).
- Verification: `npx tsc --noEmit`, lint, targeted wealth tests, and full suite
  passed with 1834 passed / 16 documented baseline failures; worktree clean.
  State record commit: `7202e3ef`.
- [2026-09-14] Task W (fitness exploration): exercised routine creation/deletion,
  exercise editing, routine picker, steps-goal editor, day navigation, and
  seeded rendering. Added 9 Fitness schema/UI gaps. Fixed list-mode sheets
  dropping singular `footerActions.action`, verified via temporary routine flow.
  tsc/lint and full suite passed at baseline; Fitness tests 46 passed / 1
  baseline failure; axe `/workouts` 0 violations. Cupcake restored, tree clean.
  (commits: `3547363f`, `c6a7520e`)
- [2026-09-14] Task H (health exploration): exercised health quick actions and
  settings, created/edited weight, measurements, blood pressure, glucose,
  injection, and side-effect records, and visited steps goal history. Added 18
  Health schema/UI gaps. No genuine bugs found. Seed rerun confirmed the
  populated account remained available. tsc/lint and health tests passed; full
  suite remained 1834 passed / 16 baseline failures. Cupcake restored, tree
  clean. (commit: `2ed33605`)

## Done
- [2026-09-14] Final reconciliation: `SCHEMA_UI_GAPS.md` contains 3 Finance,
  9 Fitness, and 18 Health gaps (30 total). Final git tree is clean.

## Next (in order, strictly sequential — shared MCP browser session)
- None; Task H is final.

## Blocked
- None.

## Single next action
- None. Initiative complete; account was left seeded, authenticated, Cupcake,
  and without broken exploratory records.
