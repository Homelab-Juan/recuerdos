# Duplicate Detection Results — Batch 2 (fitness calendar, health trackers)

Status: **DETECTION ONLY. NOTHING HAS BEEN DEDUPED, MERGED, DELETED, OR MIGRATED.**
No unique constraint, no upsert rewrite, no backfill. Per the task rules, any
proposal with ≥1 possible duplicate group stops here for Juan's review.

Branch: `fix/migration-proposals-batch-2` (from `master` at `694f8110`). Not merged, not pushed.
Proposal source: `docs/tasks/MIGRATION_PROPOSALS.md`.

---

## Detection status (honest counts)

No device database or Convex deployment was reachable from this environment:

- **Local SQLite:** the app DBs live on-device (`bitacora.db`; `expo-sqlite` on
  native, wa-sqlite/OPFS on web). No `bitacora.db` exists in the repo or on this
  machine, so the local queries could not be run against real data. **Local
  duplicate count: UNKNOWN** (repo contains no DB file to scan).
- **Convex:** `.env.local` (dev deployment admin credentials) is not readable in
  this environment, so `npx convex run` could not execute against dev or prod.
  **Server duplicate count: UNKNOWN.**

Therefore **STEP 2's branch decision (zero → implement vs ≥1 → stop) could not
be made from real data for either proposal.** Per the task's own risk ordering,
both proposals stop here for review instead of implementing constraint/upsert
changes gated on an unverified "zero duplicates" assumption.

What WAS delivered and executed (evidence below):

1. `scripts/detect-duplicates-local.mjs` — read-only detector for any local
   SQLite DB file, covering both proposals (health groups include per-tracker
   `health_events` / `health_tracker_items` counts).
2. `convex/sync/detectDuplicates.ts` — two read-only, auth-scoped Convex
   queries implementing the server-side detection for both proposals.
3. Executed tests for both (9 tests passing).

## How to get the raw counts (all read-only)

### Local (per device, per proposal-1 rows and proposal-2 rows)

Native device DB, or any `bitacora.db` copy, scanned by:

```bash
node --experimental-sqlite --no-warnings scripts/detect-duplicates-local.mjs /path/to/bitacora.db
# JSON to stdout; stderr prints one summary line per file:
#   bitacora.db: fitness duplicate groups=0 (rows=0), health duplicate groups=0 (rows=0)
```

Read-only contract: opened with `mode=ro` (WAL sidecars still readable), only
SELECT/GROUP BY, nothing written. Or run the raw SQL from the proposals:

```sql
-- Proposal 1 (fitness)
SELECT user_id, day_key, COUNT(*) FROM fitness_calendar_assignments
GROUP BY user_id, day_key HAVING COUNT(*) > 1;

-- Proposal 2 (health)
SELECT user_id, type, COUNT(*) FROM health_trackers
GROUP BY user_id, type HAVING COUNT(*) > 1;
```

### Convex (dev and prod, per proposal)

The detection functions ship in this branch as `internalQuery`s with no auth
check (migrations-module pattern), scanning across ALL users. They need a code
push to the target deployment to run via the CLI (read-only; nothing is
mutated by running them):

```bash
# On this branch, against the chosen deployment (defaults read .env.local):
npx convex run sync/detectDuplicates:detectFitnessCalendarAssignmentDuplicates '{}'
npx convex run sync/detectDuplicates:detectHealthTrackerDuplicates '{}'
```

Alternative that requires NO code push (works from master, run from any
machine with credentials) — paste the function bodies from
`convex/sync/detectDuplicates.ts` into `npx convex run`-able scratch queries or
execute the equivalent indexed scans from the dashboard:

```ts
// Proposal 1 equivalent (fitness_calendar_assignments): group by (userId, dayKey), keep >1.
// Proposal 2 equivalent (health_trackers): group by (userId, type), keep >1;
//   count health_events / health_tracker_items per trackerId in each group.
```

## Survivor proposals (PROPOSAL ONLY — NOT EXECUTED, needs sign-off)

These are the rules from `docs/tasks/MIGRATION_PROPOSALS.md`, restated with the
exact fields the detection output provides, so Juan can approve per group:

- **Proposal 1 (fitness calendar):** per `(userId, dayKey)` group, keep the row
  with the greatest `updatedAt` (ties: greatest `_creationTime`, then greatest
  id for determinism). The query output marks `proposedSurvivorId` per group.
- **Proposal 2 (health trackers):** per `(userId, type)` group, keep the
  tracker with the earliest `createdAt` (ties: smallest id). Server-side,
  `health_trackers` has no `createdAt` column; the detection query approximates
  with `min(_creationTime, updatedAt)` and reports `proposedCreatedAt` per row.
  The merge (event/item re-pointing + config merge + loser tombstone) is the
  destructive part — per-group review of the event counts is required before
  any write, and the `(trackerId → eventIds)` mapping export from the proposal's
  rollback plan should be produced before any merge runs.

## Executed verification (this branch)

- `npx vitest run convex/tests/sync.detectDuplicates.test.ts` →
  **6/6 passed** (convex-test; duplicate group detection for both proposals,
  survivor proposal correctness, cross-user scoping, auth required, and a
  read-only proof that a full detection run changes nothing).
- `npx vitest run scripts/detect-duplicates-local.test.ts` →
  **3/3 passed** (spawns the CLI via node:sqlite against seeded file-backed
  fixture DBs built from the production DDL; verifies clean DB → 0 groups and
  duplicate DB → exact groups, exact row fields, and per-tracker event/item
  counts).
- `npx convex codegen` → exit 0, `_generated` refreshed, no errors.
- Convex typecheck: `tsc --noEmit` over `convex/` → no errors.

## Next steps (gated on Juan)

1. Run the local detector on a real `bitacora.db` and the two Convex queries on
   dev and prod; record the raw group lists here.
2. If both proposals show zero groups → re-open this branch and implement the
   constraint + upsert changes from `MIGRATION_PROPOSALS.md` with tests.
3. If any group exists → review the per-group survivor proposals above, then a
   separate approved dedup migration before any constraint work.
