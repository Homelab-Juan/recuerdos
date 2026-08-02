# Fix 24 — Strategy 16-A: Persistent Client-UUID → Convex `_id` Map (Cross-Batch FK Resolution)

Implements Strategy 16-A from
[`../findings/16-cross-batch-fk-investigation.md`](../findings/16-cross-batch-fk-investigation.md):
a persistent local `sync_id_map(clientUuid, convexId, tableName, syncedAt)` written
by the sync-engine push write-back for every accepted insert, plus enqueue-time FK
resolution in every repository method that builds a child row's FK from a parent's
local id. This is **phase 1 of the recommended 16 → 15 → 14 sequence** — it is
prerequisite work for `../findings/15-local-lifecycle-divergence-investigation.md`
and `../findings/14-server-derived-data-parity-investigation.md`, which are **not
started** here.

**Headline:** before this fix, `insertIdMap` in `convex/sync/index.ts` resolved
client UUIDs → Convex `_id` only for parents inserted in the *same* `applyChanges`
batch. Any child enqueued in a later push batch (or built after its parent already
round-tripped) carried a client UUID in an FK column the server could no longer
resolve, producing three failure modes (doc 16): loud rejection (fitness
exercises, finance transactions), silent corruption (share_grants, split items,
loan rate periods, amortization events, recurring, loans), and never-resolvable
UUIDs (fitness/health text-PK tables whose `id` column is never rewritten). After
this fix, every accepted insert records a durable mapping, and child repositories
resolve through it at enqueue time — converting the separate-batch failure into a
correct link while leaving the same-batch `insertIdMap` path untouched.

## 1. What was built

### 1.1 Schema: `sync_id_map` (`lib/db/schema/sync.ts`)

```ts
export const syncIdMap = sqliteTable(
  "sync_id_map",
  {
    clientUuid: text("client_uuid").primaryKey(),
    convexId: text("convex_id").notNull(),
    tableName: text("table_name").notNull(),
    syncedAt: integer("synced_at").notNull(),
  },
  (table) => ({
    byTableClient: index("sync_id_map_table_client_idx").on(table.tableName, table.clientUuid),
  }),
)
```

- `clientUuid` is the PK (client UUIDs are globally unique via `generateId()`).
- Index on `(tableName, clientUuid)` for the lookup used by `resolveFkField`.
- Migration `lib/db/migrations/0010_noisy_millenium_guard.sql` (generated with
  `npx drizzle-kit generate`, journal re-indexed in `lib/db/migrations/index.ts`),
  and the native bootstrap in `lib/db/migrate.ts` was updated with the same
  `CREATE TABLE`/`CREATE INDEX` so bootstrap and migration-derived schema stay
  aligned (pre-existing drift note for this class: doc 13 item 13).

### 1.2 Helper module: `lib/sync/syncIdMap.ts`

- `resolveFkField(tableName, value)` — looks up `(tableName, clientUuid=value)` in
  `sync_id_map`; returns the durable `convexId` when present, otherwise the input
  unchanged. The fallback is deliberate: an absent entry means the parent has not
  round-tripped yet (same-batch case, where the existing per-batch `insertIdMap`
  resolves it server-side) or the value is already a real Convex `_id`. The lookup
  is wrapped in `try/catch` and degrades to the raw value on any error — the map is
  a best-effort accelerator, and a failure must not make the child *worse* than the
  pre-map behavior.
- `recordIdMapping(tableName, clientUuid, convexId)` — best-effort insert into
  `sync_id_map` with `onConflictDoNothing` (idempotent; a UUID is never reused).
  A failure here logs a warning and must not break the push.

### 1.3 Write-back: `lib/sync/SyncEngine.ts`

In `doPush`, inside the existing `insertIdMap` write-back loop (the same place that
runs `UPDATE <table> SET convex_id = ? WHERE convex_id = ?`), every accepted insert
now also calls `recordIdMapping(row.tableName, clientUuid, convexId)` — for **every
table**, including text-PK tables where the local `id` column stays the client UUID
forever. This is the piece that makes the mapping durable across batches, unlike the
transient per-batch `insertIdMap`. The existing `convex_id` patch is unchanged.

### 1.4 Enqueue-time resolution (repositories)

Child repository methods resolve parent FKs through the map before building the
enqueued payload. Two distinct local-row strategies (see §4 for the mapper
reasoning):

- **Text-PK parents** (fitness, health): the parent's local `id` (the PK) is the
  client UUID and never changes, so the child's **local** FK keeps the raw value
  (local joins against the parent's UUID `id` keep working) and only the
  **enqueued payload** carries the resolved `convexId`.
- **Convex-ID-keyed parents** (finance): the parent's `convex_id` is rewritten to
  the real `_id` on round-trip, so the child's **local** FK and the payload both
  use the resolved `convexId` (keeping local joins consistent with the parent's
  patched `convex_id`).

## 2. Repository methods touched (enumerated via `rg`)

Every method that writes a child FK built from a parent's local id. `rg` was run
for `(routineId|exerciseId|loanId|transactionId|accountId|categoryId|resourceId|trackerId|parentId|recurringId|budgetRuleId|creditAccountId|savingId|toAccountId|parentAccountId|parentEventId) [:=] ...(parent).id` across `lib/repositories/` plus a manual pass over every `enqueueWrite({ operation: 'insert' ... })` site.

| Repository method | FK field(s) resolved | Parent table(s) | Local row |
| --- | --- | --- | --- |
| `fitness/routineRepository.create` | exercise `routineId` | `fitness_routines` | payload only (no-op while parent unsynced) |
| `fitness/routineRepository.addExercise` | `routineId` | `fitness_routines` | payload only |
| `fitness/workoutRepository.assignRoutine` | `routineId` (insert + update) | `fitness_routines` | payload only |
| `fitness/workoutRepository.logSet` | `exerciseId` (insert + update) | `fitness_exercises` | payload only |
| `fitness/workoutRepository.upsertNote` | `exerciseId` (insert + update) | `fitness_exercises` | payload only |
| `health/eventRepository.create` | `trackerId`, `parentEventId` | `health_trackers`, `health_events` | payload only |
| `finance/recurringRepository.create` | `accountId`, `categoryId`, `loanId`, `budgetRuleId`, `creditAccountId` | `finance_accounts`, `finance_categories`, `finance_loans`, `finance_budget_rules`, `finance_accounts` | local + payload |
| `finance/recurringRepository.update` | same FK set on the payload | same | payload only (protects BudgetSwitcher create-and-link) |
| `finance/loanRepository.create` | `accountId` | `finance_accounts` | local + payload |
| `finance/loanRepository.addRatePeriod` | `loanId` | `finance_loans` | local + payload |
| `finance/loanRepository.createAmortizationEvent` | `loanId`, `principalTransactionId`, `feeTransactionId` | `finance_loans`, `finance_transactions` | local + payload |
| `finance/splitRepository.create` | `transactionId`, `categoryId`, `savingId` | `finance_transactions`, `finance_categories`, `finance_savings` | local + payload |
| `finance/grantRepository.createGrant` | `resourceId` (per `resourceType`) | `finance_accounts` / `finance_categories` / `finance_stores` / `finance_budgets` | local + payload |
| `finance/transactionRepository.create` | `accountId`, `categoryId`, `toAccountId`, `loanId`, `savingId`, `recurringId`, `storeId`, `creditCardPaymentCreditAccountId` | `finance_accounts`, `finance_categories`, `finance_loans`, `finance_savings`, `finance_recurring`, `finance_stores` | local + payload |
| `finance/categoryRepository.create` | `parentId`, `parentIds[]` | `finance_categories` | local + payload |
| `finance/budgetRuleRepository.create` | `budgetId`, `categoryId`, `goalId` | `finance_budgets`, `finance_categories`, `finance_goals` | local + payload |
| `finance/goalRepository.create` | `categoryId` | `finance_categories` | local + payload |
| `finance/userPreferencesRepository.set` | `value` when `key === "activeBudgetId"` | `finance_budgets` | local + payload |

## 3. Audited but deliberately NOT changed

| Method / area | Why no change |
| --- | --- |
| `finance/loanNotificationRepository` | No insert producer (doc 13 item 19): notifications are seeded server-side and pulled; the only local write is `dismiss` (an `update` that patches `dismissedAt`, no FK). The server-side `finance_notifications` insert remap stays defensive-only. |
| `health/trackerRepository.create` | Trackers are roots (no parent FK). |
| `finance/storeRepository.create`, `savingRepository.create`, `budgetRepository.create` | These entities have no parent FK (stores/savings are roots; a budget has no linked parent row). |
| `finance/billingCycleRepository` | Only local *updates* (cycle patches) with no fresh parent UUID; the cycle's own `creditAccountId` comes from an existing synced recurring row. |
| `accountRepository.create` | Already the 16-D canonical pattern (`deferPush: true` + single manual `push()`): parent account + initial-balance tx land in one batch, so `insertIdMap` resolves `accountId`. Resolution here would be a no-op (parent never round-trips before the tx enqueues). |
| `transactionRepository.update` / other `update` paths | The update payloads carry FK values sourced from list reads (which return the parent's current `convex_id`), not freshly-created-returned UUIDs. The one fresh-UUID-on-update case — the BudgetSwitcher linking a just-created rule — is covered by the `recurringRepository.update` resolution above. A full update-path sweep is possible but would add a map query to every hot update; noted as future hardening. |
| `convex/sync/index.ts` (server) | Strategy 16-A is a **client-side** fix. The server's per-batch `insertIdMap` remains the same-batch fast path and is intentionally unchanged. Strategies 16-B (push-time re-resolution in `SyncEngine`), 16-C (server-side durable map + tolerant resolution), and 16-D (parent-first ordering/`deferPush` batching) were **not** implemented — see §6. |

## 4. Fitness text-PK mapper audit (task step 4)

`drizzleRowToRoutine` (`routineRepository.ts:10-19`) returns `id: row.id` — the
client UUID — for the lifetime of the row, because for text-PK tables the local
`id` column is never rewritten by the write-back (only `convex_id` is patched).
This is **intentional and correct after the fix**, for local self-consistency:

- The routine/exercise rows and their children on the originating device are all
  keyed on the same client UUID (`fitnessRoutines.id == fitnessExercises.routineId`
  == the exercise refs' `exerciseId`), so all local reads and joins work.
- Cross-batch correctness is restored by **enqueue-time** resolution: a child built
  later reads the parent's *map* entry (`resolveFkField`) to obtain the real
  `convexId` for the payload, rather than reading the parent's `id` field directly.
- **Decision:** `id` should NOT be changed to `convex_id` in the mappers. Doing so
  would break the local join invariant above and would *still* be wrong for
  unsynced parents (where `convex_id` is still the UUID). The map-resolved value is
  the correct source for new child FKs; the mapper's `id` is the correct source for
  local identity. This matches doc 16 §1.2's "fine for local reads (self-consistent)".

The `workoutRepository` mappers (`drizzleRowToAssignment`/`ToLog`/`ToNote`) already
return `convexId ?? id` for the row's own `id` (a pulled/round-tripped child shows
its real `_id`), which is fine — the *payload* `exerciseId`/`routineId` is what
needs the map, and that is where resolution was added.

## 5. Testing (fail-before / pass-after)

New suite: **`lib/sync/syncIdMap.test.ts`** (10 tests). It builds an in-memory
Drizzle-like fake driver (shared stores across `getDb()` calls, `$client.runAsync`
for the write-back SQL, condition objects for `eq`/`and`/`inArray`/etc.) and
exercises the real repositories plus the real `SyncEngine.doPush` write-back.

**Fail-before:** with all lib changes stashed, all 10 tests fail (the map, the
write-back, and the resolution don't exist). **Pass-after:** 10/10.

| Test | Covers | Fail-before | Pass-after |
| --- | --- | --- | --- |
| `resolveFkField` returns raw when no entry | additive fallback | (no helper) | raw |
| `resolveFkField` returns convexId when entry exists (+ table-scoped) | map semantics | (no helper) | convexId |
| `recordIdMapping` idempotent per clientUuid | PK + onConflictDoNothing | (no helper) | 1 row |
| **SyncEngine.doPush writes a map entry for every accepted insert** — text-PK (`fitness_routines`) and convexId-keyed (`finance_accounts`) | the write-back (task requirement) | no map rows | both entries + `convex_id` patched + queue `synced` |
| **routine batch1/batch2 regression** (doc 16 §3): create+sync routine, then `addExercise` in a separate push | `fitness_exercises.routineId` | payload `routineId` = client UUID (server would reject) | payload `routineId` = `convex-routine`; local row keeps UUID |
| `assignRoutine` + `logSet` + `upsertNote` resolve their parent FK once the parent round-tripped | assignment/log/note FK resolution | UUIDs | `convex-routine` / `convex-exercise` |
| **`recurringRepository.create` resolves accountId** (two-batch) | silent-corruption case #1 | UUID | `convex-account` (local + payload) |
| **`loanRepository.addRatePeriod` resolves loanId** (two-batch) | silent-corruption case #2 | UUID | `convex-loan` (local + payload) |
| **`grantRepository.createGrant` resolves resourceId** (two-batch) | the worst silent case | UUID | `convex-account` (local + payload) |
| **same-batch regression**: no map entry → payload keeps the client UUID | map is additive, not a replacement (task requirement) | — | payload `routineId` = client UUID, exactly as the Phase 2e same-batch `insertIdMap` path expects |

Same-batch server behavior is additionally guarded by the existing integration
suites `convex/tests/sync.fitnessFkRemap.test.ts` and
`convex/tests/sync.financeSplitsGoalsGrantsFkRemap.test.ts`, which still pass
unchanged.

## 6. Noticed but not fixed — 16-D opportunity

The task asked to flag (not implement) cheap 16-D hardening. Two call sites are
clear candidates for the `accountRepository.create` pattern (`deferPush: true` on
every enqueue + one manual `getSyncEngine()?.push()` at the end):

1. **`routineRepository.create`** — enqueues the routine insert, then one
   `fitness_exercises` insert per attached exercise, with **no** `deferPush`.
   `enqueueWrite` fires a push on the routine enqueue; if that push completes
   before the exercise enqueues, the exercise lands in a second batch with a
   routineId that this fix now resolves correctly (via the map). With 16-D, the
   whole group would land in one batch instead. The map already makes it correct;
   16-D would just make it cheaper (one round-trip instead of two).
2. **`useSplitTransaction.createTransactionAndSplit`** (not a repository, but the
   same shape) — creates the transaction (whose enqueue fires an immediate push)
   then the split items. A 16-D style defer would guarantee the split items share
   the parent's batch; without it, the map fixes the case where the parent
   round-trips first, and the residual "both still unsynced, split across batches"
   window relies on the parent landing in the same batch as the items.

These are deliberately left as future work (Strategy 16-D is not part of this
phase); the map makes every reachable case at least as correct as before, and most
cases fully correct.

## 7. Interactions with Phase A / Phase B (doc 16 §7)

- **Phase A (cursor overlap / empty-page retry):** the map is written only by
  `SyncEngine.doPush` and read only by `resolveFkField`. It is never touched by
  `pull()`/`applyPulledRecords()` or `lastPulledAt`, so the overlap-window and
  same-cursor retry logic is unaffected. Verified by the unchanged
  `SyncEngine.cursor.test.ts` / `SyncEngine.pagination.test.ts` suites.
- **Phase B (watermark fan-out):** the map is purely client-side. No Convex file
  was changed, so `bumpWatermarksForResource`, `bumpWatermark`, and the
  `granteeWatermarkIds` set are untouched. A grant pushed with a resolved
  `resourceId` still bumps the grantee watermark exactly as before.
- **`prune.ts`:** only touches `sync_queue`; the map is never pruned (entries are
  append-only and idempotent — a UUID is never reused, so stale entries are
  harmless).

## 8. Validation

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | **44 errors — identical to the documented pre-existing baseline** (fixes/22 lists 44). Zero new errors; the only delta vs a stashed baseline was a stale baseline error referencing the (previously nonexistent) `syncIdMap` export, which this phase resolves. |
| `npm run test` | **1122 passed, 6 failed** — the 6 are exactly the documented stable baseline (`finance.loanMath`, `transactionTime`, `useRecurringStatus` ×3, `LoanDetailScreen`), confirmed identical on a stashed baseline. No new stable failures, no flakes observed. 10 new tests added (all pass). |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-domains` | pass |
| `npm run check-sync` | pass |
| `npx convex codegen` | not required — no `convex/` file changed |

## 9. Closing note

Strategy 16-A is **implemented**: a durable client-UUID → Convex `_id` map now
exists on-device, is written for every accepted insert (text-PK and convexId-keyed
alike), and every child-FK repository method resolves through it at enqueue time.
The separate-batch failure modes from doc 16 (loud rejection, silent corruption,
never-resolvable UUIDs) are fixed at their source for the enumerated methods, while
the same-batch `insertIdMap` path is untouched. Strategies 16-B/C/D remain
documented future options (16-D noted as cheap complementary hardening in §6).

This is **prerequisite work** for docs 15 and 14: 15-A/15-B will build
loan → recurring → budget-rule → rate-period → transaction groups, and 14-A will
run a transaction service on resolved IDs — both now safe to land on a sync path
that no longer drops or corrupts cross-batch children. **Neither doc 15 nor doc 14
is implemented in this phase.**
