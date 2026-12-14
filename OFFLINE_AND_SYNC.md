# Offline and sync

- **Status:** architecture *Accepted* (ADR 0002/0003/0008) on the basis of
  the slice-2 desktop-Chrome PoC, substantially validated on a real
  iPhone in M5. **M9 note:** production finance offline workflows are
  *Implemented* per [ADR 0011](docs/decisions/0011-offline-financial-workflows.md)
  (durable IndexedDB outbox for create/edit/void/transfer,
  principal-scoped OPFS collections unchanged, U-17/U-18/U-19 closed);
  the finance-specific iOS runbook remains NOT RUN — owner verification
  required. **M11 note:** credit statements join the persisted
  read-mirrored collections (schema v3), but generation, cutoff,
  settlement and reconciliation are server actions (online-only,
  like account administration): they run deterministically on
  finance init, on visibility return, and after acknowledged
  transaction mutations sync — never from a timer. A PWA closed at
  a closing/payment date reconciles on its next execution; while
  offline, cached statements stay readable and no statement write
  is claimed durable. See ADR 0017. This
  document separates **verified PoC findings** (§2, evidence:
  [docs/poc/slice2-tanstack-report.md](docs/poc/slice2-tanstack-report.md))
  from the **intended production contract** (§§3–9). Nothing PoC-observed
  on desktop Chrome is presented as an iOS guarantee.

## 1. Client data architecture (verified package composition)

TanStack DB is the primary client data layer. Pinned exactly in
`web/package.json` / `web/package-lock.json` (verified 2026-12-12):

| Package | Version | Role |
|---|---|---|
| `@tanstack/db` | 1.0.0-rc.1.8 | Core collections |
| `@tanstack/react-db` | 1.0.0-rc.1.8 | React bindings |
| `@tanstack/browser-db-sqlite-persistence` | 1.0.0-rc.1.8 | `persistedCollectionOptions`, `BrowserCollectionCoordinator`, OPFS open/persistence |
| `@tanstack/query-db-collection` | 1.5.4 | Query Collection adapter (`queryCollectionOptions`) — **the** adapter package; there is no `@tanstack/query-collection-adapter` on npm (ADR 0001) |
| `@tanstack/query-core` | 5.108.7 | Peer's QueryClient (`^5.90.15` peer of the adapter) |
| `@tanstack/offline-transactions` | 1.2.1 | Durable outbox executor (`startOfflineExecutor`); RN peers are `optional`, not installed |
| `@journeyapps/wa-sqlite` | 1.4.1 | WASM SQLite for OPFS; pinned to the persistence package's `^1.4.1` peer (latest 2.0.11 does not satisfy it) |

RC packages are upgraded **only as a tested set** (AGENTS.md §3).

## 2. Verified PoC findings (must be preserved, not smoothed over)

Evidence: slice-2 report §§ Requirement results / Findings; Playwright
1.66.0, system Chrome 159 desktop Linux, 5/5 e2e pass at slice 2.

1. **Refetch deadlock on restored transactions.** Awaiting
   `collection.utils.refetch()` inside `mutationFn` deadlocked a restored
   outbox transaction (entry stuck `running` after a successful POST).
   The shipped PoC pattern is **fire-and-forget refetch after server ack**
   (`web/src/poc/store.ts`). Production mutation functions must keep this
   shape and carry a regression test (TESTING_STRATEGY).
2. **Pending optimistic state is leader-local.** Follower tabs do not show
   another tab's unacknowledged optimistic rows; they appear after ack.
   UX must never promise cross-tab visibility of pending state.
3. **Follower promotion was not observed within 30 s** after leader close
   in the tested Chrome build; a **relaunched tab becomes leader** and
   restores the outbox (proven). Single-session tab handoff by promotion
   is therefore *not* a current guarantee; upstream RC behaviour to
   re-check at upgrade time.
4. **`syncMode: 'on-demand'` is deliberately not used** as a certified
   offline snapshot (official docs: "not yet a certified offline
   snapshot"). The working set is eager and server-bounded.
5. **iOS real-device testing has not been performed.** OPFS/wa-sqlite
   under iOS Safari + Home Screen PWA (worker/wasm loading, suspension,
   eviction, offline launch) is entirely unverified. Desktop evidence
   does not transfer. **Offline reliability must not be treated as
   complete until Milestone 3 passes.** (M5 2026-12-12: initially `NOT RUN`
   in the agent environment, then the owner executed the scenarios on a
   real iPhone against a test deployment — **PASS** for install/persist,
   truthful offline-pending read, offline-create → reconnect sync,
   principal-switch isolation, and interrupted-sync recovery (all
   server-corroborated exactly-once); D descoped by owner decision to
   finance-core time; H remains an accepted limitation. Evidence and
   runbook: [docs/poc/ios-validation-report.md](docs/poc/ios-validation-report.md).)
6. CSP must keep `'wasm-unsafe-eval'` (wa-sqlite compilation) without
   `unsafe-eval`; the service worker must precache JS-referenced
   wasm/worker/lazy chunks, not only the shell (`web/public/sw.js` —
   the same rule applies to production SW design).
7. **Health/connectivity UI must refetch on connectivity change, not only
   on mount** (real-iOS finding, M5 §14): reopening offline left a stale
   red "API unreachable" banner after a successful reconnect sync.
   Fixed by refetching on `online`/`offline`/`visibilitychange`, with an
   e2e regression test; re-verified on the real iPhone by the owner
   (M5 §14). Note the executor's own connectivity listener does not
   update unrelated UI state.
8. **A follower tab whose initial load straddles a leader commit can stay
   stale until the next refetch** (M9 diagnosis, 2026-12-12). CI run
   49000884758 failed `poc.spec.ts` "second tab shares persisted rows"
   (30 s timeout, other suites green), and the settled-follower ordering
   then passed run 49020486685 but flaked again in run 49020739446 —
   UI-settled does not imply coordinator-acquisition-settled on a slow
   runner. Reproduced deterministically by
   holding a follower's initial notes fetch, committing from the leader
   during the hold, then releasing a pre-commit snapshot: the follower
   never observed the row without a reload (reload recovers; the row is
   safe on the server and in OPFS). Root cause at the package boundary:
   in `@tanstack/db-sqlite-persistence-core` 1.0.0-rc.1.8
   (`broadcast-coordinator.js`), a leader's `tx:committed` broadcast is
   forwarded only to subscribers registered at publish time — there is
   no replay buffer — and a follower's in-flight initial snapshot can
   supersede it. A follower that has *completed* its initial load does
   observe subsequent leader commits via the coordinator (verified
   repeatedly, including under 10× CPU throttling). Mitigations in our
   code: production/proof panels refetch collections on `online` and on
   `visibilitychange`→visible (finding 7 pattern), bounding the stale
   window to "while this tab stays in the foreground without a
   connectivity change"; the PoC two-tab (and finance multi-tab) e2e
   wait for the follower's initial load to settle and then foreground
   it, asserting the shipped contract: convergence via coordinator
   fan-out and/or the visibility refetch. Pure coordinator fan-out for
   a settled follower is locally verified evidence (repeated,
   including throttled), not a CI guarantee.

## 3. Two stores, two coordinators (production contract)

| Concern | Mechanism (verified) |
|---|---|
| Synced collection rows | OPFS-backed browser SQLite via `@tanstack/browser-db-sqlite-persistence` + `@journeyapps/wa-sqlite` (`openBrowserWASQLiteOPFSDatabase`, `createBrowserWASQLitePersistence`) |
| Pending mutations (outbox) | **Separate IndexedDB** store via `@tanstack/offline-transactions` custom storage adapter |
| Multi-tab, collection rows | `BrowserCollectionCoordinator` (Web Locks + BroadcastChannel) |
| Multi-tab, outbox | The executor's **own leader election**, independent of the coordinator |

These are deliberately separate subsystems with separate failure modes.
Never assume one coordinator covers both (ADR 0001/0003). The service
worker caches **only the app shell/assets**; `/api/` is network-only and
authenticated data is never cached by the SW (implemented rule in
`sw.js`, retained).

## 4. Collections, stable IDs, schema migration

- **Stable collection IDs** are part of the on-device format (PoC:
  `poc-notes`, registry key `pocNotes`, mutation fn `createPocNote`,
  `schemaVersion: 1` — `web/src/poc/namespaces.ts`, pinned by unit test).
  Production finance IDs (pinned by unit test, ADR 0011 D9):
  `recuerdos-finance-accounts-v1`, `...-transactions-v1`,
  `...-categories-v1`, `...-payees-v1` (schema v2), executor registry
  key `financeTransactions`, mutation functions `createFinanceTransaction`,
  `updateFinanceTransaction`, `voidFinanceTransaction`,
  `createFinanceTransfer`. **Renaming an ID, registry key, or mutation
  function name without a migration orphans users' persisted
  rows/outbox entries.**
- Wrap query collections in `persistedCollectionOptions` with
  `initialRender: { strategy: 'network-first', networkTimeoutMs }`
  (PoC value 2 000 ms) so restored rows render promptly offline while an
  empty restore waits for network instead of showing a fake empty state.
- **Schema versioning:** bump `schemaVersion` when the stored row format
  changes. Per the PoC contract, synced collections reset persisted rows
  and resync from the server on a version bump; the outbox is unaffected.
  Outbox entries are versioned by their mutation-fn name + payload shape;
  a payload-shape change needs an outbox migration or a drain-before-
  upgrade procedure — specified at implementation, never improvised.
- **Bounded working sets (implemented, ADR 0011 D5 closing U-18):**
  persisted collections are eager but **server-bounded per principal**:
  all visible accounts (incl. archived via the existing flag), all
  shared categories/groups, shared + caller-owned private payees, and
  the **200 most recent transactions** (`limit=200`, server order).
  When the transactions response carries `nextCursor`, the UI states
  older history needs connectivity; absence from the cached 200 is
  never presented as non-existence, and summaries are the last
  successful *server* values (period + sync timestamp persisted
  per-principal, labelled stale offline) — never aggregates computed
  from the cached subset.

## 5. Mutations: outbox, idempotency, reconciliation

- A user action creates an offline action (`createOfflineAction`):
  optimistic insert/update into the collection **and** a durable outbox
  entry. The UI may claim "queued/offline-saved" **only after** the
  executor acknowledges outbox persistence; if storage init fails, show
  "Offline storage unavailable — changes will NOT be saved durably" and
  disable the form (PoC-proven behaviour, requirement 10).
- The leader tab's executor delivers entries with the stable
  `Idempotency-Key` header to the Go API; the server replies per
  API_CONTRACT §1.5 (atomic commit + replay semantics). Retries keep the
  same key; exponential backoff (PoC: to ~60 s cap, `retryCount` persists
  across restarts — post-reconnect delivery can legitimately take a
  minute; production keeps this truthful-UI property).
- **Retry classification (PoC-proven pattern, generalized):** transient =
  network error, 408, 429, 5xx → keep entry, retry. Permanent =
  409 (idempotency reuse / ID conflict / record conflict), 422
  validation, and other 4xx (401/403/404 per PoC rule) → `NonRetriableError`,
  entry surfaced to the user as failed/conflicted, never retried silently
  and never dropped silently. 401 handling in production interacts with
  logout policy §7.
- **Optimistic reconciliation:** on ack, the server's canonical
  representation wins; the client refetches **fire-and-forget after ack**
  (§2.1), then drops optimistic state. Server `createdAt`/revision are
  authoritative over device-clock hints.

## 6. Conflicts

- Financial edits/deletes carry `expectedRevision` (API_CONTRACT §1.6).
  A stale revision ⇒ `409 record_conflict`: the outbox entry is parked as
  a **visible conflict** (both versions shown where the viewer is
  authorized for both), and resolution is an explicit user act
  (re-apply mine on top of current, or discard mine). **No silent
  last-write-wins, for finance or any record.**
- Creates colliding on ID ⇒ `409` surfaced the same way.
- Multi-tab: pending state is leader-local (§2.2); after ack/refetch all
  tabs converge via the collection coordinator + SSE invalidation (§9).
  Followers must never deliver another tab's outbox entries.

## 7. Principal scoping, logout, and account switching (policy)

Every durable browser namespace embeds the authenticated principal:
OPFS file, coordinator name, IndexedDB outbox DB (PoC: `recuerdos-poc-<principal>.sqlite`,
`recuerdos-poc-outbox-<principal>`; e2e-proven isolation: alice's queue
never delivers as bob). Production namespaces derive from the **server-
authenticated user ID**, never from a client-claimed or header-claimed
principal.

**Logout with pending offline financial operations — implemented
policy (ADR 0011 D8, U-19 closed; no "leave queued" option):**

1. If pending count > 0, logout is **blocked by a confirmation flow**
   showing the count and offering: (a) **Sync now / stay logged in**
   (default, recommended), (b) **Discard pending operations explicitly**
   (typed/per-item confirm; recorded as a local audit event with count
   and operation summaries — payloads must not be sent to a server the
   user is leaving under a different principal), or (c) **Leave queued
   on this device for the same user** — offers the choice *only* with a
   warning that the queued data remains on this device (see §8) and
   will deliver only when the **same user** logs in again on this
   browser profile.
2. The system **must not silently lose** pending operations and **must
   never replay them under another user's session.** On any principal
   change the old executor is disposed before the new one initializes;
   namespaces are never reused across principals.
3. If connectivity prevents (a), repeated choice is forced between (b)
   and staying logged in — there is no fourth, silent path. Option (c)
   ("leave queued on this device") is **not offered** (ADR 0011 D8);
   queue survival across crashes/session expiry is an internal
   recovery property, not a logout feature. Discard uses the
   executor's supported `clearOutbox` (verified in
   `@tanstack/offline-transactions` 1.2.1); if it were unavailable,
   logout would fail closed rather than delete raw IndexedDB rows.

Account switch = logout + login as the other member; the same flow
applies, and the incoming user's namespaces are entirely separate.

## 8. Local cache confidentiality — the honest boundary

Browser-local databases (OPFS SQLite, IndexedDB outbox) are **not an
encrypted vault.** Anyone with access to this browser profile/device may
be able to read them. Therefore:

- Local cache confidentiality must never be confused with server
  authorization: the server enforces visibility even if a device is
  shared or copied (SECURITY §10.5).
- Minimize what persists locally: only the principal's authorized,
  bounded working set; no secrets/tokens in OPFS/IndexedDB beyond what
  the executor inherently stores; no model weights/secrets per the state
  ownership table in ARCHITECTURE.
- Logout policy §7 and "clear local data" controls are usability
  measures, not confidentiality guarantees. Document this in the UI
  (DESIGN) without alarming theatre.

## 9. SSE integration and cache invalidation (proposed)

SSE (`GET /api/v1/events`, API_CONTRACT §4) sends authorized-scope
invalidation hints; clients respond by refetching affected collections
(never by trusting event payloads as data). On (re)connect — including
after offline periods and `Last-Event-ID` gaps — clients refetch the
bounded working set unconditionally (no replay guarantee in v1). Events
never carry private content or counterpart IDs, so a hint can never be a
leak channel even if misdelivered. **M9 status:** SSE remains
unimplemented; the unconditional refetch on `online` /
`visibilitychange`→visible *is* implemented in the finance panel.

## 10. Storage failure and eviction

- Init failure of OPFS or outbox storage ⇒ hard, visible degradation:
  banner + disabled mutations (§5). Never fake durability. (Finance
  runtime requests `navigator.storage.persist()` opportunistically at
  init; a grant is diagnostics, not an eviction guarantee. Note the
  wa-sqlite CoopSyncVFS rejects OPFS database names above ~56 chars —
  finance falls back from the 95-char legacy scoped name to a 44-char
  hashed name; see `scopedShortDatabaseName`.)
- Browsers may evict OPFS/IndexedDB under storage pressure, especially
  non-installed PWAs; iOS behaviour is *unverified* (§2.5). Mitigations
  to specify at finance-core: `navigator.storage.persist()` request where
  supported, quota/size diagnostics, and a "storage evicted — resyncing"
  recovery state that re-downloads the bounded set and **reports any
  pending operations that were lost with the eviction as data loss**
  (they cannot be recovered client-side; the truthful-UI rule applies).
  Server data is unaffected by client eviction.

## 11. What is *not* claimed

Multi-tab follower promotion timing, iOS behaviour, storage-eviction
survival, and any production latency/throughput figures are **unverified**.
Milestone 3 (iOS device validation) and the finance-core offline tests
(TESTING_STRATEGY) are the gates that convert this contract into evidence.
M5 (2026-12-12): the Milestone-3 gate is **substantially satisfied** —
install/persistence, offline-create, principal-switch isolation, and
interruption recovery PASS on a real iPhone (owner-executed,
server-corroborated); offline-edit descoped to finance-core by owner
decision; storage failure/eviction remains an accepted limitation. See
[docs/poc/ios-validation-report.md](docs/poc/ios-validation-report.md).
**M9 (2026-12-12):** finance offline workflows are implemented and
desktop-Chromium-verified (Go replay suites + 7-test Playwright
offline-finance suite, CI job added). The finance-specific iPhone
runbook ([docs/poc/ios-finance-validation-runbook.md](docs/poc/ios-finance-validation-runbook.md))
is **NOT RUN — owner verification required**; M5's PoC PASS does not
cover finance edit/void/transfer on iOS.

## 12. Training offline posture (proposed, ADR 0012 D6 — no implementation yet)

Training v1 is **read-mostly offline**, staged like finance M7
(ADR 0009 D7) was. The finance outbox, its mutation-function names,
registry key (`financeTransactions`), fingerprints and logout counting
are **not reused unchanged** for training; only ADR 0011's patterns
transfer (principal-scoped namespaces from the server session, bounded
working sets, truthful states, stable pinned names).

- **Reads:** principal-scoped persisted collections of **session
  summaries** (bounded working set; sizing — count and
  detail-fetch-on-demand vs denormalized nested — is U-36, built on
  payload-size evidence; the finance 200-transaction bound does not
  transfer). Offline summaries render the last synchronized rows
  labelled stale; overview aggregates offline are the last successful
  **server** values with sync timestamp, never computed from the cached
  subset (§4 rule). Session detail is fetched on demand (online) in v1.
  Absence from the cached working set is never presented as
  non-existence, and never as a deletion (§6: client absence carries no
  tombstone authority — server covered windows do, ADR 0012 D4).
- **Writes:** feedback is **online-only in v1**; no training mutation is
  registered with any outbox, and the UI must not imply offline
  durability for feedback or manual entry. Manual workout creation is
  excluded from Training v1 (ADR 0012 D6). If a later milestone adds
  offline feedback, it requires its own amendment: new stable
  mutation-function names + registry key (renames orphan outbox
  entries, §4), own idempotency operations + retention decision,
  logout-with-pending (§7) counting **both** queues, conflict rules,
  and the full offline test list (restart, response-drop, multi-tab,
  stale edit, queue replay, principal isolation).
- **Names/resync:** training collection IDs and namespaces are new
  pinned names (`recuerdos-training-…`, via the §10 scoped-name
  machinery incl. the ≤56-char OPFS limit), principal-scoped from day
  one. A server `derivation_version` bump is a defined resync trigger
  for persisted derived values; §2's verified PoC limits (leader-local
  pending state, settled-follower refetch contract) apply unchanged in
  kind. No training offline claim exceeds the ADR 0011 D10 evidence
  boundary (finance iPhone runbook NOT RUN).

## 13. Health offline posture (proposed, ADR 0013 D6 — no implementation yet)

Health has **two disjoint offline surfaces**; neither reuses the
finance outbox (ADR 0011 mutation names, registry key `financeTransactions`,
fingerprints, CSRF delivery are browser/finance-specific and must
never be reused unchanged — §12 precedent):

- **Ingestion (native iOS app — its own durable outbox):** *Audited
  starting point (M10.1.1): the current app has **no** outbox,
  networking, credential, or background code at all — its only store
  is a whole-file JSON array (`measurements.json`) whose decode
  failure silently yields an empty history that the next save
  overwrites. Fixing that (versioned store, quarantine-on-decode-
  failure, visible error, never overwrite-with-empty, backup/
  restore) is a **release-blocker prerequisite that precedes any
  outbox migration**; the bullets below specify the future client,
  not the existing one.* The app persists every completed weighing
  (full payload + client event UUID — audited: the persisted
  measurement UUID, reused verbatim, never re-minted + owner
  fingerprint + state + persisted retry count) in a transactional
  on-device store, separate from any legacy history file, **before**
  claiming it saved or attempting upload; storage failure is a
  visible "unavailable" state, never fake durability (§5
  truthful-state rule). Delivery is foreground + reachability-driven,
  single-flight in creation
  order, exponential backoff with jitter honouring `429
  Retry-After`; iOS background tasks (`BGAppRefreshTask`/
  background `URLSession`) only where the OS grants them — the
  guarantee is **no loss, never timely background delivery**
  (force-quit disables background work; verification U-57). Retry
  classification mirrors §5/ADR 0011 D6 as frozen for health in
  ADR 0014 D4 (transient: network/408/429/5xx; permanent-park:
  400/409/422/413 and any other 4xx → visible parked entry with
  generic class, explicit owner discard, never silent drop or silent
  re-mint of a UUID). A `401` (revoked credential) is a distinct
  pause-until-repair state — not permanent-park — pausing until
  re-pairing **the same owner**; per-entry owner fingerprints
  structurally forbid cross-principal delivery (§7 rule) — a device
  re-paired to a different user never delivers the old queue.
  Upload time never becomes measurement time. New events carry the
  verbatim local time + recorded timezone + offset captured at
  finalization (future-client prerequisite; the current app stores
  only the processing instant, which travels as the instant basis —
  ADR 0013 D4). Existing local history migrates by per-event replay
  through the same path with degraded provenance (snapshot/timezone/
  device/calculator `unknown`, instant + UUIDs preserved), only
  after the persistence fix and the subject's explicit confirmation
  (U-45). Local hard-delete in the current app (no tombstone, no
  confirmation) must gain sync-aware semantics — pre-upload discard
  vs post-ack tombstone handling — before sync ships (ADR 0013 D5
  prerequisites).
- **Reads (PWA):** principal-scoped persisted collections of a
  bounded working set (sizing U-52 — the finance 200 bound does
  not transfer automatically) via the §4/§10 machinery (pinned
  `recuerdos-health-…` names, ≤56-char OPFS limit, server-derived
  principal namespaces from day one). Offline values are labelled
  stale with their last-sync time; aggregates offline are the last
  successful **server** values, never computed from the cached
  subset (§4 rule). Event detail is fetched on demand (online) in
  v1. **No PWA health writes, no health outbox registration, no
  "pending sync" health badge**: the PWA shows server truth only
  and must never claim or placeholder a not-yet-ingested weigh-in.
  Absence from the cached set is never non-existence. A
  `derivation_version`/`normalization_version` bump is a defined
  resync trigger. Event notes, if built, are **online-only in v1**
  (own amendment required for offline notes: new stable names,
  idempotency, logout counting both queues — §12 pattern). SSE
  remains unimplemented (§9); freshness is refetch on `online`/
  `visibilitychange`→visible. §2's verified limits apply in kind;
  no health offline claim exceeds the finance evidence boundary
  (iPhone finance runbook NOT RUN).
