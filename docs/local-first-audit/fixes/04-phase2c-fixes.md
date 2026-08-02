# Phase 2c Fixes — Sync Engine

Phase 2c implemented exactly three of the confirmed bugs from
`../findings/01-sync-engine-findings.md`: **Finding #2** (`finance_monthly_summaries` delete
branch building an invalid delete query on an undefined `convexId`),
**Finding #8** (shared-child omission for loan rate periods / amortization
events and split items), and **Finding #6** (pulled payloads carrying a
server-side `deletedAt` field). No other code was touched. Each fix is a small,
independently revertable change; Fix 3 was investigated and confirmed harmless,
so it shipped as a regression-guard test with **no code change**.

## Test Baseline (before any change)

- `npm run test`: **1418 passed, 11 failed** (the 11 are the pre-existing
  failures documented in `AGENTS.md`: `finance.dashboardQueries`,
  `finance.loans`, `LoanDetailScreen`, `useRecurringStatus`, `dashboardExclusion`,
  `transactionTime`, `finance.loanMath`).
- `npx tsc --noEmit`: **44 errors**, all in files unrelated to this task.
- `npm run lint`, `npm run check-sync`: pass.

---

## Fix 1 of 3 — `finance_monthly_summaries` delete branch uses undefined `convexId` (Finding #2)

### What changed

`lib/sync/SyncEngine.ts` — the generic delete branch of `applyPulledRecords`
(now `491-515`) gains a special case for `finance_monthly_summaries` matched by
table name, exactly like the existing insert/update special case (`513-523`,
`561-568`). Before the fix the branch unconditionally ran:

```ts
await db.delete(table).where(eq((table as any).convexId, convexId))
```

`finance_monthly_summaries` has **no `convex_id` column** (it is mapped by
`(userId, monthKey)` locally — `lib/sync/tableMap.ts:46-49` declares
`idColumn: "id"`, and `lib/db/schema/finance.ts:83-97` has no `convexId`). So
`table.convexId` is `undefined`, and `eq(undefined, convexId)` renders as a
`WHERE  = ?` clause — Drizzle maps an `undefined` chunk to an empty string
(`node_modules/drizzle-orm/sql/sql.js:90-92`), producing an invalid SQL
statement that throws a syntax error in SQLite.

The new branch mirrors the insert/update key lookup: it reads `userId` /
`monthKey` from the change payload and deletes with
`and(eq(table.userId, uid), eq(table.monthKey, mk))`. When the payload lacks
both (a tombstone delete arrives with an empty payload), the delete is skipped
instead of emitting the broken statement.

### Why

`finance_monthly_summaries` is simultaneously treated as a normal synced table,
a special `(userId, monthKey)` table in `SyncEngine`, and a derived local table
rebuilt by transaction triggers. The insert/update paths already had the special
key handling; delete matching remained generic and would break **if it were
ever hit**.

The `syncedAt` extra value in the upsert (`541-543`, `550-553`) is untouched —
it is harmless (Drizzle's SQLite dialect filters values against declared
columns; the finding already confirmed this) and this fix does not alter it.

### Does any path produce these deletes today?

**No.** Searched the whole repo for `finance_monthly_summaries` producers:

- No repository enqueues it (`triggers.ts` rebuilds the table locally via
  `db.delete(financeMonthlySummaries)` + insert — not through `sync_queue`).
- `convex/sync/index.ts:1303` explicitly has **no** `finance_monthly_summaries`
  `applyChanges` case ("client must NOT push").
- No `recordDeletion(...)` call targets `finance_monthly_summaries`.

So the fix is **defensive**: the branch would crash (invalid SQL) if a delete
ever arrived. See "Noticed but not fixed" for the tombstone-payload caveat.

### Test

New file `lib/sync/SyncEngine.delete.test.ts` (3 tests). Mocks `@/lib/db/driver`
with a fake db that captures the `(table, where-cond)` pair the delete branch
passes to the driver, then renders the statement through the real
`SQLiteSyncDialect.buildDeleteQuery` to assert what a real driver would execute:

1. **`deletes a monthly summary row keyed by (userId, monthKey), not convexId`** —
   passes a `finance_monthly_summaries` delete change (payload carries
   `userId`/`monthKey`), asserts the rendered SQL targets `"user_id"` and
   `"month_key"` and is NOT the broken `where  = ?`. **Fails on pre-fix code**
   (pre-fix rendered `where  = ?`, invalid).
2. **`skips a monthly-summary delete whose payload lacks userId/monthKey`** —
   an empty-payload tombstone delete must not throw and must not emit any delete.
   **Fails on pre-fix code** (pre-fix emitted a broken delete).
3. **`keeps the generic convexId delete for every other table`** — regression
   guard: a `finance_transactions` delete still renders
   `"finance_transactions"."convex_id" = ?`.

Verified **2 of 3 fail on pre-fix code** (the guard passes both) and **3/3 pass
after**.

### Full-suite result after Fix 1

`npm run test`: **1418 passed, 11 failed** (same 11 pre-existing; the
`sync.getChangesSince` flake fired on one adjacent run, documented below). No
regression.

### Edge cases (unsure)

- A tombstone delete for this table would arrive with an **empty payload**
  (`convex/sync/index.ts` `toSyncRow` sets `payload: {}` for `sync_deletions`),
  so the fix's `userId`/`monthKey` branch would **not** fire and the delete
  would be a no-op. Since no producer exists today and no `recordId` format is
  defined for these tombstones, there is nothing more to match against — this is
  documented rather than guessed.

---

## Fix 2 of 3 — Shared-child omission for loan children and split items (Finding #8)

### What changed

Two independent changes in `convex/sync/index.ts`.

#### 2a. `via_loans` loader now includes loans shared to the requester (`1476-1509`)

`finance_loan_rate_periods` and `finance_loan_amortization_events` use the
`via_loans` strategy (`1385-1386`). The loader used to enumerate **only** loans
owned by the requesting user (`by_userId`), so a grantee who had a loan shared
to them received the loan row but never its children. It now unions the owned
loans with the loans reachable through `loadSharedFinanceSnapshots` — the same
snapshot source `convex/finance/sharedAccess.ts` uses for the `via_grants` loan
ROOT rows (`buildAccountSnapshot` puts loans in `snapshot.loans`). Loan `_id`s
are deduped so each parent is queried once, then children are loaded per parent
via the existing `by_loanId_updatedAt` pushdown (unchanged).

#### 2b. `finance_split_items` moved from the per-user strategy to `via_grants` (`1376`)

Split items are owned by their parent transaction's owner, so the old
`{ kind: "user", index: "by_user_updatedAt" }` strategy returned only the
requester's own split items — never a grantee's. The strategy is now
`{ kind: "via_grants" }`, with two additions:

- `loadOwnedFinanceRows` (`1530`): `finance_split_items` joins the
  `by_user_updatedAt` group so the **owner's own** split items still pull.
- `loadSharedFinanceEntities` (`1615-1656`): a new `finance_split_items` branch
  reuses the **exact** shared-account lookup the `finance_transactions` branch
  uses (`listGrantsForGrantee` → account grants → account docs → transactions by
  `by_accountId_updatedAt`), then loads split items per parent transaction via
  the `by_transaction_order` index. Parents are gated by `updatedAt >= since`
  too — every split-item write also bumps the parent (`convex/finance/splits.ts`
  `applySplit` patches the parent with `updatedAt`), so no changed item is
  missed. Children are filtered by their own `updatedAt >= since`.

### Why

Shared roots and their children used different ownership paths. The root
finance tables use `via_grants`; loan children enumerated owner-only loans; split
items filtered by direct `userId`. A grantee's local loan detail / split
transaction UI therefore operated on incomplete child history. Both changes
reuse the existing shared-access lookups rather than inventing new
authorization semantics.

### Performance

The split-items loader uses the same per-parent indexed lookup the codebase
already uses for split expansion (`convex/finance/splitExpansion.ts`
`batchLoadSplitItems`), **parallelized** with `Promise.all` over the parent set
rather than serial N queries. The `via_loans` loader dedupes parents and keeps
the per-parent `by_loanId_updatedAt` pushdown — it does not enumerate children
of the same loan twice.

### Test

New file `convex/tests/sync.sharedChildren.test.ts` (6 tests, `convex-test`
sandbox):

1. **`B's pull includes rate periods and amortization events of a loan shared via account grant`** —
   A owns a loan (with rate period + amortization event) on an account shared to
   B; B's `getChangesSinceImpl` pull includes both child rows with the correct
   `loanId`. **Fails on pre-fix code** (B received zero children).
2. **`owner A still pulls their own loan children`** — regression guard.
3. **`B receives NO children of a loan on a non-shared account`** — negative guard.
4. **`B's pull includes split items of a transaction on a shared account`** —
   A owns a split transaction (2 split items) on a shared account; B's pull
   includes both split items with the correct `transactionId`. **Fails on
   pre-fix code** (B received zero split items).
5. **`owner A still pulls their own split items`** — regression guard.
6. **`B receives NO split items of a transaction on a non-shared account`** —
   negative guard.

Verified **2 of 6 fail on pre-fix code** (the two positive grantee tests; the 4
guards pass both) and **6/6 pass after**.

Also re-ran the existing sync tests (`sync.financeSharing.test.ts`,
`sync.applyChangesShareGrants.test.ts`, `sync.getChangesSince.test.ts`) — all
pass.

### Full-suite result after Fix 2

`npm run test`: **1423 passed, 12 failed** on runs where the documented
`sync.getChangesSince` flake fired; **1424 passed, 11 failed** flake-free (the
11 are the pre-existing set). No regression.

### Edge cases (unsure)

- The shared-loan enumeration relies on `loadSharedFinanceSnapshots`, which caps
  loan rows per shared account at `MAX_ROWS = 300` (Finding #9, out of scope).
- Split items whose parent transaction changed *before* a new grant was created
  are gated by `updatedAt >= since` like every other shared table — this is the
  same pre-existing shared-sync behavior, not a regression introduced here.
- A split parent re-split by the owner hard-deletes its old children without
  `sync_deletions` tombstones (the legacy hard-delete gap, Finding #6/#11
  territory) — a grantee who already has the old children would keep them. Not
  part of this task.

---

## Fix 3 of 3 — Pulled payload with stale `deletedAt` field (Finding #6)

### Investigation — confirmed harmless, **no code change**

The Convex schema still declares `deletedAt` on four synced tables
(`convex/schema.ts`): `fitness_exercises` (`262`), `fitness_workouts` (`332`),
`health_events` (`852`), `health_tracker_items` (`873`). Migration
`0008_living_cerise.sql:1-7` dropped those columns locally, and none of the
local Drizzle tables (`lib/db/schema/fitness.ts`, `health.ts`) have a
`deletedAt` column. `SyncEngine.applyPulledRecords` only strips `_id` and
`_creationTime` from pulled payloads (`lib/sync/SyncEngine.ts:520-523`), so a
payload carrying `deletedAt` reaches the Drizzle insert/update with the key
intact.

What happens then is **silent filtering**, not an error:

- **Insert**: `SQLiteSyncDialect.buildInsertQuery` iterates the table's declared
  columns and reads only those keys from the values object
  (`node_modules/drizzle-orm/sqlite-core/dialect.js:345-381`). `deletedAt` is
  never read and never emitted.
- **Update**: `buildUpdateSet` filters the set object against declared column
  names (`dialect.js:65-70`). `deletedAt` is dropped.
- **No local code reads a `deletedAt`-shaped field**: grep across `lib/`,
  `domains/`, `shared/`, `components/` found zero references to `deletedAt` /
  `deleted_at` / `isDeleted` / `is_deleted` in application code (the only hits
  are the legacy bootstrap `lib/db/migrate.ts`, which creates a *superset* of
  finance columns that Drizzle never references — see "Noticed but not fixed").

So a pulled row carrying `deletedAt` inserts/updates normally and the local row
simply has no such column. This is exactly the same mechanism that made the
`syncedAt` extra value in Fix 1 harmless. **No code change is warranted** — per
the task, this fix is marked "investigated, confirmed harmless, no change
needed".

The known broader semantic gap (a *server* soft-delete via `deletedAt` patch is
not translated into a local delete, so the row stays visible) is Finding #6's
documented blast radius, **not** a code path that reads a stale field — see
"Noticed but not fixed".

### Test

New file `lib/sync/SyncEngine.deletedAt.test.ts` (3 tests). Same fake-db +
dialect-rendering harness as Fix 1, but for the insert/update paths:

1. **`silently drops deletedAt on insert`** — a `fitness_exercises` insert change
   whose payload includes `deletedAt` succeeds; the rendered INSERT SQL contains
   the declared columns but **no `deleted_at`** column.
2. **`silently drops deletedAt on update of an existing row`** — same for the
   update path (seeded existing row forces the update branch).
3. **`covers all four affected tables`** — regression guard over
   `fitness_exercises`, `fitness_workouts`, `health_events`,
   `health_tracker_items`: each inserts without error and without a
   `deleted_at` column in the rendered SQL.

These lock in the "harmless" behavior against a future Drizzle upgrade or schema
reintroduction. They pass on both pre-fix and post-fix code (there is no code
change to be exercised).

### Full-suite result after Fix 3

`npm run test`: **1427 passed, 11 failed** (flake-free run; the 11 are the
pre-existing set). No regression.

### Edge cases (unsure)

- No test drives a real SQLite driver end-to-end (edge-runtime env); the Drizzle
  column-filtering behavior is exercised through the dialect's SQL builders,
  which is the exact code path that performs the filtering.

---

## Final Validation

| Check | Result |
| --- | --- |
| `npm run test` (final) | **1427 passed, 11 failed** (1438 total, flake-free run) |
| `npx tsc --noEmit` | 44 errors — identical to baseline, none in touched files |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-sync` | pass |
| `npx convex codegen` | pass |

The 11 failures are the exact pre-existing set from `AGENTS.md`
(`finance.dashboardQueries`, `finance.loans`, `LoanDetailScreen`,
`useRecurringStatus`, `dashboardExclusion`, `transactionTime`,
`finance.loanMath`). The **pre-existing rotating flake** in
`convex/tests/sync.getChangesSince.test.ts` (documented in
`02-phase2a-fixes.md`) fired on several full-suite runs (1423-1426 passed /
12 failed with `getChangesSince` as the 12th) and passed 5/5 in isolation on
every check — same ±1 behavior as prior phases, unrelated to these fixes.

## Summary

| Fix # | Status | Test result |
| --- | --- | --- |
| 1 — `finance_monthly_summaries` delete branch uses undefined `convexId` (Finding #2) | **done** | 3 regression tests (2 fail on pre-fix code); suite stable |
| 2 — Shared loan children + split items omitted for grantees (Finding #8) | **done** | 6 regression tests (2 fail on pre-fix code); suite stable |
| 3 — Pulled `deletedAt` field (Finding #6) | **confirmed harmless — no code change** | 3 regression-guard tests lock in the silent-drop behavior; suite stable |

## Noticed but not fixed

Items found during this task that are **out of scope** and left for future work:

1. **Tombstone `finance_monthly_summaries` deletes arrive with an empty
   payload** (`convex/sync/index.ts` `toSyncRow` sets `payload: {}` for
   `sync_deletions`). Fix 1's `(userId, monthKey)` match therefore cannot fire
   for a real tombstone today, and the delete would no-op. No producer exists,
   so no `recordId` format is defined to match against; the fix prevents the
   crash defensively. If a future producer appears, the tombstone `recordId`
   format must be specified (e.g. the local composite `id` or
   `userId|monthKey`) for the delete to actually remove the local row.

2. **Server-side soft-deletes are not translated into local deletes
   (Finding #6 blast radius).** When a legacy Convex path patches `deletedAt`
   on a row, the pull delivers the row (with `updatedAt` bumped) and the local
   DB keeps it as an active row — the field is silently dropped by Drizzle but
   the row is never removed. No *local* code checks a `deletedAt`-shaped field
   (there is none), so this is a data-visibility gap, not a stale-field-read
   bug. Confirmed the four affected tables: `fitness_exercises`,
   `fitness_workouts`, `health_events`, `health_tracker_items`. Fixing it means
   mapping a pulled `deletedAt` to a local delete (or a local soft-delete
   column) — a semantic decision out of scope here.

3. **Legacy hard deletes leave no tombstones for split children and workout
   children.** Re-splitting a transaction (`convex/finance/splits.ts`
   `applySplit`) and the legacy workout routine deletes use raw `ctx.db.delete`
   without `recordDeletion`, so grantees / other devices keep stale child rows.
   Related to Findings #6/#11; not this task.

4. **`lib/db/migrate.ts` (native bootstrap) still creates tables with
   `is_deleted` / `deleted_at` columns that the Drizzle schema no longer
   declares** (`finance_accounts`, `finance_categories`, `finance_loans`,
   `finance_recurring`, `finance_stores`, `finance_transactions`). Harmless
   today — Drizzle only references declared columns — but it is drift between
   the bootstrap schema and the migration-derived schema and should be cleaned
   up in a future schema task. Not part of this fix.

5. **Finding #7 (cursor race), Finding #10 (watermark fan-out for
   grantee-originated writes), and Finding #12 case 2 (sync-applied writes not
   updating Convex-side cycle accumulation)** were explicitly reserved for
   future phases and were not touched. They surfaced only indirectly (the
   `sync.getChangesSince` flake is the #1/#7 timestamp-derivation hazard,
   unchanged).
