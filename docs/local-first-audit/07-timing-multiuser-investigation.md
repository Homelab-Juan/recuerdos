# Timing & Multi-User Investigation

This document investigates the three findings intentionally left open after
Phases 2a-2e. It is based on the current source, the previous audit documents,
and Convex's documented query semantics. No application code was changed for
this investigation.

## Finding #7 — Cursor Advancement Race

### 1. Concrete scenario trace

Example actors:

- User `u-alba`, device `d-alba-phone`.
- The server's `updatedAt` values and the client `lastPulledAt` value are Unix
  milliseconds.
- Alba's phone has a clock roughly 40 ms ahead of the Convex function clock.

Trace:

1. At `10:00:00.000` (all timestamps in this trace are on the same Unix
   millisecond time scale),
   `d-alba-phone` has `lastPulledAt = 10:00:00.000` and no pending local writes.
   Its local data is otherwise current.
2. At `10:00:00.010`, `SyncEngine.sync()` starts. It pushes nothing and calls
   `ConvexSyncProvider.pull(10:00:00.000)`.
3. At `10:00:00.020`, the Convex action invokes
   `getChangesSinceImpl`. The internal query gets one consistent Convex read
   snapshot and evaluates all table loaders with `updatedAt >=
   10:00:00.000`. No matching row exists, so it returns `results: []`.
4. The empty response is delayed by the network or event loop until
   `10:00:00.080`.
5. At `10:00:00.060`, while the query response is in flight, Alba uses
   `d-alba-laptop` to create a new expense: `{userId: "u-alba", amount: 42,
   kind: "expense", dayKey: "2026-08-01"}`. The laptop pushes it through
   `applyChanges` at `10:00:00.065`; the server inserts it with
   `updatedAt = 10:00:00.066` and bumps Alba's watermark.
6. The phone receives the earlier empty response at `10:00:00.080`.
   `ConvexSyncProvider.pull` has no changes and no skipped ciphertext, so it
   sets `timestamp = Date.now()` on the phone, for example `10:00:00.120`.
   `SyncEngine.pull` persists `lastPulledAt = 10:00:00.120` even though the
   server snapshot was taken before the expense existed.
7. A later phone pull asks for `updatedAt >= 10:00:00.120`. The expense has
   `updatedAt = 10:00:00.066`, so the range query never returns it. The phone
   can therefore remain without Alba's expense indefinitely under the cursor.
8. If the phone's watermark watch observes the laptop's watermark change, the
   callback starts another sync, but that sync uses the already advanced cursor
   and still does not find the expense. The notification causes a retry, not a
   rewind.
9. The user-visible result is device divergence: the laptop and server show a
   42-unit expense while the phone's SQLite-backed transaction list does not.
   The 300-second interval has the same problem because it starts after
   `10:00:00.120`.

The example does not require an inaccurate clock. If the empty response is
handled at `10:00:00.080` and the server write commits at `10:00:00.090`, the
client can still advance past it if the client timestamp used for the cursor is
later than the write's server `updatedAt`. A clock ahead of the server merely
makes the window and the skipped range larger.

There is also a page-level variant. `getChangesSinceImpl` uses a table/offset
cursor and re-runs the table query for every page. A write can land after one
page's snapshot and before the next page's snapshot. The current offset scheme
does not establish a single upper bound for the whole multi-page pull, so a
future change can affect ordering and page membership. The documented finding
is specifically the empty-page/client-clock race; a complete cursor fix should
consider this multi-page behavior too.

### 2. Current mitigations and actual coverage

- **Watermark subscription:** `watch` reads the caller's watermark and the
  watermarks of users who granted access. A write that bumps a relevant
  watermark can cause another sync while the client is connected and the
  WebSocket is active. This does not repair an advanced cursor: the follow-up
  pull starts at the same too-high value. It can only recover if some separate
  path rewinds the cursor, such as a full restore, or if the missed record is
  subsequently updated with a new timestamp. The current watermark callback is
  therefore a trigger, not a lower-bound safety mechanism.
- **Five-minute backstop:** `useSyncEngine` starts `SyncEngine` with
  `300_000` ms. It covers missed callbacks, app sessions that reconnect, and
  ordinary eventual changes whose timestamps are not below the cursor. It does
  not cover the race shown above because every later pull uses the bad cursor.
- **App activation sync:** returning to the foreground calls `engine.sync()`.
  It has the same cursor limitation.
- **Ciphertext rewind:** if a pull skips encrypted rows, the provider rewinds
  to one millisecond before the earliest skipped row. This protects rows that
  were actually present in the response but could not be decrypted. It does
  not run for an ordinary empty page.
- **Inclusive `gte`:** rows exactly at the cursor are eligible. This protects
  equal-timestamp ties, but not a row whose server timestamp is below a client
  timestamp stamped after the query snapshot.
- **Server timestamp injection:** normal `applyChanges` writes use one
  `Date.now()` value inside the mutation via `cleanPayload`, and legacy writes
  were updated in Phase 2b. This makes normal rows indexed and discoverable;
  it does not make the client-derived empty-page cursor safe.
- **Full restore:** `pullAll()` resets `lastPulledAt` to zero. It can recover a
  skipped row if a user or maintenance flow actually performs a restore. It is
  not an automatic recovery path for normal sync.

Convex semantics help define the boundary but do not close it. Convex documents
that all reads in one query call use one logical timestamp and that concurrent
writes do not affect that query's result. Convex also documents that
`Date.now()` in a function is frozen at function execution start (and is not a
database commit sequence). The current query creates `const now = Date.now()`
and uses it only as `serverTimestamp` on returned rows; it does not return a
snapshot upper bound. There is no source-visible query API here that exposes a
monotonic "read snapshot commit timestamp" suitable as a cursor. `_creationTime`
is a document creation timestamp, not a global read watermark, and
`updatedAt` is an application field.

References: [Convex query consistency](https://docs.convex.dev/functions/query-functions),
[Convex time semantics](https://docs.convex.dev/functions/runtimes), and
`convex/sync/index.ts` (`getChangesSinceImpl`, `toSyncRow`).

### 3. Candidate fix strategies

#### Strategy 7-A — Return an explicit server upper bound

Have the pull response carry a server-generated upper-bound cursor, computed at
the start of a pull invocation (or by a server-side sync-watermark/sequence
mechanism), and persist that value instead of the client's `Date.now()`. The
query must use a bounded range such as `since <= updatedAt <= upperBound`, or
the protocol must guarantee that the returned bound is at least the snapshot
used for every page. A multi-page pull would need to retain the same bound in
its cursor.

- Fixes the empty-page race and gives all pages one consistent cutoff if the
  bound is tied to the query snapshot.
- Does not by itself solve rows written without `updatedAt`, truncated shared
  snapshots, missing tombstones, or a bad client cursor already persisted in
  the field. A migration or one-time rewind is needed for clients already
  affected.
- Current Convex source does not expose a documented snapshot timestamp. A
  simple `Date.now()` returned by the query is only a function-start wall-clock
  value, not a proven database upper bound. The robust version therefore needs
  a server-maintained sequence/watermark or an explicitly validated Convex
  primitive, not just moving `Date.now()` into the query.
- This changes the pull wire protocol (`PullResult`, provider, action return
  shape, and likely cursor encoding). Older clients ignore an extra response
  field, but older clients continue to use the unsafe behavior; a fixed server
  cannot protect them without retaining compatibility behavior. Existing
  clients calling the same action should continue to function if the old fields
  remain.
- It is a medium-to-large change because page cursors, upper-bound lifetime,
  and server sequence storage must agree. It is independently testable with a
  deterministic test that inserts a row between two controlled query steps and
  asserts the row is returned on the next bounded pull.

#### Strategy 7-B — Use a conservative overlap window

On every pull, query from `lastPulledAt - N` rather than exactly
`lastPulledAt`, and keep the existing client timestamp advancement. Upserts are
already idempotent, so overlapping rows are harmless. `N` could be a fixed
window such as one minute, or a configured duration based on observed clock and
network skew.

- Covers writes that occur during the pull and most clock-skew cases, provided
  the write's server timestamp remains within `N` of the stored cursor. It also
  recovers many already-skipped rows on the next pull.
- Residual risk is unbounded delay/skew: a paused app, long network queue,
  device clock jump, or server outage longer than `N` can still skip a row.
  More overlap increases reads and duplicate upserts across all 26 tables.
- No schema change and no required wire-protocol change. The client/server
  contract changes only in the meaning of `since`; old clients remain unsafe,
  but a client-only rollout is possible. The server's indexed `gte` queries
  continue to work.
- This is a small, reversible change, although every consumer of a cursor must
  be checked so the overlap is not applied twice or lost between pages.
- A deterministic test can set `lastPulledAt`, inject a write just after the
  prior query, and assert the overlap returns it. Testing the selected `N`
  against real production timing requires telemetry; no static reading can
  prove a chosen duration is sufficient.

#### Strategy 7-C — Never advance an empty pull, or retry it from the old cursor

If a page has no decoded changes, leave `lastPulledAt` unchanged, or issue one
immediate second pull from the same cursor before advancing. A stronger version
advances only after a non-empty page and uses the maximum returned server row
timestamp for the final page.

- Not advancing an empty page removes the exact empty-page race: a later pull
  will re-read the same range and find a write that landed after the empty
  snapshot. A retry reduces the latency of ordinary no-change pulls while
  retaining a fallback.
- It does not solve a race after a non-empty page when a later page or the final
  client stamp moves beyond a concurrent write. It can repeatedly scan empty
  tables and produce extra traffic; with the current 26-table offset protocol,
  the distinction between an empty intermediate page and end-of-pull must be
  handled carefully.
- No schema change. The provider/engine behavior changes, but the wire shape
  can remain unchanged. Older clients remain exposed.
- The no-advance variant is small and independently revertible. A full retry
  policy touches pull-loop control flow and needs care around partial progress.
- A deterministic race test is straightforward for the empty-page case. It
  cannot prove safety for all non-empty multi-page interleavings without a
  model-based test of cursor/page behavior.

#### Strategy 7-D — Defensive detection and forced recovery

Keep the current protocol, but log pull start/end times, cursor, returned
server timestamps, watermark values, and the duration of empty pulls. Add a
periodic or threshold-triggered recovery pull from an older cursor (or full
restore) when a suspicious watermark change occurs without returned rows.

- Improves observability and can recover some incidents. It is useful if the
  team needs production evidence before changing the protocol.
- It cannot prove that no data was skipped and can still miss a row if the
  trigger is not observed. Logging does not repair a permanently advanced
  cursor. A forced rewind can also cause large duplicate pulls.
- No schema change; mostly client logging and recovery policy. It is the
  smallest blast radius and is compatible with old servers, but it is not a
  correctness fix.
- Tests can verify that the diagnostic event and rewind trigger fire for a
  synthetic suspicious sequence. Actual frequency and recovery success require
  runtime telemetry.

### 4. Risk if left unfixed

The triggering flow is ordinary: every connected device performs empty pulls,
and another device can write during any pull. The race interval is normally
short, so static code cannot establish that it happens often in production;
there is no existing metric for it. It is not merely a contrived authorization
case, however. A slow mobile connection, background/foreground transition,
server load, or client clock ahead of the server makes the interval materially
larger.

The consequence is high severity but low measured frequency: a silently missing
transaction or update, with no retry once the cursor is ahead. The watermark
watch makes a missed change more likely to cause a prompt retry, but because the
retry keeps the advanced cursor it does not establish recovery. A full restore
can repair it, but ordinary users are unlikely to initiate one because the UI
does not expose this as an error.

### 5. Interactions

- Fixing #10 would generate more watermark-triggered pulls for owners and other
  grantees. That increases the number of pull attempts, and therefore the
  number of opportunities for the #7 timing window, but it also reduces the
  time a missing change remains invisible when a pull is safe. It does not make
  an already advanced cursor safe.
- Fixing #12 case 2 may update cycle and summary documents in the same mutation
  as a transaction. Those derived writes can cause additional watermark-driven
  pulls. A #7 race could then hide either the transaction or its derived rows
  on another client, although a later transaction pull may rebuild some local
  data.
- The Phase 2e FK remapping fixes affect same-batch push ordering, not pull
  cursor advancement. A transaction referencing a newly inserted account can
  now be accepted, but #7 can still hide that transaction from another device.
- The Phase 2c shared-child fix and Phase 2d truncation logging do not change
  cursor safety. A missed shared child can be caused by #7, #9, or the distinct
  shared-loader behavior; logs alone cannot distinguish all three without
  cursor telemetry.

## Finding #10 — Watermark Fan-Out Gap

### 1. Concrete scenario trace

Actors:

- Owner `u-ana` owns account `acct-A`.
- Grantees `u-bruno` and `u-carla` have active account grants from Ana.
- `d-bruno-phone` is Bruno's device; `d-ana-phone` and `d-carla-tablet` are
  connected and have already pulled through timestamp `12:00:00.000`.

Trace:

1. At `11:59:59.000`, Ana shares `acct-A` with Bruno and Carla. The grant
   mutation bumps Ana, Bruno, and Carla watermarks. All three devices pull the
   account and its existing transactions. Their local copies contain no new
   transaction after `12:00:00.000`.
2. At `12:00:10.000`, Bruno records a 75-unit expense on `acct-A` while
   `d-bruno-phone` is offline. The local repository writes the transaction
   locally and queues it with `payload.userId = "u-ana"` or the account-owner
   identity used by the shared-write flow; the exact ownership field is
   important because `applyChanges` permits a grantee to submit a transaction
   claiming the account owner only after verifying the account grant.
3. At `12:00:20.000`, Bruno reconnects. `ConvexSyncProvider.push` calls
   `applyChanges` as authenticated user `u-bruno`. The mutation resolves
   `accountId = acct-A`, sees `acct-A.userId = u-ana`, verifies Bruno's grant,
   inserts the transaction with `updatedAt = 12:00:20.010`, and adds the
   record to `accepted`.
4. At the end of the mutation, the current code calls `bumpWatermark(ctx,
   userId)` where `userId` is Bruno. It does not call
   `bumpWatermarksForResource(ctx, "account", acct-A)`, and the ordinary
   transaction branch does not add Ana or Carla to `granteeWatermarkIds`.
5. Bruno's own `sync_watermarks` row changes, so Bruno's watch fires. His next
   pull sees the accepted transaction because he is a grantee of Ana's account
   and the transaction is in the shared-account loader.
6. Ana's watch reads Ana's watermark; it did not change. Carla's watch reads
   Carla's own watermark and Ana's owner watermark; neither changed. Neither
   device receives a callback. Their 300-second backstop and app activation
   remain the only automatic triggers.
7. If Ana opens the app before an unrelated owner-side write, her local SQLite
   ledger still omits Bruno's 75-unit expense. Carla likewise sees a stale
   shared account. Ana may see a stale balance/summary until a pull occurs.
8. At `12:04:59`, an unrelated action bumps Ana's watermark, or at `12:05:20`
   the backstop fires. A pull then discovers the transaction because its
   `updatedAt` is in range. The bug is delayed visibility rather than a
   permanently unqueryable row in this scenario.

The same gap applies when Bruno creates a category, store, recurring row, or
other entity associated with Ana's shared account. If a row is instead stored
with `payload.userId = "u-bruno"`, the owner-side cascade in the pull code is
intended to return some such rows to Ana, but the watermark fan-out is still
missing and Carla is not notified by Bruno's watermark because she watches Ana.

### 2. Current mitigations and actual coverage

- **Owner-originated ordinary writes:** When Ana pushes a transaction, the
  mutation bumps Ana. Ana's and all grantees' watch queries read Ana's
  watermark, so Bruno and Carla are notified. This covers the common owner
  flow.
- **Legacy direct finance mutations:** `createTransaction`, `updateTransaction`,
  recurring, loan, split, account, category, store, budget, and budget-rule
  paths call `bumpWatermarksForResource` in relevant places. Those paths can
  notify resource grantees even when the caller is the owner. They are not the
  `applyChanges` path used by migrated local repositories, and the helper only
  bumps grantees, so the caller's own watermark is normally bumped separately.
- **`share_grants` special handling in `applyChanges`:** grant inserts/updates/
  deletes collect grantee IDs and bump them. This covers grant membership
  changes, not ordinary rows written by a grantee.
- **Owner-side cascade:** `loadSharedFinanceEntities` can load categories and
  stores created by grantees on an owner's account by traversing the owner's
  grants and transactions. This is a pull-side coverage path; it does not
  trigger the pull and is subject to the existing 300-row cascade cap.
- **Five-minute backstop and app activation:** these eventually pull the row if
  the client remains authenticated and the cursor is safe. They explain why
  the example often resolves within five minutes rather than remaining
  permanently stale.
- **Phase 2c shared-child loading:** loan children and split items are now
  included for grantees when a pull occurs. This fixes what a pull returns, not
  when a grantee-originated change causes the owner or another grantee to pull.
- **No general server fan-out:** `bumpWatermarksForResource` is a straightforward
  reusable helper. It queries `listGrantsForResource` by resource type and ID
  and bumps every distinct grantee. `applyChanges` already knows the resolved
  account ID in the transaction insert branch and could call it there. The
  awkwardness is semantic coverage: every ordinary table branch that can be
  reached through shared access would need a correct resource type/ID, and
  owner-vs-grantee ownership must be resolved before choosing the resource.

### 3. Candidate fix strategies

#### Strategy 10-A — Reuse `bumpWatermarksForResource` in `applyChanges`

After each accepted shared-capable write, resolve its affected finance resource
and call the existing helper. For transactions, the account is already loaded
for authorization, so `finance_transactions` can call
`bumpWatermarksForResource(ctx, "account", account._id)`. Similar mapping would
be needed for recurring/loan/split/category/store/budget-rule writes, including
old and new accounts on moves or updates. The caller's own watermark remains a
separate bump.

- Fixes the demonstrated owner and all grantees being notified for transaction
  writes through `applyChanges`, and can cover other branches if their resource
  mapping is complete.
- Residual risk is omission or wrong resource mapping in a less common table,
  writes that affect two resources, deletes after the resource lookup is gone,
  and non-finance sharing semantics. It does not fix #7, so a notified client
  can still miss the row due to cursor advancement.
- No schema change and no wire-protocol change. Server-only change, with the
  existing grant indexes and helper. Older clients benefit when they push to
  the fixed server; old servers remain unfixed.
- A transaction-only version is small and independently revertible. A complete
  all-table version touches many switch branches and needs an inventory of
  affected resource IDs, especially update/delete operations.
- Convex tests can seed A/B/C, push as B through `applyChanges`, assert all
  relevant watermark timestamps increase, and assert no unrelated user's
  watermark changes. Separate tests can cover moves and deletes.

#### Strategy 10-B — Return affected user IDs from `applyChanges` and notify by identity

Have each branch calculate the users whose local replicas may be affected, such
as the resource owner plus every active grantee, and bump those users in the
same mutation. This can use a shared helper, but the protocol-level policy is
explicit rather than relying on the caller's identity. The current
`granteeWatermarkIds` set could be generalized to an `affectedWatermarkIds`
set.

- Fixes both owner- and grantee-originated writes if the affected-user set is
  complete. It can naturally include both old and new resources on a moved
  transaction and both sides of a grant change.
- Residual risk is the same resource-discovery problem as Strategy 10-A, plus
  possible transaction-limit cost when a resource has many grantees. It also
  does not make the watch itself a data transport; the pull still has to be
  correct.
- No schema or client wire change. All work is in `applyChanges` and reusable
  server helpers.
- A generic framework is larger than a direct transaction fix because every
  accepted branch must declare affected resources. It is not a one-call patch
  for arbitrary tables.
- A table-driven test matrix can verify owner, one grantee, two grantees,
  multiple grants on one resource, and an unrelated user's non-notification.
  The matrix can also compare the affected set with the rows visible through
  `getChangesSinceImpl`.

#### Strategy 10-C — Use a shared-resource change queue or global change signal

Instead of maintaining per-user watermark fan-out, add a server-side resource
change sequence (or append-only change log) keyed by resource. Pull/watch state
would consult changes for resources the user can currently access. A grantee
write would append one resource event; all users discover it through their
resource subscriptions or their next pull.

- Fixes the class of fan-out omissions and can make resource-specific changes
  auditable. It can also support more precise invalidation than one user
  watermark.
- Residual risk includes grant changes, revocation, tombstone visibility, log
  retention, resource-to-table mapping, and the existing cursor race. It is a
  new synchronization protocol rather than a narrow watermark repair.
- Requires schema/table changes, new indexes and pull/watch logic, and likely
  client protocol changes. Older clients would continue using existing
  watermarks and would not benefit fully.
- Not safely incremental as a single small fix unless introduced as an
  additional notification path first. It needs load and retention analysis.
- It is testable with a multi-user Convex integration suite and property tests
  for grant/revoke visibility, but operational correctness also requires
  testing retention and concurrent permission changes.

#### Strategy 10-D — Keep the current behavior and improve delayed-change evidence

Log accepted `applyChanges` writes with caller, payload owner, affected account
or resource, current owner, and whether any grantee fan-out occurred. Optionally
let the 300-second backstop remain the only recovery path.

- Useful for measuring whether grantee-originated writes are common and which
  resource branches are affected. It does not require guessing ownership
  semantics before collecting evidence.
- Does not provide prompt notification and does not fix stale owner/grantee
  views. Logs may also fail to show users who never reconnect to pull.
- No schema or protocol change; minimal server blast radius. It is compatible
  with old clients and servers only if deployed as a server logging change.
- Independently testable as a source/behavior contract for log emission, but
  production frequency and user impact require runtime data.

### 4. Risk if left unfixed

This is an existing common flow, not a contrived one, if shared-account users
are allowed to create transactions locally. The code explicitly authorizes a
grantee to push a transaction whose `payload.userId` is the account owner after
checking the grant, and Phase 2e notes that local offline shared writes are a
real path. Static reading cannot determine how often users actually write on
someone else's shared account, nor whether deployed clients use the owner ID
or grantee ID for every entity type.

For each affected write, the expected data is eventually discoverable by a
later pull as long as `updatedAt` is present and #7 has not advanced the
cursor. The immediate risk is stale owner and peer-grantee UI, account balances,
transactions, and derived local views for up to the 300-second backstop or
until another owner-visible event. This is lower than permanent loss but is a
real multi-user consistency violation. The risk is higher for users who leave
the app open and expect watch-driven updates, and lower for users who frequently
foreground the app.

### 5. Interactions

- Fixing #10 increases proactive pull frequency for owners and peer grantees.
  That improves latency but increases exposure to #7's short race window. A
  robust #10 fix should therefore not be evaluated without either observing
  cursor behavior or pairing it with a #7 mitigation.
- If #7 remains, fan-out can turn an invisible-for-minutes change into a
  promptly triggered but still missed pull when the cursor is already too
  high. Notifications and data correctness are separate properties.
- #12 case 2 makes fan-out more valuable: a grantee's synced transaction may
  update server cycle/summary derived data, so the owner and other grantees
  need to learn about both the transaction and its derived effects. Conversely,
  a missing fan-out can leave them stale even if the server-side derived data
  is correctly maintained.
- Phase 2e's FK remapping fixes same-batch acceptance, including transaction
  references to newly created accounts/categories. They do not notify affected
  users. A newly shared account plus a grantee-created transaction can therefore
  combine grant propagation, FK remapping, #10 notification delay, and #7
  cursor risk.
- Phase 2c's split-item loader and Phase 2d's truncation logs improve the
  content of a later pull. They do not cause that pull or remove the 300-row
  owner-cascade limit.

## Finding #12 Case 2 — Sync-Applied Transactions Bypass Convex Cycle Accumulation

### 1. Concrete scenario trace

Actors and data:

- Owner `u-diego`; device `d-diego-phone` is offline.
- Credit account `acct-credit` has type `credit`.
- Open recurring cycle `cycle-open` has `creditAccountId = acct-credit`,
  range `[2026-08-01, 2026-08-31)`, `cycleStatus = "open"`, and `amount = 100`.
- The transaction is a 50-unit expense on `2026-08-10`.

Trace:

1. At `09:00:00`, Diego creates the 50-unit expense on `d-diego-phone`.
   `transactionRepository.create` inserts it into local SQLite and Phase 2b's
   `applyTransactionTriggers` increases the local `finance_recurring.amount`
   from 100 to 150. It also updates local account balance and monthly summary.
   A transaction insert is queued for sync; the derived cycle patch is local
   derived state and is not separately queued.
2. At `09:00:05`, the phone remains offline, so Convex still has the old
   transaction set and `cycle-open.amount = 100`.
3. At `09:02:00`, Diego opens `d-diego-laptop`, which has the same account and
   an older local cycle value. It pushes the queued transaction through
   `applyChanges` as an insert. The mutation inserts the transaction with
   `updatedAt = 09:02:00.010` and accepts it.
4. The current `finance_transactions` branch does not call
   `applyTransactionToCreditCardCycle`, `applyTransactionDiffToCycles`, or the
   Convex trigger wrapper. It also does not invoke the summary trigger wrapper.
   At commit, Convex has the new transaction but still has
   `cycle-open.amount = 100`. The server's monthly summary and account-balance
   derived documents are likewise not updated by this raw sync branch.
5. At `09:02:01`, the laptop pulls the transaction. Its local pull path notices
   a transaction and runs `rebuildFinanceAccountBalances` and
   `rebuildFinanceMonthlySummaries`; it does not rebuild local credit-cycle
   accumulation. The laptop therefore may retain its old local cycle amount
   or have the stale server cycle row overwrite the 150 value, depending on
   which rows arrived and local state.
6. At `09:03:00`, a dashboard or server-side billing-cycle operation reads
   `cycle-open.amount` from Convex and displays 100, even though the ledger now
   contains the 50-unit expense. The owner may see a wrong open-cycle total on
   another device or through a remaining Convex-backed path.
7. At `09:04:00`, Diego edits the transaction through a legacy direct Convex
   update path. That path invokes `applyTransactionDiffToCycles`; it subtracts
   the old contribution and adds the new one. If the old transaction was 50 and
   the new value is 60, it can move the cycle from the stale 100 to 110 rather
   than the correct 160, because the original sync insert contribution was
   never recorded.
8. A delete has the corresponding problem: the delete sync branch removes the
   transaction but does not reverse its cycle contribution. If the cycle had
   been correct before the sync insert, it remains overstated after a synced
   delete.

The scenario is not limited to the originating device. A transaction created
locally on one device and delivered to another through `applyChanges` is the
normal cross-device sync path. The condition that makes the derived error
visible is a credit account with a cycle and a server/device reader that relies
on Convex's denormalized cycle fields.

### 2. Current mitigations and actual coverage

- **Phase 2b local trigger port:** local create/update/delete paths now mirror
  the Convex cycle math in `lib/repositories/finance/triggers.ts`. It covers
  the originating SQLite database, including open, closed/late, and
  pending-payment cases. It does not write Convex and does not enqueue the
  derived cycle patch.
- **Pull-side local rebuilds:** after any pull containing transactions,
  `SyncEngine` rebuilds local account balances and monthly summaries. It does
  not rebuild cycle accumulation. Therefore two of the three derived areas
  mentioned in the original finding are repaired locally after a transaction
  pull only if their rebuild inputs are complete; the cycle remains a gap.
- **Legacy direct Convex transaction paths:** `createTransaction` explicitly
  calls `applyTransactionToCreditCardCycle`; `updateTransaction` calls the
  diff helper; delete calls the reverse helper. The custom finance mutation
  wrapper also registers account-balance and summary triggers. These paths
  cover direct legacy writes, not raw `applyChanges` writes.
- **Server timestamp and watermark fixes:** Phase 2b ensures the synced
  transaction is indexed and the watermark can trigger a pull. They improve
  delivery of the source row, not maintenance of its server-side derived
  fields.
- **Cycle helper input sufficiency:** `applyTransactionToCreditCardCycle` needs
  the transaction's Convex `_id`, `accountId`, `amount`, `kind`, `dayKey`,
  `occurredAt`, and `userId`. The sync insert branch has all of these after the
  insert: `ctx.db.insert` returns the new transaction ID, and the payload
  contains the remaining fields. It also needs additional reads (account type,
  current transaction flag, open/closed/pending cycle, and possibly payment
  transaction), all available through the same `MutationCtx`.
- **Same Convex transaction:** the helper accepts `MutationCtx` and is designed
  to run atomically with the transaction write. `applyChanges` is itself a
  Convex mutation and its `ctx.db` is the appropriate context. Calling the
  exported helper directly is technically feasible; calling the custom
  `finance/functions.ts` wrapper from `applyChanges` is not the minimal route,
  because that wrapper is a separate mutation decorator and its trigger setup
  is not automatically applied to raw `ctx.db` writes.
- **Local/Convex logic reuse:** Phase 2b's `computeCycleAccumulationOps` and
  `applyTransactionToCreditCardCycles` are independent Drizzle code. They
  mirror the Convex helper but cannot be imported into Convex repositories or
  run against `MutationCtx`. The two implementations can share documented
  test vectors or a future platform-neutral pure math module, but the current
  fix would require an independent Convex-side call/path.

### 3. Candidate fix strategies

#### Strategy 12-A — Call the Convex cycle helper in the sync transaction branch

For a `finance_transactions` insert, insert the cleaned transaction, construct
the `CycleAttributionTx` from the inserted ID and resolved payload, and call
`applyTransactionToCreditCardCycle(ctx, tx, +1)`. For update, capture the old
document, patch the transaction, and call `applyTransactionDiffToCycles`; for
delete, capture the old document, delete it, and call the helper with `-1`.
The helper runs in the same Convex mutation and its writes roll back with the
transaction if it fails.

- Fixes the server-side cycle accumulation for sync insert/update/delete,
  including the late and pending-cycle branches implemented in the helper.
  It also makes a later legacy update/delete diff start from a correct base.
- It does not automatically add account balances or monthly summaries unless
  the sync branch also invokes equivalent trigger logic. It may expose
  existing assumptions around `payload.userId` versus the account owner when
  bumping the cycle helper's user watermark. It must handle transactions that
  are rejected before insertion and transactions with remapped account IDs.
- No schema or client wire change. The Convex sync mutation and tests are the
  main blast radius. The helper's reads/writes add Convex transaction work and
  potential contention on cycle documents.
- An insert-only change is small and independently revertible. Full parity for
  update/delete touches three existing switch branches and needs old-document
  construction for diff semantics.
- A deterministic Convex integration test can push a transaction through
  `applyChanges` into a seeded credit account/cycle and assert the cycle amount,
  attribution flag, watermark, and rollback behavior. Separate tests should
  cover same-batch account FK remapping and a transaction whose account already
  exists.

#### Strategy 12-B — Route sync transaction writes through a shared transaction service

Extract a non-decorated Convex helper that owns the full transaction lifecycle:
authorization, insert/update/delete, summary/account triggers, cycle
accumulation, and resource watermarking. Both legacy public mutations and
`applyChanges` call the helper with their current `MutationCtx` rather than
duplicating calls around raw `ctx.db` operations. The custom trigger wrapper
could remain for other tables, or its transaction trigger could be folded into
the shared service.

- Provides one authoritative server-side transaction lifecycle and can fix
  cycle, balance, summary, and watermark divergence together. It reduces the
  chance that future paths omit one derived operation.
- Larger refactor risk: legacy mutations have different authorization,
  split-finalization, ownership, and error behavior. Trigger ordering and
  double-application must be proven carefully. It does not fix the independent
  local/Convex implementation drift unless pure test vectors or shared logic
  are introduced.
- No required schema or client protocol change, but many Convex call sites and
  tests are affected. It is a high blast-radius server refactor.
- Not a single small change. It can be staged by extracting an internal helper
  first, then migrating one path at a time, but partial migration must avoid
  running both the helper and trigger for the same transaction.
- Strongly testable with parity tests: run the same create/update/delete cases
  through legacy and sync entry points and compare transaction, balance,
  summary, cycle, and watermark documents. Static source checks can also guard
  against raw transaction inserts outside the service.

#### Strategy 12-C — Rebuild cycle accumulation from transactions after sync

After a sync-applied transaction, schedule or run a Convex rebuild for the
affected credit account/cycle. The rebuild would derive the cycle amount from
all qualifying transactions rather than applying a delta. A scheduled rebuild
could batch multiple synced transactions; an inline rebuild could be atomic
with `applyChanges` but may read many rows.

- Corrects drift even when a previous sync write was missed, duplicated, or
  applied out of order. It can be a useful repair mechanism for existing bad
  cycle amounts, not only a new-write fix.
- A scheduled rebuild leaves a temporary wrong value and can race with cycle
  close/payment operations unless it uses the same lifecycle invariants. An
  inline full scan increases transaction reads and may exceed Convex limits for
  large histories. Reconstructing closed/late payment adjustments and
  `cycleAttributionStatus` requires more than summing the open range.
- No client protocol change, but likely needs a server-side repair marker,
  scheduling, or indexes. It may touch schema only if jobs need durable state.
- A targeted inline rebuild is medium complexity; a robust scheduled repair
  system is larger and not a small independently revertible change.
- Tests can seed inconsistent derived data and assert convergence to a known
  ledger. Concurrency tests are needed around cycle close, late transactions,
  and payment creation; static reasoning alone is insufficient for the
  scheduled variant.

#### Strategy 12-D — Detect drift and leave the server value unchanged

Add a consistency check or diagnostic log when a sync-applied transaction targets
a credit account, recording the transaction ID, account, cycle, and current
cycle amount. Optionally expose a maintenance mutation to rebuild a selected
account. Do not change the sync write path automatically.

- Makes the currently silent divergence observable and provides a manual repair
  path. It is useful if production readers no longer depend on Convex-derived
  cycle values and the team wants evidence before a server write change.
- It does not make the value correct at write time, and it relies on someone
  running repair. It also does not address account balances or summaries.
- Minimal server-only change, no schema/protocol change, and compatible with
  old clients. A durable repair queue would increase scope.
- Source and integration tests can verify diagnostics for credit transactions
  and no diagnostics for non-credit transactions. Production impact still
  requires logs and comparisons with ledger-derived values.

### 4. Risk if left unfixed

The source transaction path is common: every local repository transaction
insert/update/delete is eventually pushed through `applyChanges` on another
device or after reconnect. The problematic derived field is only relevant to
credit accounts with billing-cycle rows, so the exact affected population is
smaller than all transactions. Static reading cannot determine how many users
have active credit cycles or whether remaining production screens read Convex
cycle fields versus local SQLite.

The inconsistency is directly reachable, not hypothetical. A server transaction
row can be correct while `finance_recurring.amount` remains stale. The impact
is an incorrect open-cycle total, incorrect later payment amount or balance
adjustment, and incorrect results from any legacy/server dashboard or job that
trusts the denormalized field. A later legacy update can compound the error
because its diff assumes the original contribution was applied. The local
originating device is protected immediately by Phase 2b, but that protection
can be overwritten or contradicted by pulled stale server cycle data.

### 5. Interactions

- **#10:** if a grantee creates a transaction on Ana's credit account, the
  server-side cycle mutation and watermark fan-out are both relevant. Without
  #10, Ana and Carla may not pull the transaction or derived cycle row
  promptly. Without #12 case 2, even a prompt pull cannot make the Convex cycle
  amount correct.
- **#7:** if #12 updates the transaction and cycle in one mutation but a client
  advances its cursor past the pull snapshot, it can miss both rows. A later
  local rebuild currently covers account balances/monthly summaries only, not
  cycles, so #7 can leave the local cycle wrong as well.
- **Phase 2b:** the local cycle implementation is intentionally a separate
  mirror. Once #12 is fixed, server and local cycle math should be tested with
  identical vectors, especially branch (b) closed-cycle payment adjustment and
  branch (b') pending payment. Fixing only the server call does not remove
  future drift if the two implementations diverge.
- **Phase 2e FK remapping:** the sync insert may resolve a newly created
  account's client UUID to a real Convex ID before the cycle helper runs. The
  helper must receive the resolved account ID, not the original UUID. A fresh
  credit account and transaction in one batch can therefore exercise both FK
  remapping and cycle accumulation.
- **Derived trigger paths:** invoking the custom `finance/functions.ts` wrapper
  in addition to a direct cycle helper could double-apply account/summary
  changes or cycle deltas if both paths become active. Any strategy that uses
  the wrapper must establish one trigger owner. The current raw sync path avoids
  double application but omits all three server-derived updates.

## Cross-Finding Interactions

- **Notification is not delivery, and delivery is not derived-data repair.**
  #10 controls whether a device is prompted to pull; #7 controls whether the
  pull cursor can safely discover the row; #12 case 2 controls whether the
  server's credit-cycle denormalization reflects a transaction that was
  accepted. Fixing only one layer leaves the other failures possible.
- **More fan-out means more timing exposure.** A complete #10 fan-out causes
  more immediate pulls than the current backstop-only behavior. This reduces
  stale duration but increases the absolute number of pull attempts and thus
  opportunities for #7's race. An overlap or server-bound cursor is valuable
  before interpreting increased pull activity as stronger correctness.
- **A single shared credit-account write can hit all three findings.** Bruno can
  create a transaction on Ana's shared credit account; Phase 2e can remap a
  fresh account ID in the same batch; #12 can omit the server cycle delta; #10
  can notify only Bruno; and #7 can cause Ana's eventual pull to skip the
  transaction. The resulting symptoms can look like one stale UI issue while
  having three independent causes.
- **Existing fixes narrow but do not collapse the failures.** Phase 2b's local
  cycle trigger makes the originating SQLite device look correct, Phase 2c's
  child loading makes later shared pulls more complete, Phase 2d's logs expose
  truncation rather than repair it, and Phase 2e's remapping makes same-batch
  references valid. None of those changes establishes a server pull upper
  bound, general watermark fan-out, or Convex-side cycle accumulation for raw
  sync writes.
