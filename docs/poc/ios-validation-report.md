# M5 report — Real-device iOS PWA and offline persistence validation

- **Status: SUBSTANTIALLY SATISFIED — A/B/C/E/F PASS on a real iPhone
  (owner-executed against the §12 test deployment, server-corroborated);
  G near-complete; D descoped by owner decision; H accepted limitation.**
  Initially `NOT RUN` (no device in the agent environment); §§13–15 record
  the owner's real-device results. Desktop evidence (§4) is reported
  separately (OFFLINE_AND_SYNC §2.5, ADR 0003).
- **Date:** 2026-12-12 · **Task naming:** "M5" here ≡ ROADMAP Milestone 3 /
  OFFLINE_AND_SYNC "Milestone 3" gate.
- **Architecture verdict:** *unchanged and still gated.* No architectural
  change was made or is justified by this attempt (no iOS evidence exists
  either way). ADR 0003/0008 production reliance remains conditional on
  this gate passing. Offline reliability is **not certified**.

## 1. Device and software versions

| Item | Value |
|---|---|
| iPhone model | **None — no device available** |
| iOS version/build | Not recorded (no device) |
| Safari version | Not recorded (no device) |
| Installed via Add to Home Screen | Not performed |
| Test origin / HTTPS | Not performed on device. **Prerequisite found statically (§5.1): an HTTPS secure-context origin trusted by iOS is required; the Go server itself is plain HTTP.** |
| Application build/commit | `67816ad18cd082a36d2049431c658693d6399e63` (`docs: M4 product, domain, security and architecture specifications`), branch `2.0`, clean tree at inspection, 7 ahead of `origin/2.0` |
| Host used for desktop regression | Linux x86_64 (CachyOS), Go 1.27.5, Node v24.22.1, Playwright 1.66.0, Google Chrome 159.0.8154.58 (`google-chrome-stable`) |

Device-detection commands run in this environment (verbatim outcomes):

```
idevice_id -l        → ERROR: Unable to retrieve device list!   (exit 255)
ideviceinfo          → ERROR: No device found!
idevicepair validate → No device found.
```

`ideviceinfo`/`idevice_id` (libimobiledevice) are installed, so a connected
and paired iPhone would have been detected. None was attached. Per the
milestone instructions, no simulator/WebKit/Desktop substitution was made
and no scenario was inferred `PASS` from a missing failure.

## 2. Package versions (verified against lockfile)

`web/package.json` and `web/package-lock.json` agree exactly; no dependency
was upgraded in this milestone.

| Package | Version |
|---|---|
| `@tanstack/db` | 1.0.0-rc.1.8 |
| `@tanstack/react-db` | 1.0.0-rc.1.8 |
| `@tanstack/browser-db-sqlite-persistence` | 1.0.0-rc.1.8 |
| `@tanstack/query-db-collection` | 1.5.4 |
| `@tanstack/query-core` | 5.108.7 |
| `@tanstack/offline-transactions` | 1.2.1 |
| `@journeyapps/wa-sqlite` | 1.4.1 |
| `@playwright/test` | 1.66.0 |
| `@mantine/core` / `@mantine/hooks` | 9.9.1 |
| `react` / `react-dom` | 19.3.1 |

## 3. Scenario results (real iOS device)

| # | Scenario | iOS result | Notes |
|---|---|---|---|
| A | Installation + initial persistence (Add to Home Screen → launch → OPFS init → reload restore) | **PASS (owner-reported, §13)** | Installed PWA launches; data survives close/reopen. |
| B | Offline read (Airplane Mode, force-close, relaunch, restored set, no false "fresh/synced" claim) | **PASS (owner-reported, §13)** | Radios off: pending state shown truthfully (not claimed synced); reopening shows stored data. Force-close vs close not distinguished. |
| C | Offline create (queue → force-close → offline relaunch → reconnect → exactly-once) | **PASS (owner-reported + server-corroborated, §13)** | Offline note queued as pending, synced on reconnect; server holds each test note exactly once. |
| D | Offline edit (edit synced record offline → restart → reconnect → exactly one revision) | **DESCOPED by owner decision (b), 2026-12-12** | PoC is create-only (no edit mutation client-side, no update endpoint server-side). Owner chose: do not extend the PoC for D; cover offline edit at finance-core time where `expectedRevision`/conflict semantics are designed (§15). |
| E | Duplicate/retry (same key+payload, same key+different payload, interrupted request, ack reconciliation, restart mid-request) | **PASS (owner-reported + server-corroborated, §15)** | Two interruption trials (`E`, `E2`): sync landed or not depending on timing, recovered on subsequent reconnects; server holds each exactly once. Same-key/different-payload remains covered by Go tests (§4), not UI-exercisable (executor owns keys). |
| F | Principal isolation (A queued offline → switch to B → no visibility/replay as B → back to A recovers) | **PASS (owner-reported + server-corroborated, §15)** | Formal sequence executed: alice's offline note (`Note`) never appeared/replayed under bob, delivered exactly once back as alice. Header gating verified (§4.2). |
| G | Service worker + lifecycle (foreground/background, close/reopen, network loss/restore, SW update, reload mid-sync, Safari↔PWA switching) | **PASS except reload-mid-sync (owner-reported, §15)** | Close/reopen, network loss/restore, banner recovery (§§13–14), SW update delivery (§14), and Safari/Chrome showing the same items (§15, online-synced convergence). Reload-mid-sync not formally exercised. No background-sync claim made. |
| H | Storage failure + eviction (OPFS/IndexedDB init failure, persistence rejection, quota/write failure) | **NOT RUN on iOS** | Desktop init-failure behaviour was proven in slice 2 (banner + disabled form, requirement 10; code: `PocPanel.tsx` storage-error alert, form disabled until runtime exists). iOS init-failure, quota rejection and eviction behaviour are unverified; quota/eviction could not be reproduced safely in a disposable desktop profile either and must not be tested by damaging real browser storage. |

§13 records the owner's real-device execution against the §12 deployment;
behaviours not exercised there remain `NOT RUN`. "OUTSTANDING" ≠ "PASS".

## 4. Desktop regression re-verification (2026-12-12, this attempt)

Run at commit `67816ad1` before writing this report. These results keep
the slice-2 baseline honest; they are **not** iOS evidence.

### 4.1 `make check` — PASS

- `tsc -b` typecheck: pass. ESLint: pass.
- Web unit tests (Vitest): **9/9 pass** (3 files — namespace pinning,
  retry classification).
- Production build: pass; emits `wa-sqlite-*.wasm` (1,129.66 kB) and
  `opfs-worker-*.js`, as expected.
- `go vet ./...`: pass. `CGO_ENABLED=0 go test ./...`: pass
  (`internal/api`, `internal/pocnotes`).

### 4.2 `make poc-e2e` — PASS (4/4, Playwright 1.66.0, system Chrome 159)

`./web/e2e/run-e2e.sh` (production build → Go embed → `POC_DEV_MODE=1`
server → Playwright): 4 passed in 11.6 s —

1. `online add, server acknowledgement, reload persistence`
2. `offline queue survives reload + offline start, delivers exactly once`
3. `one principal's queued operation never replays under another principal`
4. `second tab shares persisted rows via the collection coordinator`

Against OFFLINE_AND_SYNC §2 / TESTING_STRATEGY §3, this re-confirms on
desktop Chrome: restored-transaction delivery does not deadlock with the
shipped fire-and-forget refetch; pending optimistic state is leader-local
(follower does not show it pre-ack — asserted in test 2); relaunch-as-leader
restores the outbox (follower promotion within 30 s remains *not observed*,
unchanged from slice 2); `syncMode: 'on-demand'` is still not used
(`web/src/poc/store.ts`); server idempotency/reconciliation semantics hold
(Go: `TestIdempotentReplaySamePayload`, `TestSameKeyDifferentPayloadRejected`,
`TestSameIDDifferentKeyRejected`, `TestPrincipalScoping`,
`TestSQLiteStoreContract` — 8/8 `pocnotes` tests pass); per-principal
OPFS/coordinator/IndexedDB namespaces stay isolated (test 3). No test was
removed or weakened.

### 4.3 `X-Poc-Principal` production gating — PASS (server-side probe)

Code: PoC routes register only when `POC_DEV_MODE=1`
(`server/cmd/recuerdos/main.go`, `server/internal/api/server.go`); the
header is read only inside those demonstrator handlers
(`server/internal/pocnotes/http.go`). Live probe against a production-mode
server (no `POC_DEV_MODE`, disposable `DATA_DIR`):

```
GET  /api/v1/poc/notes  (X-Poc-Principal: alice) → 404 {"code":"not_found","message":"unknown API route"}
POST /api/v1/poc/notes  (X-Poc-Principal: alice, Idempotency-Key: k1) → 404 not_found
GET  /api/v1/session → {"authenticated":false}
```

The header selects no production principal and grants nothing. It must
remain confined to `POC_DEV_MODE=1` test routes for any future iOS run.

### 4.4 Other commands

- `make cross` — **pass**: CGO-free `linux/amd64` (20,631,403 B) and
  `linux/arm64` (19,685,656 B) binaries built. (Builds only; arm64
  *runtime* was not executed — unchanged from TESTING_STRATEGY §1.)
- `make docs-check` — pass before this report (56 links / 29 files);
  re-run after the report + doc edits in this milestone.

## 5. Static findings that affect the future device run (no device needed)

These were established by reading the current code. None is an iOS
*failure* (nothing ran on iOS); items 5.1–5.2 are prerequisites/gaps the
manual run must handle.

1. **HTTPS secure-context origin is mandatory for the device run, and the
   Go server does not provide it.** The server is plain HTTP
   (`httpServer.ListenAndServe`, `server/cmd/recuerdos/main.go`). Service
   workers and OPFS require a secure context; `http://<LAN-IP>` on an
   iPhone is not one (the localhost exception does not apply remotely), so
   a plain-LAN-HTTP attempt would fail at the platform layer and prove
   nothing about the app. The manual run must expose the disposable test
   server over HTTPS trusted by iOS — e.g. the tailnet HTTPS endpoint
   (Tailscale Serve) or a local CA installed and trusted on the device
   with matching DNS. This is test-environment setup, decided by the
   owner; no TLS code was added in this validation milestone, and nothing
   was deployed.
2. **Scenario D (offline edit) has no implementation to test** — see table
   row D. Decide explicitly whether to extend the PoC with an edit path
   (client mutation + server update/`expectedRevision`) before the device
   run, or to record D as permanently out of PoC scope and cover edit only
   at finance-core time (ROADMAP Milestone 7).
3. **Install identity is minimal:** `manifest.webmanifest` has no `icons`
   array and `index.html` has no `apple-touch-icon` /
   `apple-mobile-web-app-capable`. Expected effect is a generic Home
   Screen icon, not a functional blocker; note it in the run so a generic
   icon is not mistaken for an install failure.
4. **CSP/SW shape (inference, labelled as such):** CSP already carries
   `'wasm-unsafe-eval'` without `unsafe-eval`, and no COOP/COEP headers
   are sent. Because the desktop PoC passes without COOP/COEP, the
   wa-sqlite OPFS path in use evidently does not require
   `SharedArrayBuffer` cross-origin isolation on Chrome. Whether the same
   holds under iOS Safari/WebKit remains **unverified** — the device run
   is precisely what settles it.
5. **Storage diagnostics are not surfaced by the PoC UI** beyond namespace
   names and pending/leader/online badges (`PocPanel.tsx`). There is no
   `navigator.storage.estimate()` readout; capture storage figures via
   Safari Web Inspector (Mac) during the run (§6) or accept "not recorded".

## 6. Exact outstanding manual steps (to close this gate)

Prerequisites:

- [ ] Physical iPhone; record model, iOS version/build
      (Settings → General → About), Safari version.
- [ ] Disposable test server only: fresh `DATA_DIR`, `POC_DEV_MODE=1`,
      disposable records. Never production data; never production mode
      with the PoC header trusted.
- [ ] HTTPS origin trusted by the iPhone (§5.1) serving the production
      build (Go binary embeds `web/dist`; build at the recorded commit).
- [ ] Record: commit, TanStack versions (§2 — re-verify against the
      then-current lockfile), browser storage estimate
      (`navigator.storage.estimate()` via Web Inspector console, or the
      PoC panel's namespace names + "not recorded" if unavailable).

Then, on the device (capture screenshots + PoC panel badges at each step;
verify server state via `GET /api/v1/poc/notes` per principal or direct
SQLite inspection of the disposable DB):

- [ ] **A:** Safari → open origin → Add to Home Screen → launch from Home
      Screen → select test principal → load working set → confirm no
      storage-error banner → reload PWA → records restored. Note any
      WASM/worker/download errors.
- [ ] **B:** Online load → Airplane Mode → force-close PWA → relaunch from
      Home Screen → persisted set visible, UI does **not** claim
      fresh/synchronized (screenshot the exact wording).
- [ ] **C:** Online, confirm principal → Airplane Mode → create record →
      optimistic row + `pending: [1-9]` → force-close → relaunch offline →
      row + pending survive → reconnect → exactly one server record
      (poll server ground truth, allowing the ~60 s retry-backoff cap).
- [ ] **D:** Only if the PoC gains an edit path (§5.2): sync a record →
      offline edit → force-close/relaunch offline → edit survives →
      reconnect → exactly one server-side revision with the new text.
      Otherwise record `BLOCKED — PoC create-only` again, with the
      owner's scope decision.
- [ ] **E:** Repeat C with interruptions (toggle connectivity mid-delivery,
      kill/relaunch while pending). Server-level checks (same
      key+payload / same key+different payload) are already covered by Go
      tests; on device, confirm single logical delivery and correct
      reconciliation via pending badge + server list.
- [ ] **F:** As alice, queue offline → switch to bob (supported test
      mechanism) → alice's note absent as bob, `pending: 0` as bob →
      reconnect as bob → still absent server-side for bob → switch back to
      alice → queue intact, delivers exactly once.
- [ ] **G:** Across A–F, note foreground/background, close/reopen,
      network loss/restore, any SW update prompt/behaviour, reload during
      sync, Safari↔installed-PWA differences. Do not claim background
      sync; only recovery-on-launch matters.
- [ ] **H:** In a disposable Safari profile/install only: attempt storage
      failure observation (e.g. Web Inspector storage controls where
      available). Never corrupt/erase the owner's real browser storage.
      Record what could not be reproduced as a limitation. Confirm the UI
      never claims durable save after a failed durable write.

For each scenario record `PASS` / `FAIL` / `BLOCKED` / `NOT RUN` with
reproduction steps and evidence. A scenario with no observed failure but
also no completed run stays `NOT RUN`.

## 7. Proven vs unverified

**Proven (desktop Chrome 159 + Go server, 2026-12-12):** OPFS persistence
init/restore, offline queue survival across reload and offline relaunch,
exactly-once delivery incl. principal isolation and relaunched-leader
outbox restore, coordinator row sharing across tabs, server idempotency
semantics, namespace pinning, `X-Poc-Principal` confined to
`POC_DEV_MODE=1` routes, CGO-free amd64/arm64 builds.

**Unverified at attempt time (superseded in part by §13):** Home Screen install/launch, OPFS +
wa-sqlite worker/wasm under iOS CSP/SW, secure-context behaviour on the
test origin, suspension/force-close survival in the installed PWA,
offline launch, outbox delivery on reconnect from iOS, SW update
lifecycle, Safari↔PWA storage separation, eviction/quota behaviour,
offline *edit* (also unimplemented in the PoC), and any latency figures.

## 8. Architectural changes

None. No ADR status changed: ADR 0002/0003/0008 remain as accepted on
desktop-PoC evidence with production reliance gated on this milestone
(ROADMAP row 3); ADR 0007 is untouched. If the eventual device run fails a
critical scenario, the pre-agreed consequences are (per ADR 0003):
revisit with the smallest safe correction first (e.g. SW/CSP/precache
adjustment), and only if the limitation is inherent to the
platform/package combination consider reduced offline scope on iOS or a
different per-platform persistence — each with its maintenance cost
recorded then. Replacing TanStack DB/browser-SQLite/outbox wholesale on a
single unexplained failure would not be justified.

## 9. Remaining risks and recommended next milestone

- The gate is **partially** satisfied (§13: core install/persistence/
  offline-create flows pass on a real iPhone); D/E-formal/F-formal/G/H
  remain open, so **do not yet commit to production offline guarantees**
  (ROADMAP Milestone 7 requires "3 passed (or scoped per its outcome)").
- Recommended sequence: (1) owner runs §6 with a physical iPhone and an
  HTTPS test origin (or provides device + operator); (2) owner decides
  the §5.2 edit-path question so scenario D is either coverable or
  explicitly descoped from the PoC; (3) ROADMAP Milestone 4
  (authentication) may proceed in parallel per-sequencing notes, but
  offline finance reliance (Milestone 7) waits for this gate's verdict.

## 10. Changes made in this milestone

- Added this report: `docs/poc/ios-validation-report.md`.
- Evidence-only pointers added in `OFFLINE_AND_SYNC.md` (§2.5, §11),
  `TESTING_STRATEGY.md` (baseline) and ADR 0003 (evidence note). No code
  changes, no dependency upgrades, no test removals/weakening.
- Committed (see `git log`); nothing pushed; nothing deployed.

## 11. Commands run in this milestone

| Command | Outcome |
|---|---|
| `git status` / branch / remotes / `git log` (inspection) | branch `2.0`, clean, 7 ahead of `origin/2.0`, HEAD `67816ad1` |
| lockfile vs `package.json` version check | exact match (§2) |
| `idevice_id -l`, `ideviceinfo`, `idevicepair validate` | no device found (§1) |
| `make check` | PASS (typecheck, lint, 9 web tests, build, vet, Go tests) |
| `make poc-e2e` | PASS 4/4 (11.6 s) |
| `go test ./internal/pocnotes/ -v` | PASS 8/8 |
| production-mode probe (no `POC_DEV_MODE`, `X-Poc-Principal` GET/POST) | 404 `not_found` (§4.3) |
| `make cross` | PASS (linux/amd64 + linux/arm64 CGO-free) |
| `make docs-check` | PASS (pre-report; re-run after edits — see commit) |

**Not run:** every real-device iOS scenario A–H (no device); arm64 runtime
execution; any simulator/WebKit substitute (deliberately not used as
evidence); production deployment (out of scope).

## 13. Owner-executed real-device results (2026-12-12, against §12 deployment)

The owner ran the installed PWA on a physical iPhone (device model/iOS
build not supplied — to be recorded if the gate is formally closed) and
reported, verbatim in substance: *"working perfectly. Saving online
works, turning off cellular and wifi shows and saving shows as pending
and after connecting to wifi it synced too. Closing and opening the app
has data stored too."*

Server corroboration (agent query via the deployment API immediately
after the report): alice holds `Hi` and `Offline test` **exactly once
each** (plus the agent's deployment probe note); bob holds `Im bob` and
`Offline test 2` exactly once each, with **no alice notes** in bob's list.

Confirmed on the real installed iOS PWA:

- **A** — Home Screen PWA launches; online save works; data survives
  close/reopen (OPFS init + wa-sqlite work under iOS Safari/PWA).
- **B** — With cellular + Wi-Fi off, data is shown and saves present as
  **pending** (truthful offline state, not claimed synced); stored data
  visible after reopening.
- **C** — Offline-created note queued pending, then **synced on
  reconnect**; server holds it exactly once (§4 idempotency path
  exercised end-to-end from iOS).
- **G (partial)** — close/reopen and network-loss/restore recovery work.

Not exercised (remain `NOT RUN` formally): D (blocked — PoC create-only),
E duplicate-key/interruption matrix, F offline-queue principal-switch
sequence, G (SW update, reload-mid-sync, Safari↔PWA switch), H (storage
failure/eviction/quota). Force-close vs close and Airplane Mode vs radios
off were not distinguished in the report; device model/iOS build were not
recorded. On this evidence the OPFS + IndexedDB-outbox architecture is
**vindicated for the core iOS offline flows**; ADR 0003's gate narrows to
the outstanding items above rather than the whole stack.

## 14. Formal C sequence + health-banner defect found and fixed (2026-12-12)

The owner then ran the formal C sequence: load online → radios off →
save (pending) → close app → reopen **offline: still pending** → go
online: **synced, pending 0**. Server corroboration: alice holds 5 notes,
each exactly once, including `Test offline before closing` and
`Test proline 2`. **C upgraded to formal PASS** (full sequence incl.
offline relaunch with pending intact).

One defect surfaced (owner screenshot): after reconnect, sync had
succeeded but the header banner still showed red **"API UNREACHABLE"**
until reload. Root cause (app defect, all platforms): `App.tsx` fetched
`/api/v1/healthz` only on mount, so a state captured offline never
recovered on reconnect (the outbox executor has its own connectivity
listener; the banner did not). Fix (`66906e3a`): refetch health on
`online`/`offline` events and on `visibilitychange`→visible (each refetch
aborts the previous); error-card copy no longer prescribes the dev-server
command. Regression: new Playwright test *health banner tracks
connectivity changes without reload* — **failed before the fix**
(banner stuck), passes after; full suite 5/5, `make check` green.
Redeployed as `sha-66906e3-poc` (argocd-apps-k8s `72ba04c`,
Synced/Healthy; live bundle verified to contain the fix). **Owner
re-confirmed on iOS: banner now clears without reload** — G sub-item
"network-restoration truthfulness" = **PASS**. (The fix reaching the
installed PWA via SW refresh also evidences the SW update path working
for a same-cache-version deploy.)

## 15. Owner round 2: F/E/G-safari + D decision (2026-12-12)

Owner-reported, server-corroborated by agent query immediately after
(alice: 8 notes, no duplicates; bob: 2 notes, no duplicates):

- **F — formal PASS.** Owner: *"working perfectly"*, alice note text
  `Note`. Server: `Note` exactly once under alice, zero under bob —
  alice's offline queue neither showed nor replayed under bob, and
  delivered exactly once on switch-back.
- **E — PASS.** Owner trials with texts `E` and `E2`: *"it either syncs
  or doesn't, depending on how fast I do it but it can recover multiple
  times it seems"* (radios toggled mid-sync). Server: each exactly once.
  Repeated interruption + reconnect recovery works on iOS; combined with
  formal C (§14) restart-while-pending, the retry/recovery surface is
  covered. Same-key/different-payload stays Go-test-only (§4).
- **G (Safari/Chrome) — observed.** Owner opened the URL in Safari and
  Chrome on the iPhone: both show the same items as the installed PWA.
  Caveat recorded: this was online, so lists converge from the server
  regardless of per-context local storage; whether iOS browser contexts
  share OPFS/IndexedDB with the installed PWA for *offline-only* state
  was not distinguished. No product requirement depends on that
  distinction (per-context stores are a safe default either way).
- **D — owner decision (b) confirmed:** *"yeah let's wait for b"* —
  descope offline-edit from the PoC gate; cover it at finance-core time
  with `expectedRevision` semantics (ROADMAP Milestone 7).
- Device model / iOS build still not supplied (minor; gate record
  incomplete on this field only).

**Gate state after §§13–15:** A/B/C/E/F PASS (real iOS, server
corroborated); G PASS except formal reload-mid-sync; D descoped by owner
decision; H NOT RUN (accepted limitation — cannot be reproduced safely
on iOS; mitigations specified in OFFLINE_AND_SYNC §10). ADR 0003's iOS
gate is satisfied for the core offline architecture; remaining items are
explicit, bounded, and carried into finance-core (Milestone 7).

## 12. Addendum (2026-12-12, after the gate attempt): test deployment live

On the owner's explicit instruction (superseding the original
"do not deploy" scope for this purpose), the PoC build was deployed to the
homelab Kubernetes cluster so the §6 runbook can be executed on a real
iPhone.

- **URL:** `https://recuerdos.juancasa.party` (existing internet-gateway
  HTTPS endpoint — a secure context, satisfying §5.1; hostname/namespace
  `recuerdos` unchanged). This **replaced** the old pre-rebuild deployment
  (owner: "old version isn't needed anymore"); the old pod/chart are gone.
- **Image:** `ghcr.io/moto999999/recuerdos-web:sha-3316814-poc`
  (digest `sha256:36c2305a…`), built from recuerdos commit `33168141`
  (Dockerfile-equivalent static binary). Kiri could not build: its engine
  cannot mount container rootfs on this host's kernel
  (`7.3.7-2-cachyos` has no overlayfs — `mount …/rootfs: No such device`),
  so the image was assembled as an OCI layout and pushed with skopeo using
  the existing `~/.docker/config.json` GHCR credentials. The in-repo
  `Dockerfile` remains the reproducible build path for builder-capable
  environments. A standalone docker CLI 29.10.2 was placed at
  `~/.local/bin/docker` (user-local; kiri requires a docker CLI to
  delegate to).
- **Mode:** `POC_DEV_MODE=1` with `DATA_DIR=/data` on a fresh 1Gi PVC
  (`recuerdos-data`, SQLite; disposable test data only). ArgoCD app
  `recuerdos` (local chart `charts/recuerdos` in `argocd-apps-k8s`,
  commit `d6bce19` after rebase over two unrelated frigate commits):
  `Synced/Healthy`. Verified live: `/api/v1/healthz` ok, `/readyz` ready,
  PoC create/list round-trip, app shell served.
- **Incident during cutover:** ArgoCD prune (from the old app) deleted the
  namespace's `ghcr-secret`; the new pod hit `ImagePullBackOff` (401
  anonymous) until the secret was recreated out-of-band from the local
  docker config (user `moto999999`). The recreated secret is untracked by
  ArgoCD and will not be pruned again.
- **Security warning:** `POC_DEV_MODE=1` on a publicly reachable hostname
  means anyone who can reach the URL can use the unauthenticated PoC-notes
  harness (`X-Poc-Principal` is not authentication — server logs warn
  accordingly). Acceptable only because the data is disposable test data
  on a throwaway database. **Remove `POC_DEV_MODE` (and ideally retire
  this deployment) when device testing ends.**
- At deployment time iOS scenarios A–H were still `NOT RUN`; the owner's
  subsequent execution is recorded in §13.
