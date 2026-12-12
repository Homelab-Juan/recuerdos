# Slice 2 report — TanStack DB offline/persistence PoC

Date: 2026-12-12 · Browser: Playwright 1.66.0, system Google Chrome 159.0.8154.58
(headless, desktop Linux only). Server: Go demonstrator endpoint, in-memory
store (SQLite store lands in slice 3).

## Packages (pinned exact, lockfile committed)

| Package | Version | Note |
|---|---|---|
| `@tanstack/db` | 1.0.0-rc.1.8 | RC set, upgraded only as a tested set |
| `@tanstack/react-db` | 1.0.0-rc.1.8 | |
| `@tanstack/browser-db-sqlite-persistence` | 1.0.0-rc.1.8 | re-exports `persistedCollectionOptions` |
| `@tanstack/query-db-collection` | 1.5.4 | the Query Collection adapter (`queryCollectionOptions`); no `@tanstack/query-collection-adapter` exists on npm |
| `@tanstack/query-core` | 5.108.7 | peer of the adapter (`^5.90.15`) |
| `@tanstack/offline-transactions` | 1.2.1 | RN peers are `optional: true`, not installed |
| `@journeyapps/wa-sqlite` | 1.4.1 | peer `^1.4.1` of the persistence package; latest 2.0.11 does NOT satisfy it |
| `@playwright/test` | 1.66.0 | e2e only (devDependency) |

Official sources consulted: TanStack DB docs "SQLite persistence" and
"Offline Transactions" guides (tanstack.com/db/latest), installed package
`.d.ts`/READMEs, npm registry metadata. APIs were verified against the
installed 1.0.0-rc.1.8 type definitions, not copied from older examples.

## Requirement results

| # | Requirement | Result | Evidence |
|---|---|---|---|
| 1 | REST-backed Query Collection | **Pass** | Eager `queryCollectionOptions` over `GET /api/v1/poc/notes` wrapped in `persistedCollectionOptions`; e2e online test |
| 2 | Official OPFS SQLite persistence (`wa-sqlite`) | **Pass** | `openBrowserWASQLiteOPFSDatabase` + `createBrowserWASQLitePersistence`; build emits `wa-sqlite.wasm` + `opfs-worker` assets; e2e |
| 3 | Stable collection ID + schema version | **Pass** | `poc-notes`, `schemaVersion: 1` (`web/src/poc/namespaces.ts`, pinned by unit test) |
| 4 | Restore after reload / offline start | **Pass (desktop Chrome)** | Online reload test; offline relaunch (fresh navigation) restores OPFS rows + outbox optimistic state. Chrome quirk below |
| 5 | Durable mutation, offline-transactions + IndexedDB | **Pass** | Per-principal IndexedDB outbox via custom `StorageAdapter`; pending survives relaunch |
| 6 | Stable idempotency-key delivery to Go endpoint | **Pass** | Executor `idempotencyKey` → `Idempotency-Key` header |
| 7 | Server idempotency semantics | **Pass** | Go unit tests: same key+payload → replay, one record, `200 {replayed:true}`; same key+different payload → `409 idempotency_key_reuse`; same note id under new key → `409 note_id_conflict` |
| 8 | Optimistic state, ack, reconciliation | **Pass, with fix** | Optimistic insert immediate; settled only after server ack; canonical rows reconciled by refetch. Awaiting refetch inside `mutationFn` deadlocks on restored transactions (see Findings) — refetch is now fire-and-forget after ack |
| 9 | Multi-tab persistence + outbox leadership | **Partial** | Collection coordinator fan-out across tabs: **pass** (e2e two-tab test). Outbox: leader/follower shown truthfully; **promotion of an already-running follower was not observed within 30s** after leader close in this Chrome build; a relaunched tab becomes leader and restores the outbox (pass) |
| 10 | Storage failure never falsely claims durability | **Pass** | Init failure → red banner "Offline storage unavailable — notes will NOT be saved durably", form disabled. Proven live during PoC: a CSP error surfaced exactly this way instead of a fake success |
| 11 | Principal-scoped namespaces, no cross-replay | **Pass** | OPFS file, coordinator name, and IndexedDB outbox all include the principal; e2e: alice's offline queue does not deliver under bob, delivers once back as alice; Go store scoping tests |
| 12 | Stable names policy | **Documented** | Below |

`syncMode: 'on-demand'` is **not** used. Official docs state an on-demand
cache "is not yet a certified offline snapshot"; the working set here is an
eager, server-bounded per-principal list.

## Stable-name policy (requirement 12)

The following are part of the durable on-device format and must not be
renamed without a migration; `namespaces.test.ts` pins the values:

- Collection ID `poc-notes`, registry key `pocNotes`, mutation fn `createPocNote`
- OPFS file `recuerdos-poc-<principal>.sqlite`, coordinator `recuerdos-poc-<principal>`
- Outbox IndexedDB `recuerdos-poc-outbox-<principal>`
- `schemaVersion: 1` — bump when the stored row format changes (synced
  collections reset persisted rows and resync; the outbox is unaffected)

## Findings and limitations (all observed, not assumed)

1. **CSP**: `script-src 'self'` blocks wa-sqlite's WebAssembly compilation.
   The API now sends `script-src 'self' 'wasm-unsafe-eval'` (still no
   `unsafe-eval`). Any future CSP tightening must preserve this.
2. **Service worker precache**: the SW must precache not just the shell but
   also the JS-referenced wasm, OPFS worker, and lazy chunks (BFS over
   bundle references). Runtime-only caching misses them because the first
   load is uncontrolled; offline starts then fail to boot OPFS.
3. **Chrome navigation interception**: in Chrome 159 here, reloads/`goto` of
   the originally-claimed page were not SW-intercepted (subresources were),
   while a fresh navigation on an SW-controlled page was. Tests therefore
   simulate offline start with a fresh navigation (the real PWA-launch
   shape). **iOS Safari behavior is unknown — see below.**
4. **Refetch deadlock on restored transactions**: awaiting
   `collection.utils.refetch()` inside `mutationFn` wedged a restored
   outbox entry in `running` state after a successful POST (executor waits
   for the function; refetch waits for the restoration transaction). The
   documented pattern works for fresh transactions but not restored ones in
   this RC. Mitigation shipped: fire-and-forget refetch after ack.
5. **Pending optimistic state is leader-local**: follower tabs do not show
   another tab's unacknowledged optimistic rows (they appear after ack).
   Correct per design, but product UX must not promise cross-tab pending
   visibility.
6. **Retry backoff** is exponential to a ~60s cap and `retryCount` persists
   across restarts; post-reconnect delivery can legitimately take a minute.
7. **Diagnostics polling** (500ms) is timer-throttled in background tabs;
   the PoC panel also refreshes on `visibilitychange`.
8. **Follower promotion** (finding under #9) needs an upstream check on the
   RC before relying on single-session tab handoff; relaunch-as-leader is
   the proven path.

## iOS real-device test

**Not run.** No iPhone test device was available in this environment.
Desktop Chrome evidence does not transfer to iOS Safari. Still to verify on
a real iPhone Home Screen PWA: OPFS availability + wa-sqlite worker/wasm
loading under iOS CSP/SW rules, persistence survival across app suspension
and eviction, offline launch from Home Screen, outbox delivery on reconnect,
and storage-pressure behavior. **Offline reliability must not be treated as
complete until this gate passes.**

## Commands

- `make check` — typecheck, lint, web unit tests (9), build, Go vet+tests — pass
- `./web/e2e/run-e2e.sh` — production build → Go embed → Playwright: **5/5 pass**
  (online ack+reload; offline queue→offline relaunch→exactly-once delivery;
  principal isolation; two-tab coordinator sharing; plus the debug spec used
  during investigation, since removed)
