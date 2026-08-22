# Task 11 — `cycle_complete` counts (pushed / pulled / rejectedCount)

- Status: DONE
- Note: DONE — cycle_complete now carries { durationMs, pushed, pulled, rejectedCount } via module-scoped addCycleStat; tsc/lint clean, no new test failures

## Goal

Enrich the `cycle_complete` lifecycle event with per-cycle outcome counts —
`{ durationMs, pushed, pulled, rejectedCount }` — instead of today's
`{ durationMs }`-only payload, so a cycle's outcome is readable from a single
row without re-deriving it from `push_result`/`pull_page_fetched` rows.

## Preconditions

- 01-10 (DONE)

## Context

- `runSyncCycle` lives in `lib/sync/logger.ts:157-191`. It emits `cycle_start`,
  runs the wrapped fn, then emits `cycle_complete` with
  `data: { durationMs }` only (`lib/sync/logger.ts:173-178`). The design plan's
  event catalog specifies `cycle_complete` data as
  `{ durationMs, pushed, pulled, rejectedCount }`.
- The counts are only known inside `SyncEngine`, not the logger:
  - `doPush()` knows `result.accepted.length` / `result.rejected.length` after
    `provider.push` (the `push_result` event site, `lib/sync/SyncEngine.ts:343-347`).
  - `pull()` accumulates `totalPulled` across pages (`lib/sync/SyncEngine.ts:486,544`).
- **Design decision (do not re-derive):** use a **module-scoped per-cycle stats
  accumulator inside `logger.ts`**, exposed to the engine via one exported helper,
  and merged into `cycle_complete` data by `runSyncCycle`. Do NOT emit a separate
  `cycle_summary` event, and do NOT change `runSyncCycle`'s signature. Reasons:
  1. `runSyncCycle<T>(trigger, fn)` stays exactly as-is — zero churn at the three
     wrapped entry points (`sync()` / `push()` / `pullAll()`) and no change to the
     `fn` callback shape.
  2. Lifecycle events stay single-sourced in `runSyncCycle` (a separate
     `cycle_summary` would duplicate lifecycle emission and would miss the
     standalone `push()` ('enqueue') and `pullAll()` ('restore') cycles).
  3. It rides the same ambient-context mechanism already used for the cycle id
     (`currentCycleId`), so nesting semantics fall out for free.
- Nesting semantics that must hold:
  - `runSyncCycle` early-returns for nested calls (`lib/sync/logger.ts:161`) —
    a `push()` invoked inside `sync()`'s cycle must accumulate into the **outer**
    cycle's stats (no reset on the nested pass).
  - The `needsRepush` recursion (`lib/sync/SyncEngine.ts:285-302`) can run
    `doPush()` twice within one cycle — stats must accumulate additively (`+=`),
    never overwrite.
  - Stats reset when a NEW cycle begins, and are cleared in the `finally` block
    alongside `currentCycleId = null` (`lib/sync/logger.ts:188-190`).
- **`cycle_error` data must remain unchanged** — the error-propagation test
  asserts an exact match on `{ message: 'boom' }`
  (`lib/sync/SyncEngine.errorPropagation.test.ts:93`).
- Existing exact-match assertions on `cycle_complete` data in
  `lib/sync/logger.test.ts` will need updating for the new fields.
- PII rule: counts only — no payload values anywhere.

Suggested API shape (adjust names freely, keep the semantics):

```ts
export type CycleStatKey = 'pushed' | 'pulled' | 'rejectedCount'
export function addCycleStat(key: CycleStatKey, delta: number): void // +=, never throws
```

`cycle_complete` data becomes
`{ durationMs, pushed, pulled, rejectedCount }` — always include all three
count keys, defaulting to `0` when nothing was recorded (simpler for consumers
than omitted-when-zero).

## Steps

1. In `lib/sync/logger.ts`: add the module-scoped stats object + `addCycleStat`
   export; reset it when a new cycle begins in `runSyncCycle` (not on nested
   reuse); clear it in the `finally`; merge it into `cycle_complete`'s data.
   Keep the never-throw rule.
2. In `lib/sync/SyncEngine.ts` `doPush()`: after `provider.push` returns, call
   `addCycleStat('pushed', result.accepted.length)` and
   `addCycleStat('rejectedCount', result.rejected.length)` (next to the
   `push_result` event site).
3. In `lib/sync/SyncEngine.ts` `pull()`: after the page loop completes, call
   `addCycleStat('pulled', totalPulled)`.
4. Extend `lib/sync/logger.test.ts`:
   - stats recorded inside a cycle appear in that cycle's `cycle_complete` data;
   - stats reset between two consecutive cycles (no leakage);
   - a nested `runSyncCycle` accumulates into the outer cycle's stats;
   - `addCycleStat` never throws.
   Update any existing exact-match assertions on `cycle_complete` data.
5. (Recommended) Add one engine-level integration assertion reusing the
   fake-provider + `setSyncLogSink` harness from
   `lib/sync/SyncEngine.errorPropagation.test.ts`: a successful `sync()` with a
   fake provider returning known accepted/rejected/pull counts produces a
   `cycle_complete` row carrying those counts.

## Acceptance criteria

- `npx tsc --noEmit` adds no new errors vs the pre-existing baseline.
- `npm run test -- --run lib/sync/logger.test.ts` passes (with updated assertions).
- `npm run test -- --run lib/sync/SyncEngine.errorPropagation.test.ts` passes
  **unmodified** (proves `cycle_error` data is untouched).
- `npm run lint` passes; `npm run test` shows no new stable failures vs baseline.
- `cycle_complete` data contains `durationMs`, `pushed`, `pulled`,
  `rejectedCount` (numbers, `0` defaults).
- `runSyncCycle`'s public signature is unchanged.
- No payload values in any new logged data — counts only.
