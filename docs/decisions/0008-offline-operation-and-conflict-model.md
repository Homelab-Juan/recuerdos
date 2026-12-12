# ADR 0008 — Offline operation and conflict model

- **Status:** Accepted (principles; finance implementation in Milestone 7)
- **Evidence:** slice-2/3 PoC idempotency + outbox behaviour; `OFFLINE_AND_SYNC.md`, `API_CONTRACT.md` §§1.5–1.6

## Context

Phones lose connectivity; household members edit on multiple devices;
the network can drop a response after the server committed. Offline
writes must therefore be durable on-device, delivered at-least-once
without double-applying, reconciled against server truth, and conflicted
— never silently overwritten — when two edits race. The PoC proved the
mechanisms (stable idempotency keys, atomic server commit, replay
semantics, retry classification) on a demonstrator endpoint.

## Decision

1. **Durable outbox first:** a mutation is "offline-saved" only after the
   IndexedDB outbox acknowledges persistence; storage failure disables
   mutations with a visible banner (PoC-proven).
2. **Idempotency:** every mutation carries a stable `Idempotency-Key`;
   the server commits `(principal, operation, key) → fingerprint + result`
   atomically with the mutation, replays the original result for
   same-key/same-fingerprint, and `409`s key-reuse-with-different-payload
   and entity-ID collisions (generalizing the verified PoC semantics).
3. **Retry classification:** transient (network/408/429/5xx) retries with
   backoff (persisted retry count); permanent (409/422/other 4xx in the
   PoC rule) parks as a visible failure/conflict — never retried, never
   dropped silently.
4. **Optimistic concurrency:** updates carry `expectedRevision`; stale ⇒
   `409 record_conflict`, resolved by an explicit user act. **No
   last-write-wins for financial records.**
5. **Reconciliation:** after ack the server representation wins; the
   client refetches **fire-and-forget** (awaiting refetch inside
   `mutationFn` deadlocks restored transactions — verified PoC defect,
   codified as a regression test).
6. **Principal-scoped everything:** OPFS file, coordinator, and outbox
   namespaces embed the server-authenticated user; logout/account-switch
   follows the no-silent-loss/no-cross-user-replay policy
   (OFFLINE_AND_SYNC §7) — sync-now or explicit discard, never silent.

## Alternatives

- *Last-write-wins:* rejected for money — silent data loss in the domain
  where correctness is the product.
- *CRDT/auto-merge:* rejected for v1 — complexity and semantics (split
  sums, transfer atomicity, balances) are ill-suited to blind merging;
  explicit conflicts are safer at two users.
- *Online-only writes with local drafts:* rejected by the product
  requirement for offline creation/editing; drafts without the outbox
  contract lose the at-least-once/idempotency guarantees above.

## Trade-offs and consequences

- (+) Exactly-once *effect* over at-least-once delivery, restart-safe,
  response-drop-safe (TESTING_STRATEGY §2.5, §2.9).
- (−) Conflict UX is unavoidable surface area (parked entries, resolution
  flows) — accepted; it replaces invisible corruption.
- (−) Pending state is leader-local and follower promotion timing is
  unverified (OFFLINE §2) — UX must not promise cross-tab pending views.
- iOS behaviour remains gated by Milestone 3; this model is
  platform-independent server-side, so an iOS client limitation would
  change client scope, not these guarantees.
