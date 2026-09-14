# Dev Sync Conflict Resolution Plan

Status: proposed; no conflict data has been modified.

Date: 2026-09-14

Account: `e2e-dev@recuerdos.local`

Deployment: dev only (`joyous-goldfinch-620`). Never run these procedures
against production (`mild-echidna-341`).

## 1. Current Finding

User Settings reports two conflicts. The count is currently accurate: the
local SQLite `sync_queue` contains exactly two rows with `status = 'conflict'`.
Both rows have `retry_count = 3` and `last_error = 'retry_limit_exceeded'`, so
they are permanently parked and will not be retried by the normal sync loop.

The count is a count of queue rows, not a count of unique domain records and
not a server-side conflict count.

The two parked rows are:

| Table | Operation | Local record prefix | Classification |
| --- | --- | --- | --- |
| `finance_investment_assets` | `update` | `a84cb23f` | Recoverable stale conflict from the pre-stable-ID bug |
| `finance_wealth_allocations` | `insert` | `75576e36` | Ambiguous orphan allocation; requires a retention decision |

The attempted payloads are encrypted in `sync_queue`. Do not print or commit
decrypted payloads, credentials, tokens, or full personal data to logs or
source control.

## 2. Goals And Non-Goals

### Goals

- Restore the investment asset's intended local change to the dev server, or
  prove that the parked attempt is obsolete.
- Determine whether the wealth allocation's parent transaction and allocation
  exist locally and remotely.
- Preserve user data until an explicit keep/discard decision is made.
- Ensure the conflict counter reflects the actual remaining parked queue rows.
- Add regression coverage so post-round-trip IDs cannot recreate the asset
  conflict.
- Leave the dev account populated, internally consistent, and usable by later
  audits.

### Non-goals

- Do not silently delete either queue row or domain row.
- Do not automatically choose local over remote data.
- Do not invent a merge policy for orphan allocations.
- Do not implement a broad sync rewrite as part of the cleanup.
- Do not target production.
- Do not reduce validation, ownership checks, retry guarantees, or conflict
  visibility merely to make the count disappear.

## 3. Existing Code And Evidence

Use these existing paths rather than creating parallel persistence logic:

- `lib/repositories/finance/wealthRepository.ts`
  - `updateAsset()` reads by stable local ID or `convexId` and currently queues
    the caller's stable ID. The landed fix in `11ec9f20` addresses the lookup
    behavior, but the old parked queue row predates that correction.
  - `replaceAllocations()` resolves the transaction and related foreign keys
    before creating local allocation rows and queue entries.
- `lib/sync/queue.ts`
  - `enqueueWrite()` creates encrypted pending queue rows and triggers a push.
  - It is not a conflict-resolution API and should not be bypassed casually.
- `lib/sync/SyncEngine.ts`
  - `doPush()` retries records up to `RETRY_LIMIT` and parks exhausted records.
  - A parked conflict is not retried automatically.
- `convex/sync/applyChanges.ts`
  - Server-side lookup and foreign-key remapping determine whether a push is
    accepted.
- `domains/settings/hooks/useSyncStatus.ts`
  - Supplies the conflict count used by the settings UI.
- `docs/architecture/sync.md`
  - Documents the current count-only conflict behavior. The existing UI has no
    list, payload inspection, retry, discard, keep-local, keep-remote, or merge
    action.
- `convex/tests/sync.wealthAllocationsFkRemap.test.ts`
  - Covers the normal same-batch wealth-allocation foreign-key remap path.
- `lib/repositories/finance/wealthRepository.test.ts`
  - Covers repository-level wealth operations and should receive any new
    stable-ID regression case.

## 4. Phase A: Read-Only Reconciliation

Do this first. It must not mutate local SQLite, Convex, the queue, or the
browser session.

### A1. Capture a redacted baseline

Record only:

- conflict count;
- queue row IDs, table names, operations, retry counts, and error codes;
- local record IDs and, where necessary, short redacted prefixes;
- whether each domain row exists locally;
- whether each referenced parent exists locally;
- the current Cupcake theme and authenticated dev account state.

Do not record encrypted payloads or secret values.

### A2. Inspect the investment asset locally and remotely

For the `finance_investment_assets` row:

1. Read the local row by stable local UUID and by `convex_id`.
2. Record the local `id`, `convex_id`, name, type, symbol/provider, parent group,
   active flag, and timestamps in a redacted diagnostic output.
3. Query the dev Convex record using the stored `convex_id`.
4. Compare the remote record with the local row and the parked update payload.
5. Classify the parked update as one of:
   - **obsolete**: remote already contains the intended values;
   - **safe replay**: local/payload values are the intended values and the
     remote row still exists;
   - **manual review**: local and remote values differ in a way that cannot be
     safely selected automatically;
   - **missing remote**: the remote asset was deleted or never existed.

### A3. Inspect the allocation and parent transaction in both stores

For the `finance_wealth_allocations` row:

1. Read the local allocation by its local ID.
2. Record its transaction reference and any goal, asset, reserve, or recurring
   references without dumping the encrypted queue payload.
3. Check whether the referenced transaction exists locally.
4. Check `sync_id_map` for the transaction's prior Convex ID.
5. Query dev Convex for the transaction using both the local and mapped IDs.
6. Query dev Convex for the allocation using its stable ID or mapped ID.
7. Check whether the referenced allocation targets exist on the server.
8. Classify the result as:
   - **parent exists remotely**: reconcile the local parent/FK mapping and retry;
   - **parent exists locally only**: repair the parent first, then retry the
     allocation after its server ID is known;
   - **allocation exists remotely**: treat the parked insert as obsolete after
     verifying field equality;
   - **neither exists remotely**: the local allocation is orphaned and requires
     an explicit keep/discard decision;
   - **conflicting rows**: stop and request human review.

### A4. Stop conditions

Stop without mutation and report `BLOCKED` if:

- the remote record cannot be identified unambiguously;
- local and remote ownership differs;
- the allocation references a different transaction on the server than the
  local mapping indicates;
- the remote query returns multiple plausible records;
- the intended local change cannot be reconstructed from the local row and
  parked payload;
- a proposed action would delete or overwrite a domain record without explicit
  approval.

## 5. Phase B: Repair The Investment Asset Safely

This is the recommended first mutation because it is mechanical and caused by
an already identified bug. It must be performed only after Phase A confirms the
asset classification.

### B1. Safe replay path

Use the existing repository path, not a raw SQL update and not a direct Convex
insert:

1. Decode the parked payload only in memory through the existing queue crypto
   helper.
2. Confirm its owner and record identity match the local asset and the remote
   asset.
3. Construct an update using the remote Convex ID as the queue `recordId`.
4. Preserve the stable local UUID in the local row; do not replace the local
   primary key.
5. Enqueue the corrected update using the established sync queue mechanism.
6. Trigger one normal push cycle.
7. Confirm the server accepts the update and that no new conflict row appears.
8. Only after successful convergence, mark/remove the old parked queue row as
   obsolete using a narrowly scoped, tested queue-maintenance operation.
9. Pull the record and verify local/server field equality.

The cleanup operation must be idempotent. Re-running it must not create a
second update or delete the domain asset.

### B2. Obsolete-update path

If the remote record already contains the parked payload's intended values:

1. Do not enqueue another update.
2. Verify local values equal the remote values after a pull.
3. Mark/remove only the obsolete parked queue row.
4. Verify the conflict count decreases by exactly one.

### B3. Manual-review path

If local and remote values differ materially, do not choose a winner in code.
Leave the conflict parked and report the exact fields that differ in a
redacted diagnostic. A future keep-local/keep-remote decision must be explicit.

## 6. Phase C: Resolve The Allocation Only After Parent Classification

The allocation must not be repaired by simply changing its `transaction_id` or
deleting it. It is a child row, and the parent may be recoverable.

### C1. Parent exists remotely

1. Confirm the remote parent belongs to the dev account.
2. Confirm whether the local parent row is missing because of a stale local
   snapshot, a local deletion, or a failed prior sync.
3. Pull/reconcile the parent through the normal sync path.
4. Resolve the parent ID through the established `resolveFkField` mechanism.
5. Validate the allocation amount, pillar, purpose, order, and child references.
6. Recreate or update the allocation through `replaceAllocations()` or a
   purpose-built repository method, preserving its domain invariants.
7. Push and verify the allocation is accepted.
8. Retire the old parked insert only after successful remote verification.

### C2. Parent exists locally only

1. Do not push the allocation first.
2. Repair and push the parent transaction through the normal transaction
   repository path.
3. Wait for the parent `sync_id_map` write-back.
4. Re-resolve every allocation foreign key.
5. Recreate the allocation with the resolved parent ID.
6. Verify derived finance data, including balances, summaries, and wealth
   aggregates, after the allocation is accepted.

### C3. Allocation already exists remotely

1. Compare the remote allocation to the local row and parked payload.
2. If equal, classify the parked insert as obsolete and retire only the queue
   row.
3. If different, stop for manual review. Do not overwrite either copy.

### C4. Neither parent nor allocation exists remotely

This is the ambiguous case. The recommended policy for this dev-account cleanup
is **do not silently preserve an orphan**. Ask for an explicit decision:

- **Keep allocation**: restore/recreate the missing parent transaction first,
  then reattach and push the allocation.
- **Discard allocation**: remove the local orphan allocation and retire the
  parked queue row only after recording explicit confirmation.

If the product later needs this for real users, this decision must become a
first-class conflict-resolution flow rather than a maintenance script.

## 7. Phase D: Queue-Maintenance API And Conflict Visibility

Do not expose raw queue deletion from a screen. Add a narrow internal service
only if Phases B/C require it.

### D1. Required service behavior

Create a focused module near the sync queue code, for example
`lib/sync/conflictResolution.ts`, with operations equivalent to:

- `inspectConflicts()` — returns redacted metadata only;
- `retryConflict(queueId)` — validates ownership, status, and record identity,
  then requeues the same logical write using the corrected ID path;
- `discardConflict(queueId, confirmation)` — requires an explicit confirmation
  token and records an audit log before removing/retiring the queue row;
- `markConflictObsolete(queueId, reason)` — allowed only after a successful
  remote equality check.

The service must:

- reject non-conflict queue rows;
- reject queue IDs from another user/client;
- avoid logging decrypted payloads;
- preserve the original queue row or an audit record until the replacement
  write is confirmed;
- be idempotent;
- use the normal repository/sync engine rather than bypassing ownership or
  trigger logic.

### D2. UI scope recommendation

Do not build a full merge editor in the first repair. The immediate goal is to
remove the two stale dev conflicts safely.

After the repair path is proven, add a small settings conflict panel that shows:

- table and human-readable record type;
- operation;
- redacted record identifier;
- last error category;
- retry count and last-attempt time;
- actions appropriate to the record: retry, discard, or inspect.

Do not show encrypted payloads. Do not offer destructive discard without a
confirmation dialog explaining whether the action affects only the pending
write or also removes the local domain record.

## 8. Tests Required Before Any Cleanup

### Repository tests

Add or retain tests for:

- updating an investment asset by stable local ID after `convex_id` write-back;
- queuing that update with the remote Convex ID;
- deleting an investment asset after ID write-back;
- replacing allocations after the parent transaction has a server mapping;
- refusing to create an allocation when its parent cannot be resolved unless
  the repository's documented local-first policy explicitly permits it.

### Sync-engine tests

Cover:

- a parked conflict is not retried automatically;
- a corrected retry changes the queue row to accepted/complete;
- a failed retry remains a conflict and does not duplicate domain rows;
- retry-limit behavior remains unchanged;
- ID write-back refreshes affected readers and does not create a second conflict.

### Conflict-service tests

Cover:

- ownership validation;
- status validation;
- obsolete conflict retirement after remote equality;
- explicit discard confirmation requirement;
- idempotent retry and discard calls;
- encrypted payloads never appear in returned diagnostics or logs.

### End-to-end dev verification

Using the shared authenticated dev browser session:

1. Open `/settings/user` and capture the initial count of two.
2. Execute the approved asset repair.
3. Sync, reload, and verify the asset's intended value is present remotely and
   locally.
4. Confirm the count is one, not zero by accident.
5. Execute the explicitly approved allocation action.
6. Sync, reload, and verify finance summaries, balances, and wealth views.
7. Confirm the count is zero only after both records are actually converged or
   explicitly discarded.
8. Run the relevant axe check for `/settings/user` if UI changes were made.
9. Restore Cupcake theme.

## 9. Verification Gates

Run these in order after implementation:

1. Focused repository and sync tests.
2. `npx tsc --noEmit`.
3. `npm run lint`.
4. Full test suite, compared against
   `docs/tasks/critical-bugfixes-status.md`; any new failure blocks completion.
5. `git diff --check`.
6. Redacted queue and remote reconciliation diagnostics.
7. Browser verification on `/settings/user`, relevant finance screens, and
   any changed route.
8. Final `git status`, review of the complete diff, and confirmation that no
   secrets or decrypted payloads were committed.

## 10. Recommended Commit Sequence

Keep changes independently reviewable:

1. `test(sync): cover conflict classification and stable asset retry`
2. `fix(sync): provide safe retry for pre-fix investment asset conflicts`
3. `test(finance): cover orphan allocation reconciliation cases`
4. `fix(finance): reconcile wealth allocation after parent identity repair`
   or, if explicitly discarded, a narrowly named cleanup commit documenting
   the confirmation and affected queue/domain rows.
5. `feat(settings): expose redacted sync conflict diagnostics` only after the
   repair mechanism has passed the earlier gates.
6. Update `docs/architecture/sync.md` to describe the actual conflict states,
   resolution semantics, and the difference between parked queue rows and
   domain records.

Do not combine the asset repair, allocation policy decision, and UI redesign in
one commit.

## 11. Definition Of Done

- The investment asset conflict is either safely converged or explicitly
  classified as manual review.
- The allocation conflict has an explicit keep/discard outcome; no orphan is
  silently deleted or retained by accident.
- Conflict count matches remaining parked queue rows.
- Local and remote finance records and derived tables are consistent.
- No duplicate transactions, allocations, assets, or summaries were created.
- Tests pass with no failures beyond the documented baseline.
- The dev account remains seeded, populated, authenticated, and usable for the
  next browser audit.
- The final worktree is clean and all commits contain only intentional changes.
