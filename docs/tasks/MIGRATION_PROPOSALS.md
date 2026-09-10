# Migration Proposals — Schema / Data-Risk Bugs

Status: IMPLEMENTED on branch `fix/migration-proposals-batch-2` (approved by Juan; detection
confirmed zero duplicate groups locally and server-wide, so no dedup/backfill was needed —
constraint + upsert logic landed directly).
- Proposal 1 (fitness): commit `585cf135`.
- Proposal 2 (health): see commit on this branch after `585cf135`.
Original proposal text below is kept for context.

Source: `docs/architecture/CRITICAL_FINDINGS.md` lines 11-12 and the section-6 entries in
`docs/architecture/fitness.md` (Q10) and `docs/architecture/health.md` (Q6).

---

## Proposal 1 — Fitness: enforce uniqueness on calendar assignment `(userId, dayKey)`

### Current state (verified against source)
- Local: `fitness_calendar_assignments` (`lib/db/schema/fitness.ts:30-39`) has no unique index; `assignRoutine`
  is app-layer get-then-write (`lib/repositories/fitness/workoutRepository.ts:121-129`), and readers use
  `.get()` which picks arbitrarily among duplicates (`workoutRepository.ts:94-103`).
- Server: `fitness_calendar_assignments` has a non-unique `by_user_day` index (`convex/schema.ts:269-277`);
  `applyChanges` inserts blindly, and `convex/schema.ts:151-154` explicitly documents that Convex has no
  declarative uniqueness — the comment claims get-then-insert "is equivalent", which is false under
  concurrent cross-device writes (the documented race: two devices assigning different routines to the same
  day create duplicate rows; last-writer-wins is defined nowhere).

### Proposed change
1. **Local (SQLite/Drizzle):** add a `UNIQUE(user_id, day_key)` constraint on `fitness_calendar_assignments`
   via a Drizzle migration, and convert `assignRoutine` to an atomic upsert
   (`INSERT ... ON CONFLICT(user_id, day_key) DO UPDATE`) instead of get-then-write, keeping the existing
   `enqueueWrite` semantics (update path enqueues `update`, insert path enqueues `insert`).
2. **Server (Convex):** Convex cannot declare uniqueness, so enforce it in the `applyChanges`
   `fitness_calendar_assignments` insert branch: indexed lookup on `by_user_day` + update-instead-of-insert
   when a row already exists (same pattern the local upsert will use). Optionally extract a shared
   `upsertCalendarAssignment` helper if a standalone `assignRoutine` mutation exists alongside the sync path
   (to be confirmed before implementing — the schema comment references an "assignRoutine mutation" that
   needs locating).
3. **Conflict rule to define:** last-writer-wins on `updatedAt` (server timestamp, already forced on accept),
   so concurrent assigns converge instead of duplicating.

### Detecting and handling existing duplicates before adding the constraint
- **Detection (read-only, safe to run anytime):** local — `SELECT user_id, day_key, COUNT(*) ... GROUP BY
  user_id, day_key HAVING COUNT(*) > 1`; server — paginated scan or aggregate query over
  `fitness_calendar_assignments` grouped by `(userId, dayKey)` reporting groups with >1 row.
- **Dedup rule (needs Juan's sign-off):** per `(userId, dayKey)` group, keep the row with the greatest
  `updatedAt` (ties: greatest `_creationTime` / `createdAt`), delete the rest locally AND enqueue deletes
  (or server-side delete) so tombstones propagate; verify `getAssignmentForDay` returns the survivor.
- **Order of operations:** 1) run detection; 2) review duplicate count with Juan; 3) backfill dedup;
  4) re-run detection to zero; 5) land the unique constraint + upsert change. The constraint migration will
  fail if any duplicates remain, so steps 1-4 are prerequisites, not optional.

### Rollback plan
- Local migration rollback: standard Drizzle down-migration dropping the unique index (data itself is
  preserved; worst case is a return to get-then-write duplicates).
- Server change rollback: revert the `applyChanges` branch to blind insert (deploy previous Convex
  deployment). No data loss on revert — only the duplicate race reopens.
- If the constraint migration fails mid-deploy due to residual duplicates: abort, keep old code path,
  re-run detection, finish dedup, retry.

### Backfill risk guess: LOW-MEDIUM
Duplicates require concurrent same-day assigns from two devices, a narrow window; expected count is small
(possibly zero). Dedup rule is last-writer-wins on `updatedAt`, which matches user intent in almost all
cases, but any deleted duplicate row is unrecoverable after tombstone propagation — hence the
detect-review-then-dedup ordering. No encryption or cross-table FK complications (assignments reference
routines by id but nothing references an assignment).

---

## Proposal 2 — Health: prevent duplicate same-type trackers from cross-device setup race

### Current state (verified against source)
- Local: `health_trackers` (`lib/db/schema/health.ts:3-17`) has no unique constraint; `by_user_type` is a
  non-unique index server-side (`convex/schema.ts:358-362`).
- Solo setup re-runs are safe (find-then-create/update, `useHealthSettings.ts:194-195`), but a cross-device
  offline-setup race can create two same-type trackers whose events then split across ids while every reader
  takes `trackers[0]` (`useHealthTimeline.ts:93-95`, deterministic only by `sortOrder` per
  `trackerRepository.ts:59-63`) and silently ignores the rest. There are five tracker types from the setup
  wizard, so the blast radius is per-type event splits (including weight/calorie config living on the tracker).

### Proposed change
1. **Local:** add `UNIQUE(user_id, type)` on `health_trackers` via Drizzle migration; make setup
   find-then-create tolerant of unique-violation (re-read on conflict) rather than assuming get-then-insert
   is atomic.
2. **Server:** same Convex limitation as Proposal 1 — enforce in the `applyChanges` `health_trackers`
   insert branch (lookup `by_user_type`, update-instead-of-insert on hit) and in any setup/ensure path that
   creates trackers (confirm `ensureTracker`/`ensureTrackerByType` in `convex/shared/trackerUtils.ts` behave
   the same way so ingestion cannot fork a second same-type tracker either).
3. **Reader hardening (no behavior change until approved):** keep `trackers[0]` semantics after dedup;
   optionally add a dev-only assertion/log when >1 same-type tracker is observed so a regression is noisy.

### Detecting and handling existing duplicates before adding the constraint
- **Detection (read-only):** local — `SELECT user_id, type, COUNT(*) ... GROUP BY user_id, type HAVING
  COUNT(*) > 1`; server — same grouping over `health_trackers` via `by_user_type`. For each duplicate
  group, also count `health_events`/`health_tracker_items` per `trackerId` to size the event-split repair.
- **Merge rule (needs Juan's sign-off — destructive choice):** per `(userId, type)` group, keep the tracker
  with the earliest `createdAt` (stable identity; ties: smallest id), then:
  - re-point all `health_events`/`health_tracker_items` from loser ids to the survivor (local updates +
    enqueued updates, or server-side patch — to be decided at implementation time);
  - merge `config` (survivor config wins key-by-key only for keys it lacks; explicit user-set goals on the
    survivor are never overwritten — cf. the ingestion config-wipe fix on this branch);
  - delete loser trackers with tombstone propagation so all devices converge.
- **Order of operations:** 1) detection + per-group event counts; 2) Juan reviews groups (event re-pointing
  is the risky step — a wrong merge scrambles history); 3) merge events, merge config, delete losers;
  4) re-run detection to zero; 5) land constraint + upsert enforcement.

### Rollback plan
- Constraint/index rollback: down-migration dropping the unique index; server branch revert to blind insert.
- The event re-pointing step is the only hard-to-undo part: mitigate by exporting the affected
  `(trackerId, eventIds)` mapping before the merge (a simple JSON dump, no new infra) so a bad merge can be
  re-pointed back. Tracker deletes propagate as tombstones — a mistaken loser-delete requires re-creating
  the tracker row and re-pointing events again, which the mapping dump makes possible but manual.
- If detection shows zero (or trivially few) duplicates, the safe path is: dedup first, then land the
  constraint with an empty backfill — rollback then reduces to the index revert.

### Backfill risk guess: MEDIUM (higher than Proposal 1)
The constraint itself is cheap; the risk is all in the event merge. Re-pointing events across trackers
rewrites history rows on every device via sync, and a wrong survivor/config-merge choice silently moves
user health data (weight/calorie series, injection cycles) under a different tracker id. Likelihood of
duplicates existing is low (requires cross-device offline setup race), but impact per group is high, so this
proposal needs per-group review before any write. If detection finds zero duplicates, risk drops to LOW and
the change is constraint-plus-upsert only.
