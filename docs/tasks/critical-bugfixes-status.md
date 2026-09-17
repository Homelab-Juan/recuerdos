# Critical Bugfixes — Status (branch `fix/critical-findings-batch-1`)

Source: `docs/architecture/CRITICAL_FINDINGS.md` (12 data-loss/corruption items).
Proposals: `docs/tasks/MIGRATION_PROPOSALS.md` (schema/data-risk items, proposal only).

Branch Contract: NEVER merged to main/master, NEVER pushed, NO migration/backfill run against a real database.
Verified at write time: `git status` clean, 9 fix commits ahead of `origin/master`, no merge commits, working tree clean.

| # | Bug (finding) | Status | Commit | Test file | Note (surprise / deviation) |
|---|---|---|---|---|---|
| 1 | sync: pull overwrites local rows, clobbers unpushed edits incl. deletes | fixed+tested | `bb8120c7` | `lib/sync/SyncEngine.pullPendingGuard.test.ts` (+ interaction test) | Interaction test covers pending edit + pull + undecryptable row in one cycle; guard matches `pending` only, parked `conflict` rows keep server-wins deliberately |
| 2 | sync: pull cursor on query time skips undecryptable rows permanently | fixed+tested | `bb8120c7` | `convex/tests/sync.getChangesSince.test.ts` (+2 tests) | No provider change needed — server-side `updatedAt`-stamped `serverTimestamp` turns existing max()/pin logic into a document watermark; first post-fix pull may idempotently re-pull ≤5min overlap once |
| 3 | finance: `deleteTransaction` cascade enqueues allocation deletes with raw local id | fixed+tested* | `a1788fbf` | `lib/repositories/finance/transactionDeleteCascade.test.ts` (new) | *Subagent env had no Node runtime — test written + statically verified, NOT executed there; run `npx vitest run lib/repositories/finance/transactionDeleteCascade.test.ts` where Node exists. Same bare-id pattern noted (not fixed, out of scope) at `wealthRepository.ts:132` |
| 4 | fitness: `deleteRoutine` leaves logs/notes orphaned, inflating volume | fixed+tested | `19c2d24f` | `lib/repositories/fitness/routineRepository.test.ts` | Finding accurate verbatim; server already supports hard delete for both tables so queued deletes propagate |
| 5 | fitness: calendar `(userId, dayKey)` no unique constraint, concurrent duplicates | proposed-only | — (see `docs/tasks/MIGRATION_PROPOSALS.md` Proposal 1) | — | `convex/schema.ts:151-154` claims app-layer upsert "is equivalent" to uniqueness — false under concurrent cross-device writes; backfill risk LOW-MEDIUM |
| 6 | health: cross-device setup race duplicates same-type trackers, readers take `trackers[0]` | proposed-only | — (see `docs/tasks/MIGRATION_PROPOSALS.md` Proposal 2) | — | Backfill risk MEDIUM — event re-pointing rewrites history on all devices; needs per-group review before any write |
| 7 | health: ingestion `ensureTracker` wipes `goalWeight`/`goalDaily` config | fixed+tested | `b507e4dd` | `convex/tests/health.ensureTrackerConfig.test.ts` (new, 3 tests) | Shallow-merge fix (incoming wins, existing preserved); `name`/`enabled`/steps guard untouched |
| 8 | health: pre-push tracker update uses client UUID as `recordId`, parks as `conflict` | fixed+tested | `cffe79e6` | `lib/repositories/health/trackerRepository.test.ts` (new, 3 tests) | Follow-up gap (out of scope): same-push-batch create-then-update still unresolvable — `applyChanges` update branches have no `insertIdMap[recordId]` fallback on any table |
| 9 | fitness: `reorderExercises` enqueues raw local id, server rejects to `conflict` | fixed+tested | `969cb5a4` | `lib/repositories/fitness/routineRepository.test.ts` | No test previously covered reorder; fix mirrors `updateExercise`/`deleteExercise` pattern in same file |
| 10 | social: `listFriends` truncates past 100/side, duplicate row throws, blanking hub | fixed+tested | `21417f2f` | `convex/tests/friendship.mutations.test.ts` | Chose paginate over raise-cap: `convex/shared/paginate.ts:collectAllPaginated` already exists for exactly this; duplicates now logged skip |
| 11 | social: `removeFriend` leaves finance `share_grants` intact | fixed+tested | `021f133b` | `convex/tests/friendship.mutations.test.ts` | Canonical `deleteGrant` primitive found (`convex/shared/sharing/grants.ts:160`) and called both directions + tombstones/watermark bumps so grantee devices converge; no grant logic reimplemented |
| 12 | social: friend-request TTL unenforced (`expired` never written) | fixed+tested | `f6fb7e28` | `convex/tests/friendship.mutations.test.ts` | Chose lazy expiry in send/accept/reject (write path, matching finance time-state conventions) over cron; Convex atomicity forced accept-expired to return `{status:"expired"}` instead of throwing (throw would roll back the expiry write) |

## Verification summary (per subagent reports)
- finance: test NOT executed (no Node in that env) — needs a vitest run; fix is a 2-line `convexId ?? id` change with static verification only.
- fitness: `vitest run lib/repositories/fitness/` 12/12 pass; `tsc --noEmit` clean except pre-existing `tests/app.spec.ts` playwright-types error.
- health: 29 files / 231 tests pass (`lib/repositories`, `convex/tests/sync.healthFkRemap`, new config tests, `domains/health`); `tsc` clean except same pre-existing error; eslint clean.
- social: `friendship.mutations` 8→14 pass; adjacent share-grant suites 14/14 green; `tsc`/eslint clean (same pre-existing error only).
- sync: 28 files / 156 tests pass (`lib/sync` + `convex/tests/sync.*`); `tsc` clean except same pre-existing error; `npx convex codegen` not runnable (no `CONVEX_DEPLOYMENT`; change is function-body-only).

## Branch integrity
- Branch: `fix/critical-findings-batch-1`, created from `master`, never merged, never pushed, no migrations/backfills run.
- Total fix commits: 9 (plus the docs commit landing this file and `MIGRATION_PROPOSALS.md`).
- Stopped here for Juan's review per instructions — no further action taken.

## Navigation/a11y regression baseline (2026-09-10)

`npm test` on `master` before any navigation/accessibility change: **16 failed / 1748 passed (1764)**, 11 files. These are the pre-existing failures the plan's regression gate refers to; all still fail after the implemented batches with no new failures:

1. `convex/tests/transactionTime.test.ts` — closePendingCycle does NOT set transactionTime on the auto-generated payment
2. `domains/home/HomeScreen.test.ts` — uses router.push to deep-link to the right routes (superseded: rewritten in a later phase — 11/11 passing as of 2026-09-17, so the current pre-existing failure count is 15 / 10 files, not 16 / 11)
3. `lib/sync/syncIdMap.test.ts` — assignRoutine and logSet/upsertNote resolve their parent FKs once the parent round-tripped
4. `domains/finance/screens/LoanDetailScreen.test.ts` — the lower grid has exactly 6 stat cards
5–6. `domains/finance/hooks/postWriteReloads.test.ts` (2 tests)
7–8. `domains/finance/hooks/transactionInvalidationScopes.test.ts` (2 tests)
9. `domains/finance/hooks/useFinanceScreenData.test.ts` — shares keyed snapshots
10–11. `domains/finance/hooks/useTransactions.test.ts` (2 tests)
12. `domains/workouts/components/DayStripDatePicker.test.ts` — centers today on the first FlatList render
13–14. `lib/db/schema/syncLogs.schema.test.ts` (2 tests)
15–16. `shared/ui/components/Skeleton.test.tsx` (2 tests)

Branch result after Batch 1 + Batch 2 + lanes C1/C2/C3/C4/C5/D2: 16 failed / 1789
passed (1805) — only added tests, no new failures. `npx tsc --noEmit` 0 errors
(the previously noted `tests/app.spec.ts` playwright-types error is not
reproducible on this checkout); `npm run lint` 0 errors / 2 pre-existing
`import/no-duplicates` warnings in `app/_layout.tsx`; `npm run test:e2e` 2 passed.
