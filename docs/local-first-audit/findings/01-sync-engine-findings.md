# Sync Engine Findings

This is a read-only deep-dive of the 12 issues listed in the original audit. No application code was changed.

## Evidence And Scope

The investigation covered the current Drizzle schema, sync queue, `SyncEngine`, `ConvexSyncProvider`, Convex sync endpoints, all relevant Convex schemas and write paths, repositories, migrations, and existing sync tests.

Observed validation:

- `npm run test -- --run convex/tests/sync.watermarkCoverage.test.ts convex/tests/sync.getChangesSince.test.ts convex/tests/sync.applyChanges.test.ts`: 31/31 tests passed.
- `npm run check-sync`: passed; no table currently uses `timeField: "_creationTime"`.
- `npm run audit:ids`: reported no repository ID mismatches.
- `npm run audit:sync-updatedat`: passed, but only checks selected `applyChanges` insert branches and explicitly skips `sync_deletions`.

The targeted tests passing does not disprove the findings. Several tests use direct `ctx.db` fixtures with complete timestamps and do not exercise native SQLite upserts, legacy server writes, shared-child pulls, or the no-op persistence cases.

## 1. Missing Local `updatedAt`

### Assessment

**Partially confirmed; more nuanced than described.**

The three local tables do not contain `updatedAt`, while their Convex sync strategies query the server-side `updatedAt` index:

- `finance_loan_rate_periods`: `lib/db/schema/finance.ts:234-244`, `convex/sync/index.ts:1343`
- `finance_loan_amortization_events`: `lib/db/schema/finance.ts:246-260`, `convex/sync/index.ts:1344`
- `finance_notifications`: `lib/db/schema/finance.ts:277-288`, `convex/sync/index.ts:1335`

The missing local column is not itself used as the pull cursor. The server owns the cursor field. `SyncEngine.applyPulledRecords` adds `payload.updatedAt` when absent at `lib/sync/SyncEngine.ts:503-510`, but the installed Drizzle SQLite dialect emits only declared columns. The extra local `updatedAt` property is therefore ignored rather than stored. `syncedAt` is present on these three tables and is stored.

The real visibility problem is on the Convex side. The pull uses `.gte("updatedAt", since)` at `convex/sync/index.ts:1400-1405` and `:1441-1444`. A document created or patched through a legacy server path without `updatedAt` is not represented in that range index. The following paths still omit it:

- `convex/workout/routines.ts:26-203`
- `convex/workout/calendar.ts:88-135`
- `convex/workout/workoutLogs.ts:23-179`
- `convex/shared/trackerUtils.ts:18-53`
- `convex/finance/splits.ts:153-180,256-266`
- `convex/finance/loans.ts:644-652,1510-1518,1652-1664,1942-1968`

The normal local push path is different: `cleanPayload(..., Date.now())` in `convex/sync/index.ts:18-21` adds a server `updatedAt` when the change is applied through `applyChanges`.

The loan-notification watermark issue is independently confirmed. `seedRateReviewNotifications` inserts new rows at `convex/finance/loans.ts:1942-1961`, but only adds owners to `ownersToBump` when an existing notification changes kind at `:1963-1970`. The bump loop at `:1974-1976` does not include newly seeded rows.

### Root Cause

The strategy assumes every server write to an indexed table populates `updatedAt`, but several old/server-side paths still write the optional field as absent. The local schema omission is a representation gap, but server-side timestamp omission is what makes a row invisible to the indexed pull. Notification inserts additionally lack a corresponding watermark bump.

### Blast Radius

Affected data is created or changed through legacy Convex mutations, scheduled jobs, or ingestion paths rather than the normal local repository push. It includes fitness routine/exercise/calendar/log/note data, health tracker creation, split children, loan child records, and loan notifications.

The failure is cross-device: the originating Convex write may appear immediately to the caller, but a later pull with `since > 0` cannot discover a row whose indexed field is absent. Newly seeded notifications can also wait for the five-minute backstop because no watermark callback is generated, and their missing `updatedAt` can still make them invisible after that.

### Related Code

- `convex/migrations.ts:49-94` defines a backfill for many of these tables.
- `convex/sync/index.ts:1310-1345` requires `updatedAt` for all listed strategies.
- `convex/tests/sync.applyChanges.test.ts:779` tests the push path, which injects timestamps and therefore does not cover legacy writes.
- The same optional-field pattern also exists on `health_trackers`, whose legacy creation helper is used by `convex/publicIngestion.ts:372-386`.

### Open Questions

- It is not possible from source to determine whether `runBackfillUpdatedAtAll` has been executed against every deployed database.
- Production data and logs are needed to determine how many rows currently lack `updatedAt`.
- The exact Convex index behavior for every historical optional-field shape is not exercised by the current tests.

## 2. `finance_monthly_summaries` Schema Mismatch

### Assessment

**Partially confirmed.**

The local table has `id`, `userId`, `monthKey`, aggregate fields, and `updatedAt`, but no `convexId` or `syncedAt`: `lib/db/schema/finance.ts:83-97`.

The delete branch is generic and unconditionally uses `table.convexId` at `lib/sync/SyncEngine.ts:489-493`. For this table that property is undefined, because the mapping intentionally uses `id` at `lib/sync/tableMap.ts:46-49`. A monthly-summary tombstone therefore cannot be matched through the current generic delete expression. Static reading predicts an invalid/undefined Drizzle column expression; this exact branch was not exercised by the current tests.

The `syncedAt` mismatch is less severe than the original audit implied. The current Drizzle SQLite dialect filters update and insert values against declared table columns (`node_modules/drizzle-orm/sqlite-core/dialect.js:65-82,336-393`). The extra `syncedAt` value in `SyncEngine` at `:541-543` and `:550-553` is ignored rather than emitted as an SQL column. Monthly summary rows can therefore still be inserted or updated when their other fields are valid.

### Root Cause

`finance_monthly_summaries` is simultaneously treated as a normal synced table in `TABLES`, as a special `(userId, monthKey)` table in `SyncEngine`, and as a derived local table rebuilt by transaction triggers. Only the existing-row lookup and local ID construction have special handling. Delete matching and metadata handling remain generic.

### Blast Radius

Normal local transaction writes do not enqueue monthly summaries; local triggers rebuild them at `lib/repositories/finance/triggers.ts:519-565`. The pull path can still receive server-generated monthly summaries from Convex transaction triggers or historical data.

The likely affected case is a deletion change whose `tableName` is `finance_monthly_summaries`. Ordinary summary insert/update pulls are more likely to be tolerated because unknown metadata is filtered by Drizzle. The current source does not establish whether monthly-summary tombstones are generated in production.

### Related Code

- `convex/sync/index.ts:1261-1268` explicitly has no `finance_monthly_summaries` `applyChanges` case.
- `lib/sync/SyncEngine.ts:513-523,561-568` has the intended special local key handling.
- `lib/repositories/finance/triggers.ts:519-565` rebuilds the table from local transactions.
- `convex/finance/summaryTrigger.ts:110-224` maintains the server-side version.

### Open Questions

- A runtime test using the actual Expo SQLite and WASM SQLite drivers is needed to observe the undefined-column delete expression exactly.
- It is unclear whether any deployed client ever sends monthly-summary deletes, since the local table is derived and not queued by repositories.

## 3. No-Op `applyChanges` Cases

### Assessment

**Confirmed, but normally latent.**

The `switch` in `convex/sync/index.ts` has cases for the mutable domain tables and then only a comment for monthly summaries at `:1261-1262`. There is no case for `sync_deletions` either. After the switch, the code unconditionally executes `accepted.push(recordId)` at `:1264-1268` unless an exception occurred.

An end-to-end example for `finance_monthly_summaries` is:

1. A caller submits an `insert` change with `tableName: "finance_monthly_summaries"` to `api.sync.index.applyChanges`.
2. The table-name guard accepts it because it is in `TABLE_MAP` at `:66-94`.
3. The switch performs no database write.
4. The change is appended to `accepted` at `:1268`.
5. `bumpWatermark` runs at `:1275-1277`.
6. `ConvexSyncProvider.push` reports the ID accepted, and `SyncEngine` marks its queue row `synced` at `lib/sync/SyncEngine.ts:314-356`.

The same sequence applies to `sync_deletions`, except that there is no local table or normal local queue producer for it.

`convex/tests/sync.watermarkCoverage.test.ts:380-403` iterates these names, asserts `result.rejected` is empty, and asserts only that the watermark increases. It never queries the target table or verifies that an insert exists. The test therefore passes even for both no-op cases.

### Root Cause

Registration in `TABLE_MAP`/`TABLES` is treated as sufficient for acceptance, but `applyChanges` does not reject protocol-only or computed tables before the unconditional acceptance path.

### Blast Radius

No ordinary repository currently queues monthly summaries or `sync_deletions`, so the normal local-first path does not appear to hit these branches. The risk applies to a malformed queue row, a future repository, a manually constructed client change, or an older client that treats all registered names as writable.

When hit, the local queue is falsely marked synchronized and the watermark advances even though no server row was written.

### Related Code

- `convex/sync/index.ts:98-126` drives the coverage test and includes `sync_deletions`.
- `convex/schema.ts:904-918` defines `sync_deletions` as a server-only tombstone log.
- `convex/sync/index.ts:1368-1375` converts tombstone rows into deletes for the original table; the tombstone itself is not intended to be a local domain row.

### Open Questions

- There is no current production queue inspection in this repository, so the frequency of malformed or legacy writes is unknown.
- The targeted tests do not expose whether the server mutation response is consumed by any old client that expects an insert ID for these tables.

## 4. Foreign-Key Remapping Inventory

### Assessment

**Confirmed.** Remapping is selective and batch-local. The server has explicit remapping for only a small subset of references. `SyncEngine` later updates only the inserted row’s `convexId` at `lib/sync/SyncEngine.ts:358-388`; it does not rewrite foreign-key columns in other local rows.

| Synced table | Foreign-key or ID-bearing fields | Current remapping status |
|---|---|---|
| `finance_accounts` | `parentAccountId` | Not remapped. |
| `finance_transactions` | `accountId`, `categoryId` | Remapped on insert in `convex/sync/index.ts:172-180,229-243`. |
| `finance_transactions` | `toAccountId`, `loanId`, `loanAmortizationEventId`, `savingId`, `recurringId`, `storeId`, `creditCardPaymentCreditAccountId` | Not remapped. Nested `goalAllocations.ruleId` is also not remapped. |
| `finance_categories` | `parentIds`, `parentId` | Not remapped. |
| `finance_stores` | None | No remapping needed. |
| `finance_loans` | `accountId`, `recurringId`, `counterpartyId` | Not remapped. Local schema also has `categoryId`, which is not in the Convex loan schema. |
| `finance_recurring` | `accountId`, `categoryId`, `loanId`, `budgetRuleId`, `creditAccountId` | Not remapped. |
| `finance_monthly_summaries` | Aggregate arrays contain account/category/loan/saving/goal/recurring IDs | Computed server-side; no push case. Pull payloads are not FK-translated. |
| `finance_budgets` | None | No remapping needed. |
| `finance_budget_rules` | `categoryId`, `budgetId`, `goalId` | `budgetId` is looked up for authorization at `:992-1004`, but the original payload is inserted at `:1009`; the resolved ID is not written. Other fields are not remapped. |
| `finance_goals` | `categoryId` | Not remapped. |
| `finance_savings` | None | No remapping needed. |
| `finance_loan_rate_periods` | `loanId` | Not remapped. |
| `finance_loan_amortization_events` | `loanId`, `principalTransactionId`, `feeTransactionId` | Not remapped. |
| `finance_split_items` | `transactionId`, `categoryId`, `savingId` | Not remapped. |
| `finance_notifications` | `loanId` | Not remapped. |
| `user_preferences` | `activeBudgetId` when `key` is `activeBudgetId` | Limited remapping through `insertIdMap` at `:1053-1060`; only IDs known in the same batch are resolvable. |
| `share_grants` | `ownerId`, `granteeId`, `resourceId` | User IDs are auth IDs, but `resourceId` is not remapped. A grant for a newly inserted resource in the same batch can retain a client UUID. |
| `fitness_routines` | None | No remapping needed. |
| `fitness_exercises` | `routineId` | Not remapped. |
| `fitness_calendar_assignments` | `routineId` | Not remapped. |
| `fitness_workout_logs` | `exerciseId` | Not remapped. |
| `fitness_exercise_notes` | `exerciseId` | Not remapped. |
| `fitness_workouts` | None | No remapping needed. |
| `health_trackers` | None | No remapping needed. |
| `health_events` | `trackerId`, `parentEventId` | Not remapped. |
| `health_tracker_items` | `trackerId`, `parentId` | Not remapped. |
| `sync_deletions` | `recordId` is the target record identifier | No insert path; server-only protocol table. |

### Root Cause

`insertIdMap` is populated as Convex inserts rows, but only transaction account/category IDs and the active-budget preference are explicitly consulted. The incoming changes are not transformed through a schema-wide FK map, and the map is not persisted as a reusable client-UUID-to-Convex-ID mapping for later batches.

### Blast Radius

The strongest failure occurs when a parent and child are pushed in the same batch: the child can be rejected because its foreign key is still a client UUID. It also occurs across batches when a local row keeps a client UUID in a foreign-key column after its parent’s `convexId` has been updated.

Affected relationships include routines/exercises/assignments, exercises/logs/notes, loans/rate periods/amortization events, transactions/split items, recurring/budget relationships, and shared resources/grants. Finance account creation has a narrow mitigation: `accountRepository.create` defers both account and initial-balance pushes so they can share a batch at `lib/repositories/finance/accountRepository.ts:146-210`. That does not cover all other relationships or later batches.

### Related Code

- `lib/sync/SyncEngine.ts:362-388` updates only `convex_id` on the row represented by the accepted insert.
- `lib/repositories/fitness/routineRepository.ts:93-109` inserts local child exercises but does not enqueue them in the same operation.
- `lib/repositories/finance/loanRepository.ts:211-219,346-370,395-419` creates child rows whose `loanId` is local.
- `convex/sync/index.ts:992-1009` demonstrates the budget-rule case where lookup and write use different values.

### Open Questions

- The exact batch ordering produced by the live queue under concurrent writes is not established by static reading.
- Runtime logs are needed to quantify rejected child writes and whether later pulls repair any of them.

## 5. Missing Local `convexId` On Loan Children

### Assessment

**Confirmed.** The local loan repository does not record a `convexId` when creating rate periods or amortization events.

The inserts at `lib/repositories/finance/loanRepository.ts:211-219`, `:346-354`, and `:395-407` provide `id` but omit `convexId`. The subsequent queue records use the generated local ID at `:365-370` and `:414-419`.

The apparent round-trip mechanism does not repair this. `SyncEngine` updates a row using:

```text
UPDATE <table> SET convex_id = ? WHERE convex_id = ?
```

at `lib/sync/SyncEngine.ts:380-383`. Because the local child row has `convexId = NULL`, the `WHERE convex_id = clientUuid` predicate matches nothing. A later pull searches for an existing row by `convexId` at `:524-529`, also finds nothing, and can insert a second local row for the server document.

### Root Cause

The child tables have nullable `convexId` columns in Drizzle, but their repository insert paths do not initialize them. The generic post-insert mapping assumes every mapped row already stores the client UUID in `convexId`.

### Blast Radius

Loan creation, manual rate review, and amortization-event creation are affected. If the child is sent before its parent ID is translated, it can also be rejected by Convex because the `loanId` is not a valid Convex ID. If the child reaches Convex independently, the local row can remain unmatched and duplicate after pull.

### Related Code

- `lib/db/schema/finance.ts:234-260` defines the affected nullable `convexId` fields.
- `lib/sync/tableMap.ts:54-60` maps both tables by `convexId`.
- `lib/repositories/finance/loanRepository.ts:69-92` reads child rows without exposing a stable local/server ID distinction.

### Open Questions

- Static reading cannot determine whether deployed local databases contain affected rows or duplicates.
- The current targeted tests do not exercise native SQLite insert-ID mapping for these two tables.

## 6. Delete-Field Mismatch

### Assessment

**Confirmed, with a silent-drop behavior rather than an insert error.**

The Convex schema includes `deletedAt` on `fitness_exercises`, `fitness_workouts`, `health_events`, and `health_tracker_items`: `convex/schema.ts:254-333,835-882`. Migration `0008_living_cerise.sql:1-7` removed those columns locally.

`SyncEngine` only removes `_id` and `_creationTime` at `lib/sync/SyncEngine.ts:498-501`. The `deletedAt` key remains in the object. The installed Drizzle SQLite dialect builds SQL from declared table columns, so unknown insert/update keys are silently excluded (`node_modules/drizzle-orm/sqlite-core/dialect.js:65-82,336-393`).

The practical result is:

- Existing local row plus server soft-delete: known fields such as `updatedAt` may be updated, but `deletedAt` is discarded and the local row remains present.
- Server soft-deleted row absent locally: it can be inserted without `deletedAt`, appearing as an active row.
- There is no local `deletedAt` filter because the column does not exist.

### Root Cause

The server still uses soft-delete fields on legacy write paths, while local schema migration removed them. Pull handling does not translate a server soft delete into a local delete or another local state.

### Blast Radius

The active workout detail path uses `convex/workout/workouts.deleteWorkout`, which patches `deletedAt` at `:126-130`; the UI invokes it at `domains/health/components/modals/WorkoutDetailModal.tsx:155-166`. Routine and exercise legacy deletes use the same pattern at `convex/workout/routines.ts:52-70,177-184`.

Affected rows can remain visible on the originating device after a pull or on other devices. This is not expected for ordinary local repository deletes, which use sync delete operations, but it is relevant to direct Convex writes and historical server data.

### Related Code

- `convex/workout/workouts.ts:51-81` filters server reads by `deletedAt`, while local `workoutRepository.listWorkouts` at `:473-497` has no equivalent field.
- `convex/health/measurements.ts`, `convex/health/utils.ts`, and medication paths have legacy hard-delete/soft-delete combinations that do not share one local representation.
- `lib/sync/SyncEngine.ts:489-493` handles explicit tombstone deletes separately, but a soft-deleted normal row is not converted into that operation.

### Open Questions

- A native SQLite integration test is needed to observe the final row shape for each driver, although the installed Drizzle dialect source explains the silent filtering.
- Production data is needed to determine whether old soft-deleted rows are still present in Convex.

## 7. Cursor Advancement Race

### Assessment

**Confirmed.** The pull cursor can advance beyond a write that occurs during pull response handling.

For a page with no applied changes, `ConvexSyncProvider.pull` sets `timestamp = Date.now()` at `:139-149`. The timestamp is generated on the client after the Convex action returns, not from a server-side upper-bound watermark. `SyncEngine.pull` persists it at `:429-446` regardless of whether `result.changes.length` is zero.

### Root Cause

The sequence is:

1. `getChangesSince` evaluates the server query at time T1.
2. The query returns no matching rows.
3. A write occurs at the server at T2.
4. The client receives the response, obtains a client timestamp T3, and persists `lastPulledAt = T3`.
5. If the server write’s `updatedAt` is less than T3, a later `.gte(updatedAt, T3)` pull does not return it.

There is no overlap buffer or pull retry for this condition. Push retry logic is unrelated. The skipped-ciphertext path at `:142-144` deliberately rewinds the timestamp, but it does not cover an ordinary empty-page race.

### Blast Radius

The window is the response-handling and SQLite metadata-write interval, not a fixed 100ms interval. It is likely short during a healthy connection but can be extended by network response delay, event-loop scheduling, or database initialization. A client clock ahead of the server can widen the effective problem.

The watermark subscription may trigger another pull when the owner watermark is observed, so a connected client can be rescued in some cases. It does not guarantee recovery during an offline/reconnect transition, a missed subscription event, or a client clock jump. The 300-second backstop uses the same advanced cursor and is not an overlap safeguard.

### Related Code

- `convex/sync/index.ts:1715-1719` creates one server-side `now` per query invocation, but it is not returned as a stable upper-bound cursor.
- `convex/sync/index.ts:1362-1376` labels rows with the query invocation timestamp rather than each row’s actual `updatedAt`.
- `docs/local-first-migration/sync-pitfalls.md:144-157` documents the same class of timestamp advancement hazard.

### Open Questions

- Production logs are required to know whether a missed pull has occurred.
- The practical probability depends on device clocks, network timing, and watermark subscription behavior not observable from static source.

## 8. Shared-Child Omission

### Assessment

**Confirmed.** Three finance child types are omitted from shared-root loading:

- `finance_loan_rate_periods`
- `finance_loan_amortization_events`
- `finance_split_items`

The two loan-child tables use `via_loans` at `convex/sync/index.ts:1343-1344`. That loader enumerates only loans owned by the requesting user at `:1434-1449`. Shared loans loaded through `loadSharedFinanceEntities` are not included.

`finance_split_items` uses the plain user strategy at `:1334`, which selects rows by the requesting user. Split items belonging to an owner’s shared transaction are not returned to the grantee.

### Root Cause

Shared roots and their children use different ownership paths. The root finance tables use `via_grants`, while loan children use owner-only parent enumeration and split items use direct `userId` filtering.

### Blast Radius

A grantee with access to an owner’s loan can receive the loan row but not its rate periods or amortization events. Local loan detail calculations then operate on incomplete child history, usually as empty or stale data rather than an explicit error.

A grantee with access to an owner’s account can receive a split parent transaction but not the owner-owned split children. The UI can show a transaction without its split lines, and local category/amount derivation can differ from the owner’s view.

This does not establish a fitness-sharing gap because current finance grants are the sharing mechanism and fitness tables do not have an equivalent shared-root strategy.

### Related Code

- `convex/finance/sharedAccess.ts:167-231` includes loans and recurring data in account snapshots but has no split-item or loan-child snapshot.
- `lib/repositories/finance/loanRepository.ts:494-515` reads child rows locally by `loanId`, so missing pulls directly affect detail views.
- `lib/repositories/finance/splitRepository.ts:27-35` reads split rows by transaction ID, which cannot recover rows never pulled.

### Open Questions

- Static reading cannot determine whether the product intends loan children and split items to be share-visible in every grant type.
- Production shared-account data is needed to measure how many shared transactions contain split children or shared loans contain child rows.

## 9. Shared-Data Truncation

### Assessment

**Confirmed and fully resolved.** The shared snapshot code used hard limits
without continuation or a truncation marker.

`convex/finance/sharedAccess.ts:18` defines `MAX_ROWS = 300`. It is applied to account transactions, loans, recurring rows, owner categories, and budget rules at `:175-190`, `:234-242`, and `:153-164`. The sync-side owner cascade also defines `MAX_ROWS = 300` at `convex/sync/index.ts:1519` and uses `.take(300)` at `:1628-1632`.

The grant helper has a separate `MAX_GRANTS = 500` at `convex/shared/sharing/grants.ts:25-40`.

### Root Cause

The code assumes bounded user datasets and calls `.take(limit)` without requesting a continuation cursor or comparing the returned count with the limit. Convex returns the truncated array normally; no error or `hasMore` signal is propagated through shared snapshots or sync rows.

### Blast Radius

The limit is unlikely for a small personal account but realistic for long-lived accounts with more than 300 transactions, categories, rules, loans, or recurring rows. It applies only to shared-root-derived data, not every owned transaction pull.

Rows after the limit are silently absent from the grantee’s view. Because the shared loader is also used during incremental sync, the missing rows are not necessarily retried unless another change causes a different snapshot or a full restore.

### Related Code

- `convex/finance/sharedAccess.ts:280-329` builds one snapshot per grant and reuses the capped helpers for account/category/store/budget grants.
- `convex/sync/index.ts:1480-1495` merges owned and shared rows but cannot recover rows omitted by the snapshot loader.
- `convex/sync/index.ts:1556-1661` filters snapshot rows by timestamp after the capped snapshot has already been constructed.

### Resolution (Fix 23)

**Fully resolved** in [`../fixes/23-shared-snapshot-pagination.md`](../fixes/23-shared-snapshot-pagination.md).
Every capped read in `convex/finance/sharedAccess.ts` (7), the sync owner
cascade and budget-delete detach in `convex/sync/index.ts` (2), and
`convex/shared/sharing/grants.ts` (4) is replaced with Convex's built-in
cursor-based `.paginate()` via the new `collectAllPaginated` helper
(`convex/shared/paginate.ts`). `MAX_ROWS` / `MAX_GRANTS` and the Phase 2d
`warnIfTruncated` call sites were removed (the helper remains as a
defense-in-depth utility). Truncation is now impossible rather than logged.
Regression tests seed 350 rows / 550 grants (above the old caps) and assert the
full set is delivered across pages; the client pull loop (`SyncEngine.pull()`)
is verified to drain every page. See the fix doc for the consistency-model note
(snapshot-isolated reads per function invocation → no torn reads), the
no-wire-protocol-change rationale, and validation results.

### Open Questions

- ~~Realistic row counts per shared resource are not available from the repository.~~
- ~~It is unclear whether product-level limits intentionally cap shared datasets, because no user-visible truncation indicator is present in these functions.~~
  Both are moot after Fix 23 — the limits no longer exist.

## 10. Watermark Fan-Out

### Assessment

**More nuanced than described: owner writes are covered; grantee-originated writes are not.**

For owner A with grantees B and C:

- If A pushes a normal change through `applyChanges`, only A is explicitly bumped at `convex/sync/index.ts:1275-1277`.
- This is sufficient for B and C because `convex/sync/watermark.ts:47-69` makes their watch query read A’s watermark through their `share_grants` rows.
- The explicit grantee loop at `:1278-1285` only handles changes to the `share_grants` table itself.

The gap appears when B pushes a write involving A’s shared account:

- B is the authenticated caller, so B’s watermark is bumped.
- If the payload claims A as owner, the special authorization branch accepts it, but A’s watermark is not bumped.
- If the payload claims B as owner, the row is B-owned; A and C still do not get a watermark bump even if account-root sharing makes the row visible to them.
- C watches A’s watermark, not B’s, so C is not notified of B’s new row.

### Root Cause

`applyChanges` treats the authenticated caller as the sole affected user for ordinary writes. It does not call the resource-level fan-out helper used by several legacy finance mutations.

### Blast Radius

Owner-originated local writes generally notify all grantees through the owner’s watermark. Grantee-originated writes through the local sync provider can remain invisible to the owner and to other grantees until a full restore or unrelated owner-side watermark change occurs.

The issue requires a shared finance resource and a grantee who can create or modify a row through the sync authorization branch.

### Related Code

- `convex/finance/grants.ts:107-127` defines `bumpWatermarksForResource`.
- Legacy direct paths such as `convex/finance/createTransaction.ts:208-210`, `updateTransaction.ts:227-228`, `recurring.ts:393-394`, and `loans.ts:755-756` use resource fan-out, unlike `applyChanges`.
- `convex/sync/watermark.ts:50-69` explains why owner bumps fan out reactively to grantees.

### Open Questions

- The intended ownership semantics for grantee-created rows on a shared account are not completely explicit.
- Production logs cannot be inferred from source, so the frequency of grantee-originated writes is unknown.

## 11. Tombstone Collision

### Assessment

**Confirmed.** The deduplication key omits the user.

`recordDeletion` queries `sync_deletions` by only `tableName` and `recordId` at `convex/sync/index.ts:53-57`. It does not include `userId` in the lookup.

The exact grant-revocation sequence is:

1. A grant row G is shared from owner A to grantee B.
2. `revokeShareGrant` deletes G at `convex/finance/grants.ts:162-175`.
3. It calls `recordDeletion(ctx, A, "share_grants", G)` at `:177`; this inserts a tombstone with `userId = A`.
4. It calls `recordDeletion(ctx, B, "share_grants", G)` at `:178`; the `(tableName, recordId)` lookup finds A’s tombstone and returns without inserting B’s row.
5. The pull strategy for `sync_deletions` is user-scoped at `convex/sync/index.ts:1339`, so B does not receive the tombstone.

### Root Cause

The deduplication key is globally scoped to table and record, although tombstone visibility is user-scoped.

### Blast Radius

Every grant revocation where both owner and grantee already have the grant locally can leave the grantee’s local `share_grants` row behind. The owner-side tombstone works; the second side is suppressed. The same issue applies regardless of which party invokes revocation because the function always records owner first.

### Related Code

- `convex/sync/index.ts:1368-1375` converts a tombstone into a delete for the original table.
- `convex/finance/grants.ts:179-180` bumps both watermarks, so the grantee can be notified but still receives no tombstone row.
- `lib/sync/SyncEngine.ts:489-493` would delete the local row if the grantee received the correct tombstone.

### Open Questions

- It is unknown whether a later full restore or grant-list refresh cleans the stale local grant in normal use.
- No existing test covers two tombstones with the same table/record and different `userId` values.

## 12. Duplicate Trigger Paths

### Assessment

**Confirmed, with different effects for local writes, sync-applied writes, and legacy direct Convex writes.**

### Local SQLite write

`transactionRepository.create/update/delete` calls `applyTransactionTriggers` at `lib/repositories/finance/transactionRepository.ts:173-228,233-258`. The local trigger implementation at `lib/repositories/finance/triggers.ts:567-575` updates:

- `finance_account_balances`
- `finance_monthly_summaries`

It does not update billing-cycle accumulation stored in `finance_recurring`.

Therefore a local transaction on a credit account can leave the local open-cycle amount stale, even though local account balances and monthly summaries are updated.

### Sync-applied Convex write

`convex/sync/index.ts:141-145` imports the raw generated `mutation`, not the custom mutation wrapper from `convex/finance/functions.ts:64-65`. The sync handler writes transaction rows directly at `:243-271` and does not call `applyTransactionToCreditCardCycle`.

Consequently a transaction accepted through `applyChanges` does not automatically update Convex:

- `finance_account_balances`
- `finance_monthly_summaries`
- billing-cycle accumulation fields on `finance_recurring`

The local pulling device does rebuild account balances and monthly summaries when a transaction appears, at `lib/sync/SyncEngine.ts:454-458`, but it does not rebuild billing-cycle accumulation.

### Legacy direct Convex write

The older finance mutation paths are more complete. `convex/finance/functions.ts:13-61` wraps mutations with transaction triggers, and `convex/finance/createTransaction.ts:167-183` explicitly invokes cycle accumulation. The corresponding update paths also invoke cycle-diff logic.

### Root Cause

There are three independent derived-data implementations: local Drizzle triggers, Convex trigger wrappers, and explicit Convex cycle helpers. The sync mutation bypasses the Convex wrapper and the local trigger system cannot update the server-only cycle helper.

### Blast Radius

- Local manual transaction on a credit account: local cycle amount can be stale immediately.
- Transaction arriving through sync: server-derived summaries/cycle fields can be stale, while the pulling device’s account balances/monthly summaries are rebuilt locally.
- Non-credit transactions are not affected by cycle accumulation.
- Legacy direct Convex mutations have a narrower exposure because they invoke the Convex trigger/helper paths.

### Related Code

- `convex/finance/summaryTrigger.ts:227-349` updates server monthly summaries, loan totals, savings totals, and watermark when invoked.
- `convex/finance/cycleAccumulation.ts:190-389` owns credit-cycle denormalization.
- `lib/repositories/finance/triggers.ts:484-565` provides full rebuild functions for local account balances and monthly summaries but no cycle rebuild.
- `lib/sync/SyncEngine.ts:454-458` calls only the two local rebuild functions after pulled transactions.

### Open Questions

- It is unknown which Convex legacy dashboard/cron paths still read server-derived summaries in deployed environments.
- Production data comparison is required to determine the observed divergence between transaction ledgers and denormalized cycle/summary rows.
