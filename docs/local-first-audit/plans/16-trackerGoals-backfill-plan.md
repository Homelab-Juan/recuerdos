# Plan 16 — trackerGoals → health_trackers.config Backfill

**Status: planned (not implemented)**

## Summary

`trackerGoals` is not a "safe to ignore" legacy table. Two prod users hold real,
active weight goals (`metricKey: "weight"`) that silently disappeared from the
app when the local-first rewrite reimplemented weight-goal display/setting to
read from `health_trackers.config` (`goalWeight` / `desiredLossRate`) instead of
`trackerGoals`. `convex/finance/migrateToGoals.ts` Pass C is the wrong
destination — it filters to `metricKey.startsWith("finance.")` (a no-op for
these two `"weight"` rows) and would otherwise produce a semantically wrong fake
savings goal. The correct destination is `health_trackers.config`, the same
place `useHealthDashboard.ts` already reads from.

This plan:
1. Backfills the 2 prod rows' goal data into their users' weight-tracker config.
2. Verifies the backfill on both rows (dev + prod) before any deletion.
3. **Separately, later** deletes the old table/code, gated on the backfill being
   confirmed correct.

## Verified source data (prod, measured 2026-08-02)

Both rows below returned by `npx convex run --prod --inline-query` over
`ctx.db.query("trackerGoals").collect()`:

| Field | Row A | Row B |
|---|---|---|
| `userId` | `jx78gfgfjzb5aqfmhm85agd65181me1n` | `jx7f44ec2605t00k1bncc5hqx981p4dq` |
| `trackerId` | `r974ym2n22jgah18gs4p5hhpmd87dg0v` | `r97dv8fxvagnvr4kdajs3nc5h587c7wp` |
| `title` | `"Weight Goal"` | `"Weight Goal"` |
| `metricKey` | `"weight"` | `"weight"` |
| `startValue` | `113.1500015258789` | `68.4` |
| `targetValue` | `90` | `48` |
| `desiredRate` | `0.7` | `1` |
| `unit` | `"kg"` | `"kg"` |
| `startDayKey` | `2026-03-21` | `2026-05-28` |
| `estimatedGoalDayKey` | `2026-11-08` | `2026-10-18` |
| `active` | `true` | `true` |
| `createdAt` / `updatedAt` | `1773411138285` / `1779973722393` | `1773412349507` / `1779973492137` |

Both users currently have a `health_trackers` row of `type: "weight"` with
`config: { unit: "kg" }` and **no `goalWeight` / `desiredLossRate`** — which is
why the current app shows no goal for them (measured on prod).

Dev has 1 row (`weight:Weight Goal active=true`), same shape.

## What the local UI actually reads (verified fresh)

`domains/health/hooks/useHealthDashboard.ts`:

- Line 68-70: `config.goalWeight` (must be a `number`).
- Line 71-73: `config.desiredLossRate` (must be a `number`; default `0.5` when
  missing).
- Line 199-202: `differenceFromGoal = currentWeight - goalWeight`.
- Line 204-211: `progressPct` derived from `currentWeight`, `goalWeight`, and a
  `startWeight`.
- Line 213-226: `estimatedGoalDayKey` **derived** from `currentWeight`,
  `goalWeight`, `desiredLossRate`, and today's `dayKey` — it is **not stored**
  in config.

`domains/health/hooks/useHealthSettings.ts` writes the same two fields:

- Line 339-348: `config = { ...existing, unit: "kg", goalWeight, desiredLossRate }`
  via `trackerRepository.update`.

**Conclusion:** the backfill only needs to write two fields into the weight
tracker's `config`: `goalWeight = trackerGoals.targetValue` and
`desiredLossRate = trackerGoals.desiredRate`. `startValue`, `startDayKey`,
`estimatedGoalDayKey`, `unit` are either already present (`unit`) or derived at
render time (`estimatedGoalDayKey`) and must **not** be copied into config.

## Files to touch

### Step 1 — backfill script (the only step that touches prod data)

- **New:** `convex/health/migrateTrackerGoals.ts` (CLI-run-only, mirrors
  `convex/finance/migrateToGoals.ts` conventions: an exported internal mutation
  `runBackfill` plus an observability query `getBackfillStatus`).

Do **not** touch `convex/finance/migrateToGoals.ts` in this step. Pass C is left
alone until the deletion step decides its fate.

### Step 2 — test(s)

- **New:** `convex/tests/health.trackerGoalsBackfill.test.ts` (convex-test
  sandbox, pattern from `convex/tests/finance.migrateToGoals.test.ts`).

### Step 3 — deletion (SEPARATE LATER STEP, gated)

Gated on the backfill being verified on both prod rows. Deliberately **not**
bundled into the same PR/step. Files:

- `convex/schema.ts:811-833` — remove the `trackerGoals` table definition.
- `convex/finance/goals.ts` — delete whole file (legacy trackerGoals CRUD).
- `convex/finance/index.ts:7-10` — remove the legacy goals re-export
  (`deleteGoal, getGoalProgress, hardDeleteGoal, listActiveGoals` from
  `./goals`).
- `convex/health/weight.ts` — remove the trackerGoals write block inside
  `saveSetup` (lines 207-270: the `estimateGoalDayKey` local computation
  207-213, the `currentGoal` query 215-221, and the patch/insert 225-270).
  Keep the `health_events` weight insert and `bumpWatermark` at 272-297.
- `convex/health/dashboard.ts` — remove the two dead `trackerGoals` readers:
  lines 64-78 (`getSetupState` `activeWeightGoal`) and 186-199 (`getDashboard`
  `activeGoal`), plus the `activeGoal`-derived `goalWeight`/`startWeight`/
  `desiredLossRate`/`differenceFromGoal`/`progressPct`/`estimatedGoalDayKey`
  logic at 271-306. Both functions are dead (no `api.health.*` caller), so
  simplify their returns to `goalWeight: undefined`.
- `domains/finance/types/finance.types.ts:15-31` — remove the vestigial
  `FinanceGoal` type (and `FinanceGoalProgress` at 33-40 if unused; verify with
  `rg "FinanceGoalProgress"` first).
- **Required consequence of removing the table:** `convex/finance/migrateToGoals.ts`
  Pass C references `trackerGoals` (lines 139-141 filter, 156-157 `tableFor`,
  197-198 `processOne`, 304-351 `backfillTrackerGoal`, 457/460/469/474
  `getBackfillStatus`). Once the table is deleted, Pass C and its
  `"trackerGoals"` pass id must be removed from `runBackfill`/`runBackfillPass`
  args and `getBackfillStatus`, and `convex/tests/finance.migrateToGoals.test.ts`
  must be updated (it currently defines the union type but has no trackerGoals
  case — confirm no test depends on Pass C).

## Backfill script behavior (Step 1)

Mirror `convex/finance/migrateToGoals.ts` structure (internal mutation +
internal query, CLI-run-only, idempotent, reports counts). No scheduling needed
for 2-3 rows; a single pass is fine.

`runBackfill` (internal mutation, `args: {}`):

1. `const rows = await ctx.db.query("trackerGoals").take(MAX_ROWS)` where
   `MAX_ROWS` is a small cap (e.g. 200), matching the migrateToGoals convention.
2. For each row:
   - Skip if `!row.active` (count as `skipped`).
   - Skip if `row.metricKey !== "weight"` (count as `skipped` — table is being
     retired; only weight goals have a config home).
   - Resolve the weight tracker: `ctx.db.get(row.trackerId)` if present, else
     query `health_trackers` by `by_user_type` `(row.userId, "weight")`. If no
     weight tracker exists, create one with
     `{ userId, type: "weight", name: "Weight", enabled: true, sortOrder: 0,
       config: { unit: "kg" }, createdAt: now, updatedAt: now }` (mirror
     `useHealthSettings` create shape, `convex/health/weight.ts` `ensureTracker`
     defaults).
   - **Idempotency guard:** if `tracker.config?.goalWeight` is already a number
     and differs from `row.targetValue`, **skip** (count as `skipped`) rather
     than overwrite — a goal set through the newer local UI must win.
   - Build the merged config: `{ ...(tracker.config ?? {}), unit: "kg",
     goalWeight: row.targetValue, desiredLossRate: row.desiredRate }`.
   - `ctx.db.patch(tracker._id, { config, updatedAt: Date.now() })`.
   - `await bumpWatermark(ctx, row.userId)` so the client's watermark
     subscription fires a pull. (Set `updatedAt` because the pull uses
     `by_user_updatedAt` with `.gte(updatedAt, since)` — see
     `convex/sync/index.ts:1678`.)
   - Count as `migrated`.
3. Return `{ processed, migrated, skipped }`.

`getBackfillStatus` (internal query) — used for pre-run dry-run and
post-run verification:

- Return `{ trackerGoalsCount, weightGoals: [{ userId, trackerId, targetValue,
  desiredRate, hasConfigGoal }], hasConfigGoal: for each weight row whether the
  user's weight-tracker config already carries a matching goalWeight }`.

CLI invocation (mirror the `migrateToGoals.ts` convention):

```bash
# Dry-run / status on dev first:
npx convex run --deployment dev 'health/migrateTrackerGoals:getBackfillStatus'

# Run on dev (after adding dev test rows):
npx convex run --deployment dev 'health/migrateTrackerGoals:runBackfill' '{}'

# Then, after dev verification passes:
npx convex run --prod 'health/migrateTrackerGoals:getBackfillStatus'
npx convex run --prod 'health/migrateTrackerGoals:runBackfill' '{}'
```

Safety (per AGENTS.md): bare `npx convex run` targets dev; `--prod` is the only
prod escape hatch. Never deploy the deletion step in the same change.

## Field mapping table (trackerGoals → health_trackers.config)

| `trackerGoals` field | → `health_trackers.config` field | Notes |
|---|---|---|
| `targetValue` | `goalWeight` | the goal the dashboard progress bar targets |
| `desiredRate` | `desiredLossRate` | kg/week rate the ETA derivation uses |
| `unit` | `unit` | already `"kg"` on both rows; preserve existing |
| `startValue` | — | not read by `useHealthDashboard`/`useHealthSettings`; do not copy |
| `startDayKey` | — | not read; do not copy |
| `estimatedGoalDayKey` | — | re-derived at render from current weight + rate; do not copy |
| `active` | — | only rows with `active: true` are migrated |
| `trackerId` | resolve weight tracker | fallback: `by_user_type` lookup |

## Verification (before the deletion step)

1. **Dev:** seed 2 test rows mimicking prod (one per user shape) via `t.run` in
   the convex-test sandbox, run `runBackfill`, assert the weight-tracker config
   now carries `goalWeight`/`desiredLossRate` and the watermark row exists.
   This is the fail-before/pass-after test:
   - **fail-before:** seed a weight goal + a weight tracker with
     `config: { unit: "kg" }`; assert `config.goalWeight === undefined`.
   - **pass-after:** run `runBackfill`; assert `config.goalWeight ===
     targetValue`, `config.desiredLossRate === desiredRate`, existing keys
     preserved, watermark bumped, and re-running is a no-op (idempotent).
2. **Prod, post-run:** re-run the read-only inline query to confirm both users'
   weight-tracker configs now read:
   - `jx78…me1n`: `{ unit: "kg", goalWeight: 90, desiredLossRate: 0.7 }`
   - `jx7f…p4dq`: `{ unit: "kg", goalWeight: 48, desiredLossRate: 1 }`
3. **Derivation check (mentally / via a pure unit test):** feed the post-backfill
   config through `useHealthDashboard`'s derivation (lines 68-73, 199-226):
   - `goalWeight` = 90 / 48.
   - `differenceFromGoal` = `currentWeight - goalWeight`.
   - `progressPct` and `estimatedGoalDayKey` derive from the user's *latest
     weight event*, so they will recompute from current weight — they are not
     expected to byte-match the old `trackerGoals.estimatedGoalDayKey`
     (`2026-11-08` / `2026-10-18`). Confirm the dashboard renders a nonzero
     progress bar and a future ETA, i.e. the goal is live again.
4. Only after 1-3 pass on **both** prod rows, proceed to the separate deletion
   step (Step 3 above).

## Noticed but not fixed (flag for executor)

- `useHealthDashboard.ts:204` sets `startWeight = currentWeight`, which makes
  `progressPct` zero until history exists; `HealthDashboardSection` recomputes
  a better `startWeight` from history at render time (lines 207-210). The
  backfill cannot fix this hook quirk and should not try.
- The 2 prod rows were last written 2026-05-28; a user may have set a newer
  goal via the local settings UI since. The idempotency guard (skip when
  `config.goalWeight` already set and different) handles that — the backfill
  must **not** overwrite a newer local goal.
- `trackerGoals` rows in prod may belong to users with no finance categories;
  Pass C's `ensureDefaultCategory` behavior is irrelevant here because this
  backfill does not create categories.
- `health_trackers.config` is `v.any()` on Convex (schema line 353) and a JSON
  column locally — patching a nested object is safe; do not spread the old
  `trackerGoals.config` (`{note,color,icon}`) into the weight config (not read).
- The dev deployment has 1 extra row; backfill it identically so dev mirrors
  prod.

## Validation checklist

1. `npx convex codegen` after adding `convex/health/migrateTrackerGoals.ts`.
2. `npm run test -- --run convex/tests/health.trackerGoalsBackfill.test.ts`
   (new fail-before/pass-after test).
3. `npm run test` — record full counts; no new stable failures.
4. `npx tsc --noEmit`, `npm run lint`, `npm run check-domains`,
   `npm run check-sync`.
5. Run `getBackfillStatus` on dev and prod before running the backfill; re-run
   after and diff `hasConfigGoal`.
6. Run the backfill on dev, verify; then on prod, verify; do **not** touch the
   deletion step until both prod rows show `goalWeight`/`desiredLossRate`.
