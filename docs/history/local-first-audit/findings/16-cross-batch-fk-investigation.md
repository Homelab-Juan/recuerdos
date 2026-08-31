# Finding #16 — Cross-Batch Foreign-Key Remapping Gaps in the Sync Path

> **Status: Strategy 16-A implemented.** The persistent local `sync_id_map` +
> enqueue-time resolution described below landed in
> [`../fixes/24-cross-batch-fk-map.md`](../fixes/24-cross-batch-fk-map.md). This
> task is **prerequisite work** for docs 15 and 14 (per the cross-thread sequence
> in `../findings/14-server-derived-data-parity-investigation.md` §8): 15-A/15-B's
> loan → recurring → budget-rule → rate-period → transaction groups and 14-A's
> resolved-ID transaction service both depend on cross-batch children syncing
> cleanly. **Docs 15 and 14 are NOT started.** Strategies 16-B/C/D remain
> documented future options (16-D's `deferPush` ordering is noted as cheap
> complementary hardening in `../fixes/24-cross-batch-fk-map.md` §6).

This document investigates the deferred-debt item (doc 13 item 1, Phase 2e
follow-up) that `insertIdMap` in `convex/sync/index.ts` only remaps client
UUIDs → Convex `_id` for **same-batch** references. When a parent and its child
land in different push batches, the child's FK can carry a client UUID that no
longer resolves — and the failure mode is **silent** for tables whose insert
branch lacks a parent-existence check. No application code was changed by the
investigation itself (the fix is documented in
[`../fixes/24-cross-batch-fk-map.md`](../fixes/24-cross-batch-fk-map.md)).

**Headline:** `insertIdMap` is populated only from inserts accepted in the
*current* `applyChanges` invocation, and `SyncEngine` sends at most
`BATCH_SIZE = 50` pending rows per push. Any child row enqueued (a) in a
separate push from its parent, or (b) after the parent's round-trip wrote back
its `convex_id` but the child payload still carries the client UUID, fails FK
resolution. Three distinct behaviors follow, depending on the table's insert
branch:

1. **Loud rejection** — branches that `ctx.db.get` the parent and reject when
   missing (fitness exercises, finance transactions).
2. **Silent corruption** — branches that insert without verifying the parent
   exists (share_grants, finance split items, loan rate periods, amortization
   events, notifications). The row lands on Convex with a UUID in a FK column.
3. **Never-resolvable UUID** — the fitness text-PK tables where the child FK is
   built from the parent's *local* `id` (the client UUID), which stays the
   client UUID **forever** after the parent syncs because the write-back only
   patches `convex_id`, never `id`. These children can never be remapped even
   in a later batch.

## 1. The mechanisms that make this reachable

### 1.1 Push batching and per-batch `insertIdMap`

- `doPush` (`SyncEngine.ts:272-279`) selects `pending` queue rows with
  `.limit(BATCH_SIZE)` and no `ORDER BY`. `BATCH_SIZE = 50` (`SyncEngine.ts:63`).
- The whole batch is sent as one `applyChanges` call; `insertIdMap` is built
  only inside that one mutation (`sync/index.ts` — e.g. 281, 1066, 1578) and is
  discarded when it returns.
- `enqueueWrite` triggers a push immediately unless `deferPush` is set
  (`queue.ts:50-52`). So a repository call that inserts a parent and then a
  child usually lands both in one batch *only if* the parent enqueue does not
  already flush the queue first. `accountRepository.create` is the canonical
  safe pattern: both inserts use `deferPush: true` and a single manual
  `push()` afterwards (`accountRepository.ts:151, 203, 210`).
- If the parent's push already round-tripped before the child is enqueued, the
  child is pushed in a later batch where `insertIdMap` contains nothing for the
  parent UUID → unresolved.

### 1.2 Text-PK tables never lose the client UUID

For text-PK tables (`TEXT_ID_TABLES`, `SyncEngine.ts:13-33`), the local `id`
column IS the client UUID at insert time (`routineRepository.create` sets
`id: recordId`), and the insertIdMap write-back only does
`UPDATE <table> SET convex_id = ? WHERE convex_id = ?` (`SyncEngine.ts:387`),
explicitly skipping `idColumn === 'id'` tables (`SyncEngine.ts:375`) and never
rewriting the `id` PK for the others. `drizzleRowToRoutine` therefore returns
`id: row.id` — the client UUID — **for the lifetime of the row**
(`routineRepository.ts:12`). Any child that builds its FK from the parent's
`id` field is permanently keyed on a UUID the server will never see again.

## 2. Table-by-table current behavior

### 2.1 Fitness (all text-PK, `via_routines` pull strategy)

Reachability: `useRoutines.handleCreate` (useRoutines.ts:77) and
`handleAddExercise` (useRoutines.ts:91) both call repository methods that
enqueue and push. This is the single most common create flow in the app.

- **fitness_exercises** insert (`sync/index.ts:536-556`): `realRoutineId` is
  resolved from `insertIdMap`; if unresolved, `ctx.db.get("fitness_routines",
  uuid)` → not found → **rejected** (loud). Same for
  calendar_assignments/logs/notes (600-648+).
- **But the FK value is built from the local UUID forever**:
  `routineRepository.addExercise(routineId)` writes `routineId` into the
  payload and the local row (`routineRepository.ts:285-326`), and the hook
  passes `selectedRoutine.id` = the client UUID (useRoutines.ts:99). After the
  routine's push round-trips, its `convex_id` is the real `_id` but `id` is
  still the UUID → the next exercise/assignment/log pushed in a later batch is
  rejected, retried 3×, and parked as `conflict` (`SyncEngine.ts:335-349`).
- **Workout logs/notes** similarly use `exercise.id` (UUID) as `exerciseId`
  (`workoutRepository.ts:226, 276, 290, 323`) — same lifetime-UUID problem.
- Net: on a single device, the routine/exercise rows all carry the same UUID so
  reads work; but **cross-device, or after any device wipe/restore, these
  children can never be re-linked**, and the creating device's later
  add/assignment/log pushes are rejected.

### 2.2 Finance

- **finance_transactions** insert (287-300): resolves `accountId` from
  `insertIdMap`, then `requireOwnedItem`-style check rejects if unresolved →
  **loud**. Transactions are safe.
- **finance_recurring** insert (975-1010): resolves `accountId/categoryId/
  loanId/budgetRuleId/creditAccountId` from `insertIdMap` then inserts — **no
  parent-existence check**. A cross-batch recurring carrying a UUID
  account/loan is inserted silently → orphaned FK. **Silent.**
- **finance_loans** insert (1041-1066): resolves `accountId/recurringId` then
  inserts — no `ctx.db.get` for the account. **Silent.**
- **finance_loan_rate_periods** insert (1097-1114): resolves `loanId` then
  inserts — no loan-existence check. **Silent.**
- **finance_loan_amortization_events** insert (1145+): resolves
  `loanId/principalTransactionId/feeTransactionId` then inserts — no
  existence checks. **Silent.**
- **finance_split_items** insert (1478-1503): resolves `transactionId` then
  inserts — no parent check. **Silent.** (A split item whose parent
  transaction was created in an earlier batch is stored with a UUID
  `transactionId`.)
- **finance_notifications** insert (1523-1539): resolves `loanId` then inserts
  — no parent check. **Silent.**
- **share_grants** insert (1558-1581): resolves `resourceId` then inserts —
  no check that the resource exists. **Silent.** This is the worst case: a
  grant for a brand-new account/category/store pushed in a separate batch
  stores the client UUID as `resourceId`, and `hasResourceGrant` /
  `hasAnyAccountGrantFromOwner` (`transactionHelpers.ts:339-360`) will never
  match it → **share silently does not work** for that resource until it is
  recreated.

## 3. Concrete scenario trace (fitness, live)

1. `d-alba-phone` creates routine "Push day". `routineRepository.create`
   inserts `fitness_routines(id=UUID-r, convex_id=UUID-r)` and enqueues the
   insert; `enqueueWrite` fires a push. Batch 1 = routine insert.
2. `applyChanges` accepts it; `insertIdMap[UUID-r] = realRoutineId`; the
   write-back sets the local `convex_id = realRoutineId` (`SyncEngine.ts:386-389`).
   Local `id` stays `UUID-r`.
3. Alba taps "add exercise". `handleAddExercise(selectedRoutine.id)` →
   `addExercise(UUID-r)` → enqueues `fitness_exercises(routineId: UUID-r)`
   (routineRepository.ts:285-326). Batch 2 push.
4. `applyChanges` (batch 2) resolves `insertIdMap[UUID-r]` → absent (not in
   this batch) → `ctx.db.get("fitness_routines", UUID-r)` → `null` → the
   exercise is **rejected** (sync/index.ts:547-549). After 3 retries it is
   parked as `conflict`.
5. Result: the exercise exists on Alba's phone but never reaches Convex; every
   other device (and any future reinstall) never sees it.

The same trace holds for assigning the routine to a workout day
(`assignRoutine(dayKey, routineId)`), logging a set (`logSet(exerciseId)`), and
writing exercise notes.

## 4. Current mitigations and actual coverage

- **Phase 2e same-batch remapping** (fixes/06): the explicit `insertIdMap`
  lookups in every child branch fix the case where parent + child are in the
  *same* `applyChanges` batch. This covers parent/child pairs created in one
  repository call that fits under BATCH_SIZE and is not split by an
  intermediate push. It does not cover any separate-batch child.
- **`deferPush` + single manual push** (`accountRepository.create`,
  accountRepository.ts:146-210): the only production caller that guarantees
  parent-before-child in one batch. **No fitness or loan/recurring/split/
  grant path uses it.**
- **Loud rejection for validated branches**: transactions/exercises/assignments
  log `rejected` and retry — visible in `sync_queue` but not to the user.
- **`getChangesSinceImpl` `via_routines` pull strategy**: children are pulled
  under their parent routine, so once the parent syncs the *pulled* children
  arrive — but a rejected child was never written, so there is nothing to pull.
- **No persistent UUID→`_id` map anywhere**: neither a local table nor a
  server table records "client UUID X = Convex _id Y" beyond the transient
  `insertIdMap`. Doc 13's "no persistent map exists" statement is confirmed
  against current source.

## 5. Candidate fix strategies

### Strategy 16-A — Persistent local UUID→`_id` map, resolved at enqueue time

> **Status: implemented** in [`../fixes/24-cross-batch-fk-map.md`](../fixes/24-cross-batch-fk-map.md) — `sync_id_map` table + write-back for every accepted insert + `resolveFkField` at enqueue time across the enumerated child repositories. No change was needed to the server's per-batch `insertIdMap`, which remains the same-batch fast path.

Add a local `sync_id_map(clientUuid, convexId, tableName, syncedAt)` table,
written by the push write-back for every accepted insert (all tables, including
text-PK). Child repository methods resolve FK values through the map (look up
`parentId` → its current `convexId`) when building payloads instead of reusing
the parent's local `id`/`convexId`.

- Fixes the lifetime-UUID problem at its source: after a parent round-trips,
  the next child built in a later batch uses the real `_id`.
- Client-only change (schema + repo helpers + write-back). The server's
  `insertIdMap` stays for the same-batch fast path; the map backfills it.
- Small-to-medium, reversible, and testable with a deterministic two-batch
  push test.

### Strategy 16-B — Push-time FK re-resolution in `SyncEngine`

Before serializing a pending change, walk its FK columns (a per-table declared
set, e.g. `fitness_exercises.routineId`, `finance_split_items.transactionId`,
`share_grants.resourceId`) and rewrite any value that is a known client UUID to
the parent's current `convex_id` from the local `sync_id_map` (or from the
parent row's `convex_id` column). Keeps repository payloads as "logical" (client
UUIDs) and moves resolution to the sync layer.

- Centralizes FK resolution in one place instead of N repositories.
- Requires a FK-field registry and careful handling of tables where a UUID is
  legitimate (ownerId/granteeId, `share_grants`).
- Medium complexity; no schema change if the map from 16-A is used, or a
  lightweight query against existing `convex_id` columns if not.

### Strategy 16-C — Server-side tolerant resolution with a persistent map

On the server, when a child FK is not a real `_id` and not in the current
`insertIdMap`, look it up in a server table mapping client UUID → `_id`
maintained by `applyChanges` on every accepted insert. If found, patch the
payload and insert; if not, reject (loud) with a clear code so the client can
reorder.

- Fixes silent corruption and makes unresolved FKs loud.
- Adds a server table + index and a write on every accepted insert; widens the
  existing `insertIdMap` mechanics to be durable. Heavier than 16-A/B.
- Useful as a defense-in-depth layer, especially for `share_grants`, whose
  silent failure is the most damaging.

### Strategy 16-D — Enforce parent-first ordering and single-batch pushes

Standardize on the `accountRepository.create` pattern: every repository method
that creates a parent + children uses `deferPush: true` for all enqueues and
one manual `push()` at the end, and documents the ordering. Raise/remove
`BATCH_SIZE` splitting for such groups, or add an ordering guarantee
(`ORDER BY` + grouping) so a parent and its children never straddle a batch.

- Minimal, safe, and fixes the *same-session* reachability.
- Does NOT fix children created later (the fitness "add exercise to an
  already-synced routine" case) — those still carry the parent's local UUID. So
  it must be combined with 16-A or 16-B to close the lifetime-UUID path.

**Recommendation:** 16-A as the core fix (persistent local map + resolve at
enqueue time), 16-D to harden same-session batching, and 16-C server-side
rejection-vs-silence as a follow-up that turns today's silent share_grants/
split/rate-period corruption into loud failures (and, with a durable server
map, repairs them). 16-B is an alternative placement of 16-A's resolution
logic.

**Implemented so far:** 16-A (see
[`../fixes/24-cross-batch-fk-map.md`](../fixes/24-cross-batch-fk-map.md)). 16-D
is noted as cheap complementary hardening (`deferPush` on `routineRepository.create`
and the split-create flow) but is **not** implemented here; 16-B/16-C remain
future options.

## 6. Risk if left unfixed

- **Fitness is live-broken today** for the most common flows: adding an
  exercise to a routine, assigning a routine to a day, logging a set, or
  writing exercise notes on any routine created on the same device and already
  synced. These writes are rejected and parked; cross-device fitness data is
  silently incomplete.
- **Finance silent corruption** on any child row that is created in a separate
  push from its parent: recurring/loan/rate-period/amortization-event/split/
  notification rows can carry UUID FKs on the server. Reads that join on those
  FKs silently drop them; amortization and split expansion are the most likely
  consumers to misbehave.
- **share_grants** corruption means a share that appears to have been created
  locally (row exists) never grants access server-side. For accounts/categories
  created on the same device and immediately shared, this is reachable.

## 7. Interactions

- **Thread 15 (local lifecycle):** 15-A/15-B create parent+child groups (loan →
  recurring → budget rule → rate period → first-installment tx). If those are
  pushed in one batch, the existing `insertIdMap` handles them; if the batch
  splits or a later action touches them, 16-A is required for the children to
  link. Implementing 15 without 16 leaves the new lifecycle rows vulnerable to
  the exact silent FK failures 16 documents.
- **Thread 14 (server derived parity):** independent — but a sync-applied
  transaction whose `accountId` failed resolution (loud-rejected) produces no
  derived-side effect at all, which is consistent. No coupling.
- **findings/07 Phase 2e:** the same-batch remapping work is the foundation;
  16 extends it across batches. The fitness `via_routines` pull strategy and the
  `finance_loan_rate_periods`/`amortization_events` insert branches are the
  most directly affected.
- **findings/07 #7/#10:** a child that is accepted (same batch) can still be
  missed by another device via the cursor race (#7) or missing fan-out (#10).
  16 fixes *which* rows exist, not *when* devices learn about them.
