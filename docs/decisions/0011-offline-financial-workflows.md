# ADR 0011 — Offline financial workflows: outbox scope, replay, retention, logout, working set (M9)

## Status

Accepted and implemented (M9 / Roadmap Milestone 7), except the
real-device iOS finance runbook, which is **NOT RUN — owner verification
required** (see D10). Builds on ADR 0002/0003/0008; normative contract:
[OFFLINE_AND_SYNC.md](../../OFFLINE_AND_SYNC.md),
[API_CONTRACT.md](../../API_CONTRACT.md) §1.5/§1.6/§2. Resolves U-17,
U-18 and U-19 ([SPECIFICATION_REVIEW.md](../SPECIFICATION_REVIEW.md) §3d).

## Context

M7 shipped finance collections read-mirrored into principal-scoped OPFS
persistence with **online-only** writes and no finance outbox. M8
hardened the server projections (ADR 0010). Money movement now needs
the durable offline behaviour ADR 0008 promised: create/edit/void/
transfer queued on-device, delivered at-least-once with exactly-once
effect, reconciled against server authority, and never replayed under
another principal. The installed executor is
`@tanstack/offline-transactions` 1.2.1 (verified against its shipped
TypeScript declarations and implementation, not examples):
`startOfflineExecutor` with per-principal IndexedDB storage adapter,
`createOfflineTransaction`/`createOfflineAction`, `NonRetriableError`,
`shouldRetry` hook, `peekOutbox`/`removeFromOutbox`/`clearOutbox`,
`waitForInit`, leadership via its own election, and
`isOfflineEnabled` true only for the leader in `offline` mode.

## Decisions

### D1. Offline-supported operation scope

Durably queueable via the finance outbox (one outbox transaction =
one server mutation, one stable `Idempotency-Key`):

| Operation | Mutation function (stable) | Server endpoint |
|---|---|---|
| Create income/expense transaction | `createFinanceTransaction` | `POST /finance/transactions` |
| Edit a normal transaction | `updateFinanceTransaction` | `PATCH /finance/transactions/{id}` |
| Void a transaction (incl. a transfer leg, which voids both legs atomically server-side) | `voidFinanceTransaction` | `DELETE /finance/transactions/{id}` |
| Create a transfer (atomic two-leg; the two optimistic legs ride in **one** outbox transaction/one POST — never two independent mutations) | `createFinanceTransfer` | `POST /finance/transfers` |

Account administration, category/group administration and payee
administration stay **online-only** in v1; their controls must not
imply offline capability and fail truthfully (server error surfaced,
nothing claimed saved) when offline. No transfer editing (ADR 0009:
void-and-recreate). Optimistic rows are applied through the
transactions collection only after the outbox write is initiated, and
the UI reports "saved on this device (queued)" only after the runtime
observes the outbox entry persisted (or the operation already settled
online). A just-created/edited/voided/transfer row shows a pending
state; after server acknowledgement the client refetches
**fire-and-forget** (never awaited inside the mutation function —
OFFLINE_AND_SYNC §2 finding 1) and server timestamps/revisions/IDs/
balances win.

### D2. One pending modification per record

The UI and runtime refuse a second pending modification (edit or
void) of a record that already has an unresolved pending operation —
including edit/void of a still-pending optimistic create. This avoids
ambiguous `expectedRevision` chains: the second operation is disabled
with a visible reason until the first is acknowledged or explicitly
resolved. The executor additionally delivers outbox entries strictly
serially (single active transaction, creation order).

### D3. Idempotency for every outboxed operation

Server operations (scoped `(principal_user_id, operation, idem_key)` in
`finance_idempotency`, committed atomically with the mutation and its
audit row in the same SQLite transaction):

| Operation | Required header | Fingerprint covers |
|---|---|---|
| `transaction.create` (existing) | `Idempotency-Key` | client id, account, type, amount, currency, date, cleaned description, payee, category |
| `transaction.update` (new in M9) | `Idempotency-Key` | path id, account-move attempt, type, amount, date, cleaned description, payee, category, `expectedRevision` |
| `transaction.void` (new in M9) | `Idempotency-Key` | path id, `expectedRevision` |
| `transfer.create` (existing) | `Idempotency-Key` | client transfer id, from/to accounts, amount, currency, date, cleaned description |

Rules (API_CONTRACT §1.5): same key + same fingerprint → replay the
original operation's result record (`200` + `replayed: true` +
`Idempotent-Replay: true`; creates replay as `200`, first application
as `201`). As with the pre-existing create/transfer replay, the
replayed body is the record's current authorized projection located
by the stored result ID — in the response-loss case this is identical
to the original result (nothing else has applied yet), and the
financial effect is exactly-once either way; clients refetch after
acknowledgement regardless. Same key +
different fingerprint → `409 idempotency_key_reuse`; missing key →
`400 missing_idempotency_key`; same entity ID under a new key →
`409 id_conflict`. **Replay is checked before** the `expectedRevision`
comparison and before voided-state rejection, so a response lost after
commit followed by a retry succeeds instead of failing on the revision
the original operation itself bumped. First application still requires
the original `expectedRevision`; a genuinely stale first application
returns `409 record_conflict` with `details.currentRevision` only.
Transfer-leg voids keep ADR 0010 semantics: both-legs rights required,
single-leg attempts fail with the generic `409 invalid_state`, and a
void never leaves a transfer half-voided. Replay responses are built
through the same authorized projections as first applications
(ADR 0010), so a replayed transfer/txn reveals nothing the principal
could not already see.

### D4. Idempotency retention (U-17): indefinite in v1

Finance idempotency records are **retained indefinitely**; no pruning
is introduced in M9. Rationale: the outbox can survive restarts and
stay pending for an extended period, and forgetting a successful key
while any client could still retry it would break exactly-once
effect. The homelab volume (two principals, low transaction rate)
makes unbounded retention cheap. Any future pruning requires a
separately designed retention horizon longer than every supported
retry period, plus a migration/ADR — never a silent `DELETE`.

### D5. Bounded offline working set (U-18)

Per principal, via the existing authorized endpoints only:

- all currently visible accounts (the existing `?archived=true`
  behaviour of the accounts collection),
- all available (shared) categories and category groups,
- shared payees plus the caller's own private payees,
- the **200 most recent transactions** in existing server order
  (`transaction_date DESC, created_at DESC, id DESC`, `limit=200`).

When the transactions response carries a `nextCursor`, the UI states
that older transactions are not available offline and require
connectivity; absence from the cached 200 is never presented as
non-existence. Summaries are never computed from the cached subset:
the panel persists the last successful **server** summary with its
exact `from`/`to` period and sync timestamp (principal-scoped) and
labels it stale while offline (balances always shown are the server's
last-synchronized values, never adjusted by unacknowledged queued
operations, which are badged as pending instead).

### D6. Retry classification and authentication expiry

Transient (entry kept, same key, bounded exponential backoff via the
executor's persisted retry count): network errors, `408`, `429`,
`5xx`. Permanent (executor-terminal, surfaced — never silently
retried or dropped): `409` (incl. `record_conflict`,
`idempotency_key_reuse`, `id_conflict`, `invalid_state`), `422`, and
other semantic `4xx` (incl. existence-hiding `404`). Implemented by
throwing `NonRetriableError` subclasses for permanent rejections and
retryable errors otherwise, plus an explicit `shouldRetry` mapping;
the executor's *default* message-substring policy is not relied on.

`401`/`403` (session/CSRF expiry) **pause rather than terminate**:
the entry stays queued with its key, the runtime surfaces
"session expired — queued work syncs after you sign in again" and
clears the in-memory CSRF token via the existing client. Delivery
resumes only under a newly established session for the **same**
principal (the executor is disposed on principal change and a new
principal's namespaces are disjoint, so cross-user delivery is
structurally impossible — namespaces derive from the server session
via `scopedNamespace`). The CSRF token is never persisted (memory
only, refreshed through the auth client).

### D7. Conflict resolution (no silent overwrite)

A permanently rejected operation is retained as a visible
conflict/failure record in the finance runtime (captured at throw time
in the mutation function, so it also surfaces when a restored entry
fails after a browser restart): kind, record, server code/status and
— for `record_conflict` — the intended local values vs the current
server row fetched through the authorized `GET` endpoint (nothing
about hidden counterparts or private fields is shown; `404` stays
generic). Resolution is an explicit user act: **discard** my change
(clears the record; the collection already rolled back to server
state), or **re-apply** — a brand-new user-approved operation with a
fresh idempotency key and the latest visible `expectedRevision`.
The client never auto-retries with a newer revision. Conflict records
are session-retained UI state, not a second durable store: closing
the app before resolving loses the parked *display* (the server row
is untouched and the optimistic change already rolled back — no
silent overwrite either way). Known v1 limitation, recorded here.

### D8. Logout / account-switch policy (U-19)

No "leave queued on this device" option (the safe default in
OFFLINE_AND_SYNC §7). With pending operations: **online** → logout is
blocked behind "Sync now / stay logged in" (recommended; logout stays
blocked until the queue drains or fails terminally); **offline** →
an explicit discard flow naming the count and operation types,
requiring deliberate confirmation, implemented with the executor's
supported `clearOutbox` after its `dispose` (never raw IndexedDB
deletion). With no pending operations, logout is normal. Account
switch is logout + login and follows the same flow; a different
principal never inherits the queue (disjoint namespaces + executor
disposal before the next principal initializes). If `clearOutbox`
were unavailable, logout would fail closed — it is available and
verified in 1.2.1, so the discard path exists but stays offline-only.

### D9. Storage failure, multi-tab and connectivity truthfulness

Both stores must be available for durable offline writes: OPFS
collection persistence (principal-scoped, existing names unchanged)
**and** the IndexedDB outbox (new principal-scoped name from
`scopedOutboxDbName`). If either initializes unsuccessfully, or the
executor is not the leader (`isOfflineEnabled` false — a follower tab
must not use the executor's non-durable optimistic fallback), offline-
capable mutations are disabled with a visible persistent-storage /
sync-leader message and nothing is claimed saved; online-only admin
operations still work when online. Runtime persistence failure makes
the queue operation reject before any "queued" claim (no memory-only
optimistic fallback). `navigator.storage.persist()` is requested
opportunistically where supported; a granted request is diagnostics,
not an eviction guarantee. Eviction recovery = refetch the bounded
working set on reconnect; lost pending work is reported as lost,
never reconstructed. Multi-tab guarantees are exactly the verified
ones: pending optimistic state is leader-local; the outbox leader
delivers once; committed rows converge for initialized followers
(OFFLINE §2, incl. finding 8's concurrent-initial-load limitation);
a relaunched tab restores and delivers the outbox. Reconnect and
`visibilitychange`→visible trigger an unconditional refetch of the
bounded working set. No SSE, no service-worker API caching, no
background-sync claim.

Stable on-device names (pinned by unit tests): existing finance
collection IDs `recuerdos-finance-{accounts,transactions,categories,payees}-v1`
(schema v2), executor registry key `financeTransactions`, mutation
function names in D1, OPFS/coordinator/outbox names from
`web/src/auth/scoped.ts`. Renames require a migration.

### D10. Verification boundary

Implemented and tested in M9 (exact commands in the milestone report):
Go replay/response-loss suites for create/update/void/transfer
(incl. replay-after-later-changes, stale-revision vs replay ordering,
two-principal raw responses), web unit tests (names, classification,
pending-record guard), and a dedicated Playwright offline-finance
e2e suite (offline create/edit/void/transfer + restart, response-drop
retry — simulated at the transport by aborting after server commit,
conflict discard/re-apply, principal isolation + logout policy,
multi-tab convergence, storage-failure disablement) wired into CI.
**Not verified by the agent:** the finance-specific real-iPhone
runbook (`docs/poc/ios-finance-validation-runbook.md` cases 1–9) is
**NOT RUN — owner verification required**; M5's PoC iOS PASS does not
transfer to finance edit/void/transfer flows, and no simulator or
desktop browser is presented as a substitute.

## Alternatives considered

- *Client-only response-loss heuristics:* rejected — only the server
  can guarantee exactly-once effect after a lost response (D3).
- *Prune idempotency rows after a timeout:* rejected for v1 (D4).
- *"Leave queued" logout option:* rejected on a shared household
  device (D8); the queue surviving under the same principal is an
  internal recovery property (session expiry, crash), not a logout
  feature.
- *Allow chained pending edits with client-tracked revisions:*
  rejected — disabled instead (D2); simpler and unambiguous at two
  users.
- *Durable conflict store:* deferred (D7) — session retention covers
  the restart-then-reconnect flow; revisit only with evidence of need.
