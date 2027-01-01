# ADR 0034 — Native iOS client synchronization architecture

## Status

**Accepted (owner-directed, 2026-01-01).** Extends the client principles
of ADR 0008 (offline/conflict model) and ADR 0011 (offline finance
workflows) to the native iOS client without changing server sync
semantics. Implementation proceeds in small slices under `ios/Recuerdos/`.

## Context

The PWA keeps a bounded principal-scoped working set in OPFS SQLite and a
separate durable IndexedDB outbox; it refetches the bounded working set on
reconnect/visibility because no delta/sync endpoint or SSE invalidation
stream is implemented. The native iOS client (ADR 0033) needs offline
operation, durable local persistence, explicit synchronization states,
background synchronization and foreground catch-up. It must be a reusable
client architecture, not a collection of ad-hoc HTTP requests, and it
must not push iOS-specific assumptions into the server.

## Decision

1. **Bounded working-set refetch, no delta endpoint.** The native client
   mirrors the PWA model: the Go REST API remains the only source of
   truth and the client refetches the bounded working set (finance: the
   200 most recent visible transactions plus visible accounts, categories,
   category groups and payees; health: owner-scoped reads) on foreground
   catch-up, after mutations, and on background refresh. No
   `GET /api/v1/sync` cursor endpoint, no global sequence, no exposed
   tombstone stream (which would leak existence of private records) and no
   distributed sync engine is introduced; AGENTS.md §2.9 applies and the
   two-person scale shows no measured need. Keyset pagination is reused
   for detail/history beyond the working set.

2. **Layered Swift architecture** (xtool/SwiftPM, iOS 17 deployment,
   pure-Swift core testable on Linux):
   - `RecuerdosCore` — domain DTOs, coding, sync state machines, local
     stores, durable outbox, health event mapping; Foundation only.
   - API client — injectable `HTTPTransport`; bearer session handling,
     rotation-token capture, `Idempotency-Key` and error taxonomy.
   - Sync engine — one coordinator owning working-set refresh, outbox
     delivery (single-flight), retry/backoff, conflict presentation and
     background hooks.
   - HealthKit adapter — `#if canImport(HealthKit)` read/observe/write
     adapter plus a same-API unavailable stub so Linux builds compile.
   - App/UI — SwiftUI shell over `ObservableObject`/`@Published` state.

3. **Local persistence.** Hardened versioned JSON envelopes with atomic
   verify-before-commit and rolling backups (the pattern proven by the
   OkOkScale core), split into a **working-set snapshot** (server
   authoritative, wholesale-replaced on refetch, pending rows overlaid for
   display only) and a **durable outbox** (queue-before-send, immutable
   fingerprint, terminal receipts). SwiftData and `@Observable` macros are
   avoided under the current xtool/Linux toolchain; CoreData is not used.
   A SQLite/GRDB store is a measured fallback only if indexed search or
   history beyond the in-memory working set requires it.

4. **Per-principal scoping and logout.** Local stores are namespaced by
   the server-established user id (and household), never by a
   caller-supplied value. Logout with pending work follows ADR 0011 D8:
   when online it offers sync-now or explicit discard; when offline it
   requires an explicit counted discard; it never leaves pending work to
   replay under another principal. Account switching never reuses another
   user's session or stores.

5. **Finance v1 is read-only; durable mutations follow the proven
   contract.** The first native finance slice mirrors the bounded working
   set with honest offline/stale states. Later offline mutations reuse the
   exact server contract — client-generated ids, `Idempotency-Key`,
   `expectedRevision` with explicit `409 record_conflict` (never
   last-write-wins), one outbox entry per server mutation, transient
   retry with backoff/`Retry-After`, permanent park for 4xx (except
   auth), 401 pause until the same principal re-authenticates, and
   conflict resolution as an explicit user act (discard or re-apply with a
   fresh key and current revision).

6. **HealthKit local-first sync.** The native client reads HealthKit from
   the start (steps, sleep, active energy, body mass, workouts) into a
   durable local health store, so local display, history and health
   widgets/Shortcuts do not depend on the network. Upload to Recuerdos
   uses the health contract extension of ADR 0035 (additive metrics/event
   kinds and HealthKit provenance) through the existing device-pairing +
   measurement-events seam and its idempotent, stable client ids
   (derived deterministically from HealthKit sample identifiers where
   available). Local capture is never blocked by upload; upload is
   single-flight, queue-before-send and follows the health retry/401-pause
   taxonomy.

7. **Background sync and foreground catch-up.** iOS background refresh
   (`BGTaskScheduler` / background app refresh) invokes the same sync
   coordinator and is best-effort. HealthKit background delivery
   (`HKObserverQuery` + `enableBackgroundDelivery`, where the OS grants
   it) schedules incremental local collection; `HKAnchoredObjectQuery`
   with persisted anchors provides restart-safe backfill and foreground
   catch-up. Correctness never depends on background timeliness:
   catch-up plus idempotent delivery closes any gap.

8. **Truthful states.** Every record/mutation surface distinguishes
   *saved locally / queued* (only after the local store acknowledges
   persistence), *syncing*, *synchronized* (only after the authoritative
   server response), *conflict*, *failed/parked*, *offline*, *storage
   unavailable* and *auth paused*. Stale working-set data is labelled as
   such rather than presented as fresh; an offline store is never
   reported as a server save.

9. **Future Apple platform surfaces** (widgets, Live Activities, local
   notifications, App Intents/Shortcuts) read the same local stores and
   call the same sync coordinator. They are designed for here, not
   scaffolded or implemented prematurely.

## Alternatives considered

- **Delta/cursor pull endpoint (`GET /api/v1/sync`)** — rejected: the
  schema has `updated_at`/`revision` but no global sequence, and
  tombstone exposure for voids/visibility transitions would leak private
  existence (ADR 0007/0010); AGENTS.md §2.9 forbids a sync engine without
  measured need at one-household scale.
- **SwiftData / CoreData** — rejected under the xtool-on-Linux toolchain
  (macro/tooling fragility observed in the reference app) and the
  zero-dependency preference.
- **Ad-hoc per-screen fetch calls** — rejected: breaks offline honesty
  and the reusable architecture requirement.
- **Reusing the PWA OPFS/IndexedDB stores** — not applicable to native.

## Trade-offs and consequences

- (+) One server contract; the native client needs no server-side sync
  machinery and cannot drift from PWA semantics.
- (+) Working-set refetch is cheap at this scale; detail/history stays
  paginated on demand.
- (−) No incremental pull: refetch bandwidth grows with the working set,
  bounded by contract (200 finance transactions plus small reference
  data).
- (−) JSON envelope stores need rigorous corruption/atomicity tests
  (quarantine, never silently empty) and a documented schema-version
  migration path.
- (−) Background execution is opportunistic on iOS; the UI must tolerate
  and label lag, and physical-device verification is required for
  Keychain, background refresh and HealthKit behavior.
- **Verification bar:** restart/corruption/atomic-commit tests for local
  stores; response-loss/idempotent replay, stale-revision conflict,
  logout-with-pending and cross-principal isolation tests for the outbox;
  contract tests against a real local Go server; two-principal privacy
  tests unchanged on the server.
