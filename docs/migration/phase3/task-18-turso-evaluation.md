# Task 18 — Turso evaluation (planning document only)

## Goal
Produce `docs/migration/phase3/turso-evaluation.md` that records the
decision path for migrating from Convex as the sync transport to Turso
(libSQL) as a self-hosted replica. This task is documentation only — no
code is written.

## Context
- Phase 3 makes Convex optional from the application code's perspective:
  the `SyncProvider` interface in `lib/sync/SyncProvider.ts` allows the
  provider to be swapped.
- Turso (https://turso.tech) is a hosted libSQL service that runs SQLite
  with replication to edge nodes.
- Convex Auth remains in place for Phase 3. Turso migration is NOT
  planned for Phase 3 (per the Block F specification, it may be
  deferred or rejected).

The document must give the next migration phase enough information
to:

1. Choose whether to proceed with Turso.
2. Estimate the migration cost.
3. Decide what auth provider to use if Convex is fully removed.
4. Decide whether the cloud store keeps the encrypted-payload invariant
   (recommended: yes — Turso stores ciphertext).

## Invariants
- No code in this task.
- The document is markdown, in English, no jargon left undefined.
- It is written under `docs/migration/phase3/turso-evaluation.md` so a
  later phase can pick it up.

## Steps

**Step 1:** Create `docs/migration/phase3/turso-evaluation.md` with the
following structure and representative content:

```markdown
# Turso evaluation

## Purpose

Phase 3 makes the sync transport replaceable via the `SyncProvider`
interface in `lib/sync/SyncProvider.ts`. This document records the
decision path for migrating from Convex to Turso (libSQL) as the cloud
replica.

This work is **not** in Phase 3 scope. The Phase 3 implementation here
is documentation only.

## Turso free-tier limits (as of 2026-07)

- Storage: 5 GB total per database.
- Reads: 500 GB rows per month.
- Writes: 100 GB rows per month.
- Database count: 500.
- Replicas per database: up to 3 (free tier); 10 (paid).

Source: https://turso.tech/docs (verify at migration time).

## Expected sync volume

Recuerdos is a single-user app. Aggregate server-side volume assuming
12 months of use:

- `finance_transactions`: ~10 rows/day × 365 = 3,650 rows/year.
  Average row size: ~300 bytes. Total: ~1 MB.
- `finance_accounts`, `categories`, `stores`, `loans`, `recurring`,
  `budgets`, `budget_rules`, `goals`, `savings`: a few hundred rows
  total. < 1 MB.
- `fitness_routines`, `exercises`, `workout_logs`, `calendar_assignments`:
  ~1,000 rows/year. ~1 MB.
- `health_events`, `health_tracker_items`, `health_trackers`: ~5,000
  rows/year. ~5 MB.
- `share_grants`, `social_friendships`: a couple dozen rows.
- `monthly_summaries`, `loan_amortization_events`: hundreds per year.

Total annual volume well under 100 MB. Well within Turso free tier for
a single-user lifetime.

If the app were multi-tenant (it is not), the per-user volumes multiply.
A 1,000-user deployment would exceed the free read tier in a heavy-use
month. The decision is still "stay on free tier for personal use".

## Schema migration path

The local SQLite schema in `lib/db/schema/*` is the source of truth. Turso
uses libSQL which is wire-compatible with SQLite.

The migration plan is:

1. Mirror the Drizzle schema 1:1 into a Turso database (use
   `drizzle-kit push` against the Turso URL).
2. Replace `lib/sync/providers/ConvexSyncProvider.ts` with
   `lib/sync/providers/TursoSyncProvider.ts`. The provider implements
   the same `SyncProvider` interface.
3. `push(changes)` becomes a transactional batched insert into Turso.
4. `pull(since, cursor)` becomes a query with `WHERE _creationTime > since`
   ordered by `_creationTime` with cursor pagination.
5. The encryption envelope format (Task 12+) is unchanged. Turso stores
   ciphertext as `TEXT`.

The schema is **already** in SQLite. The only adjustments likely needed
when migrating to Turso are:

- Drizzle-generated `_creationTime` defaults to a BIGINT (ms epoch) —
  Turso's `INTEGER` is 64-bit signed, which is fine.
- `convex_shadow` column (the `convexId` on every domain table) becomes
  vestigial and can be renamed `cloud_id` via a forward-only migration
  in Phase 4. Phase 3 keeps `convexId` for compatibility.

## Changes if `ConvexSyncProvider` is replaced by `TursoSyncProvider`

Application code path:

- `useSyncEngine` no longer instantiates `ConvexSyncProvider`. A
  config flag (e.g. `EXPO_PUBLIC_SYNC_PROVIDER=turso|convex`) selects
  which class to instantiate.
- `convexClient` (`lib/convex/client.ts`) becomes a no-op inside Turso
  mode. Auth still uses Convex Auth if it remains the auth provider,
  but the sync transport no longer talks to Convex for sync.
- `convex/sync/index.ts` is no longer used by the Turso path. The file
  remains in the repo for Convex-mode builds.

## Auth: what replaces Convex Auth if Convex is fully removed?

Two options:

1. **Keep Convex Auth** for identity, use Turso only for storage. The
   Convex backend remains a thin proxy (just user lookup + OAuth
   callbacks) while sync traffic goes to Turso. Cost: still pay Convex;
   minimal code change.

2. **Self-host auth.** Replace Convex Auth with one of:
   - **Clerk** — easy integration; paid above 10k MAU.
   - **Supabase Auth** — Postgres-backed; OK if Phase 4 considers a
     Postgres + Turso combo.
   - **Self-hosted Auth.js / NextAuth** with a Turso DB backing the
     user table. Free, more work, fewer third-party dependencies.

   Auth migration is **out of scope** for Phase 3. Recorded as Phase 4+
   candidate here.

## Recommendation

**Defer Turso migration to a Phase 4 evaluation.** Reasons:

1. The single-user app volume is well within Convex free tier (in fact
   within Turso free tier as well). Cost is not a driver.
2. Convex Auth keeps the user model simple. Replacing it requires a
   self-hosted alternative and adds operational burden.
3. Phase 3 already removes the architectural lock-in (Convex is now
   the sync transport only).
4. The biggest blocker for self-hosting is **encryption key
   distribution**: encrypting payloads (Phase 3 Block D) is designed
   assuming a stable, durable per-user key derivable across devices.
   With Convex Auth as the source of `userId`, derivation works. With
   self-hosted auth it would also work, but multi-device ciphertext
   portability becomes the project's most fragile contract.

Trigger conditions for revisiting Turso migration:

- Convex pricing or reliability becomes a problem.
- A second user (multi-user mode) is needed, where per-user quotas and
  cross-region latency matter.
- The encryption key lifecycle matters more (e.g. end-to-end encryption
  with a user-remembered passphrase is desired).

## Decision

**Recommended**: stay on Convex for Phase 4, revisit Turso in Phase 5
when a second product-led reason emerges. The Phase 3 deliverables
already produce a codebase that is structurally cloud-agnostic; the
provider swap is a localized change to `lib/sync/providers/`.

## Action items for Phase 4+

1. Add a Turso adapter skeleton (interface-compatible) but don't
   activate it.
2. Define the auth-providers-v2 abstraction if self-hosted auth ever
   becomes a real option.
3. Catalogue the existing cloud-side data (currently in Convex) so a
   one-time migration can be staged.
```

**Step 2:** Commit the document only:

```bash
git add docs/migration/phase3/turso-evaluation.md
git commit -m "phase 3: task-18 — Turso evaluation document"
```

## Files to create
- `docs/migration/phase3/turso-evaluation.md`

## Acceptance criteria
- The doc exists and answers the five product-shape questions in the
  Block F prompt:
  1. Free-tier vs expected sync volume.
  2. Schema migration path.
  3. What changes in `ConvexSyncProvider` if replaced by `TursoSyncProvider`.
  4. Auth: what replaces Convex Auth if Convex is fully removed.
  5. Recommendation: migrate Turso in Phase 4, or stay on Convex.
- The recommendation is one of: "migrate in Phase 4" or "stay on Convex".
  Either is acceptable, but it must be explicit.
- It is markdown, in English, with no undefined acronyms.

## Notes for agent
- Update the "as of 2026-07" date if the current date is materially
  later. The Turso free tier numbers fluctuate.
- Do **not** link to marketing copy; cite the documented free-tier page
  only.
- Avoid embedding code in this document — keep it to schema, costs, and
  decisions. The actual `TursoSyncProvider.ts` skeleton is a Phase 4
  task, not this one.
- If asked to do the Turso migration in Phase 3, push back. The Phase 3
  spec explicitly defers it.
