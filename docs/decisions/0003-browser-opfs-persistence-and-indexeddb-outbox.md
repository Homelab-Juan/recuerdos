# ADR 0003 — Browser OPFS persistence and separate IndexedDB outbox

- **Status:** Accepted for architecture; **production reliance gated on Milestone 3 (real iOS validation)**
- **Evidence:** slice-2 PoC (desktop Chrome 159, Playwright 5/5) — see `docs/poc/slice2-tanstack-report.md`

## Context

Offline starts need synced collection rows restored without network;
offline edits need pending mutations to survive browser restarts — under
different principals, across tabs, without ever faking durability. The
official TanStack persistence supports an OPFS SQLite backing store, and
the offline executor persists its queue through a storage adapter.

## Decision

1. **Synced rows → OPFS SQLite** via `openBrowserWASQLiteOPFSDatabase` +
   `createBrowserWASQLitePersistence`, wrapped by `persistedCollectionOptions`
   with `initialRender: network-first` (2 s timeout in the PoC).
   `syncMode: 'on-demand'` is **not** used — official docs state it is "not
   yet a certified offline snapshot"; working sets are eager and
   server-bounded per principal.
2. **Pending mutations → a separate IndexedDB outbox** via
   `@tanstack/offline-transactions` with a per-principal storage adapter.
   The outbox is a distinct store from the OPFS collections.
3. **Two coordinators, configured separately:** `BrowserCollectionCoordinator`
   (Web Locks + BroadcastChannel) for OPFS rows across tabs; the executor's
   own leader election for outbox delivery. Neither substitutes for the other.
4. **Stable on-device names** (collection ID, registry key, mutation fn
   name, OPFS/IndexedDB namespaces, `schemaVersion`) are contract; renames
   require migrations (OFFLINE_AND_SYNC §4).
5. The **service worker caches only shell/assets** (precaching
   JS-referenced wasm/worker chunks); `/api/` is network-only.

## Alternatives

- *IndexedDB for collections too:* one less WASM/SQLite dependency, but
  abandons the official SQLite persistence path the PoC validated and its
  coordinator semantics.
- *on-demand syncMode:* rejected on the vendor's own certification caveat.
- *Single unified store for rows+outbox:* not offered by the libraries;
  pretending otherwise caused exactly the confusion this ADR prevents.

## Trade-offs and consequences

- (+) Restored rows + durable queue proven across reload/offline relaunch
  and principal isolation on desktop Chrome.
- (−) **iOS is unverified** — OPFS availability, wa-sqlite worker/wasm
  loading under iOS CSP/SW, suspension and eviction are all unknown.
  (M5, 2026-12-12: owner executed the flows on a real iPhone against a
  test deployment — install/persist, truthful offline-pending state,
  offline-create→reconnect sync, principal-switch isolation, and
  interruption recovery all PASS, server-corroborated exactly-once;
  D descoped to finance-core by owner decision; H accepted limitation.
  See `docs/poc/ios-validation-report.md` §§13–15. iOS gate satisfied
  for the core architecture.)
  If Milestone 3 fails, this ADR must be revisited (fallback options:
  reduced offline scope on iOS, different persistence per platform) —
  the server-side contract (API_CONTRACT) is unaffected either way.
- (−) Storage-init failure must hard-disable mutations (truthful UI);
  pending optimistic state is leader-local and follower promotion was not
  observed within 30 s in the PoC Chrome build (relaunch-as-leader proven).
  Both are documented product behaviour, not implementation accidents.
- (−) CSP must retain `'wasm-unsafe-eval'` (no `unsafe-eval`) for wa-sqlite.
