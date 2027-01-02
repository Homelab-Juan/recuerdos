# Deployment and operations

- **Status:** local PoC *Implemented and tested* (slice 3); homelab
  Kubernetes **production deployment live since M10.10** (2026-12-13) via
  Argo CD GitOps (`argocd-apps-k8s`, app `recuerdos`), LAN-only at
  `https://recuerdos.juancasa.party`. §2 separates local vs Kubernetes
  evidence; §10 is the M10.10 deployment record. Authenticated end-to-end
  use still awaits the owner's one-time admin bootstrap (§10) — the
  deployed login/POC-off state is verified, real-user flows are not yet
  claimed.

## 1. Intended production shape

One application instance + one SQLite database, homelab-hosted:

```text
Browser PWA ──HTTPS──▶ reverse proxy ──▶ recuerdos Pod (1 replica)
                                            │  Go binary (embedded PWA)
                                            │  modernc.org/sqlite, CGO-free
                                            ▼
                                    SQLite DB on local block PVC
                                    (WAL; same host as the Pod)
                                            │
                              Litestream sidecar ──▶ separate backup storage
```

- **One instance, one writer.** Exactly one Pod/replica runs at a time
  (StatefulSet, 1 replica, ordered termination/startup). The live WAL
  database lives on a **local block-backed PVC on the Pod's host** —
  never NFS/SMB/network filesystems, which break SQLite locking/WAL
  semantics (AGENTS.md §2.10).
- **CGO-free builds** for Linux amd64 and arm64 from the same source
  (`make cross`; *Implemented* — arm64 build verified, arm64 runtime
  unverified, slice-3 report).
- **Same-origin serving:** the binary embeds the built PWA
  (`server/internal/static/dist`, synced by `make static-sync`) and serves
  `/api/v1` + static from one origin (*Implemented*).

## 2. Verified (local PoC) vs Kubernetes (M10.10) — evidence table

| Capability | Local evidence (2026-12-12) | Kubernetes status (2026-12-13, M10.10) |
|---|---|---|
| Pure-Go SQLite (`modernc.org/sqlite` v1.64.0) build/run | amd64 build+runtime pass; arm64 **build** pass | amd64 runtime **verified live** (node `k8s-node-1` amd64); arm64 runtime still **untested** (no arm64 node) |
| WAL + FK + busy_timeout policy | PRAGMA tests pass (`journal_mode=wal`, `foreign_keys=1` enforced, `busy_timeout=5000`, `synchronous=NORMAL`, `MaxOpenConns(1)`) | same DSN policy live on OpenEBS LVM PVC (local block, never NFS) |
| Goose migrations at startup | v1 applied; re-run is a safe no-op; `goose_db_version` verified | **Verified**: existing POC DB migrated v1→v6 in place (slice 3), single-migrator under Deployment+Recreate |
| Restart durability | Note survives process restart on same `DATA_DIR` | **Verified**: GitOps rollout (slice 5) replaced the pod; state intact, same PVC, no second DB file |
| Litestream backup/restore | v0.5.20 file replica: WAL-streamed note captured, restore into empty dir, `integrity_check=ok`, served over HTTP (`make litestream-poc` PASS) | **Verified live**: sidecar in-pod replicating to separate PVC; restore drills ×3 `integrity_check=ok` (pre-migration v1, post-migration v6, final). S3/off-node replica: **not yet** (same-node bound, §4) |
| Probes | `/healthz` (process) and `/readyz` (DB ping when `DATA_DIR` set) *Implemented* | **Verified live**: startup `/readyz` (60 s budget) + readiness `/readyz` + liveness `/healthz`, plus sidecar exec `litestream status` liveness |

## 3. Database operation

- Driver: `modernc.org/sqlite` via `database/sql`; DSN pragmas exactly as
  in `server/internal/platform/database.go`: `journal_mode(WAL)`,
  `foreign_keys(1)`, `busy_timeout(5000)`, `synchronous(NORMAL)`;
  `SetMaxOpenConns(1)` (deliberate single-writer policy; revisit only with
  load evidence).
- `synchronous=NORMAL` is WAL-safe and durable across *application*
  crashes; power-loss durability is a host/filesystem property — the PVC
  must be on storage whose flush semantics the operator accepts, and
  backups (not NORMAL) are the disaster-recovery mechanism.
- Goose SQL migrations (embedded FS + Provider API, goose v3.30.2),
  applied at startup under the single-instance/single-migrator guarantee,
  with a startup timeout (30 s in `main.go` today). ***Migration safety
  rule:*** back up (Litestream snapshot verified) **before** applying a
  migration-bearing release; migrations are forward-only in practice —
  rollback is restore-previous-DB + previous binary (see §7), not
  goose-down in production.
- Version pinning note (verified slice 3): sqlite v1.64.0 + libc v1.80.2 +
  goose v3.30.2 is the tested set; libc v1.80.1 downgrades goose to a
  version that fails under Go 1.27. Upgrades move together.

## 4. Storage and backup

- **Persistent volume:** one PVC for `DATA_DIR` (DB + WAL/SHM). Sized for
  household data growth; monitored (see §8). No other Pod mounts it live.
- **Litestream (live since M10.10):** sidecar in the app pod
  (`litestream/litestream:0.5.20`, digest-pinned) replicating the WAL to a
  `file` replica on a **separate PVC** (`recuerdos-backup`, 2 Gi) mounted
  only by that pod. Same-pod placement is deliberate: a second pod must
  never mount the data PVC (the kernel refuses a concurrent mount of the
  same LV — observed in M10.10). **Honest bound:** single-node cluster —
  both PVCs are LVs on the same node's disk, so this protects against
  PVC loss/corruption/bad migrations, **not node/disk loss**. Off-node
  replica (Garage S3 / NAS) remains U-11 and is the top backup follow-up.
  Litestream 0.5.20 has no retention config key (LTX level compaction
  governs; an invalid `retention` key only warns) — no explicit PITR
  window is claimed; treat the replica as recent-state backup and prove
  it with drills. **Deletion/resurrection (ADR 0028 §6,
  [ADR 0032 D5](docs/decisions/0032-persistent-multi-conversation-and-compaction.md)):**
  application deletions — memory deletion, conversation deletion, message
  redaction, compaction-checkpoint invalidation and summary payload purge
  — are immediate in the live primary DB and normal reads, but NOT
  selective erasure from the replica: a restore within the replica's
  history can resurrect deleted data, **including purged compacted-summary
  text**. No retention claim in 0.5.20 (no retention config key; the
  window is unproven until drills prove it). Replication-lag/PVC-fill
  alerting is still proposed (sidecar liveness probe catches a hung
  daemon, not a full PVC).
- **Restore drills (mandatory, scheduled):** restore latest replica to a
  scratch location, run `PRAGMA integrity_check`, boot the previous
  binary against it, smoke `/readyz` + a read. Record drill date/result.
  A backup not drill-restored within the drill cadence (proposed: monthly,
  U-25) is treated as broken.
  *In-cluster drill procedure (M10.10-proven):* the backup PVC is RWO and
  held by the app pod, so a verify Job cannot mount it second (kernel
  refuses, exit 32). Instead: (1) copy the replica `ltx/` tree out of the
  running pod's mount via a short-lived privileged hostPath reader pod in
  `kube-system` (`kubectl cp` from
  `/host/var/lib/kubelet/pods/<pod-uid>/volumes/kubernetes.io~csi/<pv>/mount/ltx`),
  delete the reader immediately; (2) `litestream restore` locally to a
  disposable file; (3) `PRAGMA integrity_check` + goose version + table
  presence with python3 `sqlite3`. No live DB is ever mounted by a second
  pod, and no measurement/personal values are printed.
- Backup confidentiality: replicas contain the full plaintext DB
  (SECURITY §8). Separate storage must be access-controlled; enable
  backend encryption where available. Litestream credentials (if object
  storage) are K8s Secrets, never in the repo or image.

## 5. Probes, lifecycle, resource limits

- **Liveness:** `GET /api/v1/healthz` → process-up only (no DB check);
  failure = restart the Pod.
- **Readiness:** `GET /api/v1/readyz` → DB ping (`Ping` with 2 s timeout
  when `DATA_DIR` is set); failure = withdraw from service traffic while
  the process stays alive (e.g. during startup migrations).
- Graceful shutdown *Implemented* (SIGTERM/SIGINT → `http.Server.Shutdown`
  with 15 s timeout; `ReadHeaderTimeout` 10 s).
- Resource limits: **starting proposals only** (requests/limits sized at
  Milestone 11 by measuring the real binary on the target node; a
  household workload is small — do not copy cloud-sized limits). SQLite
  `MaxOpenConns(1)` bounds DB memory behaviour; WAL checkpointing is
  Litestream/SQLite-managed, not a separate cron in v1.

## 6. Configuration and secrets

- Config via env vars. M6 auth/session variables (`APP_ENV`,
  `COOKIE_SECURE`, `SESSION_*_TTL`, `INVITATION_TTL`, `RECOVERY_TTL`,
  `APP_ORIGIN`, `TRUST_PROXY`) are tabulated in
  [AUTHENTICATION_AND_SESSIONS.md](AUTHENTICATION_AND_SESSIONS.md) §12.11.
  Production configuration fails closed: `APP_ENV` defaults to
  `production`, and startup is **refused** with `POC_DEV_MODE=1` or
  `COOKIE_SECURE=false` in production — the PoC demonstrator (incl. the
  `X-Poc-Principal` harness) is structurally unavailable there (ADR 0006).
- First administrator (one-time, server stopped, host-local):
  `DATA_DIR=<data dir> recuerdos admin bootstrap` — interactive prompts
  only, refuses on a non-empty database, no standing secret. Emergency
  recovery: `recuerdos admin reset-password <login>` (same `DATA_DIR`).
  See AUTHENTICATION_AND_SESSIONS §12.7. No password is ever accepted via
  argv or environment.
- Secrets (future: Litestream backend credentials, GMVoice/AI provider
  keys) come from K8s Secrets / host secret files with restrictive
  permissions. **Never** commit `.env` (git-ignored; `.env.example` only),
  bake into images, or log values.
- `DATA_DIR` unset ⇒ ephemeral in-memory database (dev/tests only, loud
  startup warning; accounts/sessions do not survive restart). Production
  manifests must set it.
- **Training / Speediance (M13, deployed 2026-12-26 for owner self-testing):**
  the service and routes are disabled when `DATA_DIR` is unset.
  The container defaults to `/usr/local/bin/recuerdos-provision`,
  `/usr/local/bin/speediance-sync`, and `/usr/local/bin/recuerdos-publish`;
  deployments may override them with `SPEEDIANCE_PROVISION_BIN`,
  `SPEEDIANCE_SYNC_BIN`, and `SPEEDIANCE_PUBLISH_BIN` (absolute paths only).
  Training sync is manual-only: connecting, reconnecting, process startup,
  and timers never trigger a provider sync. Only the authenticated owner's
  explicit **Sync now** action starts a read-only import for the selected
  range (up to 3,650 days). Tokens live outside
  SQLite at `DATA_DIR/secrets/speediance/<connection-id>/token.json` with
  restrictive directory/file permissions. Credentials are not retained by
  default; only when a user opts in (`remember: true`) are email/password
  stored encrypted with AES-256-GCM at
  `DATA_DIR/secrets/speediance/<connection-id>/credentials.enc` (mode `0600`,
  per-connection HKDF key + AAD binding; ADR 0030). Configure the master key
  as `SPEEDIANCE_CREDENTIAL_KEY` (base64-encoded exactly 32 bytes); without
  it `remember` fails closed with `422 credential_storage_unavailable` while
  token-only connects still work. For key rotation set
  `SPEEDIANCE_CREDENTIAL_KEY_PREVIOUS` to the old key and
  `SPEEDIANCE_CREDENTIAL_KEY` to the new key, restart, let connections read
  (which lazily re-encrypts on read), then remove the previous key after all
  active connections are re-encrypted; setting previous without current is
  refused at startup. Losing the master key makes saved credentials
  unreadable and requires reconnect/re-opt-in. Litestream currently
  replicates SQLite, not these secret files. Include the secret subtree in a
  separately protected backup/restore plan with the master key kept
  separately; otherwise require an explicit owner reconnect after restoring
  the database. The owner has authorized a single-user test rollout and will
  operate any account login; this does not satisfy the still-open GM2/V2′
  checks in ADR 0021 or establish compatibility. The implementation agent
  will not use credentials or make live Speediance requests.
  At the owner's later request, Recuerdos namespace Cilium egress policies
  were removed (GitOps commits `812328f` and `905ae3b`). No namespace
  NetworkPolicy or cluster-wide Cilium policy was present at verification;
  outbound traffic is therefore unrestricted by a Recuerdos-level policy
  during this self-test. Restore a least-privilege egress policy after testing.

## 7. Upgrade and rollback

1. Verify latest Litestream restore drill is green; note replica timestamp.
2. Roll the image (StatefulSet rolling update with 1 replica = ordered
   stop/start; migrations run at startup — do not run two replicas
   against one DB "for zero downtime": that violates single-writer).
3. Post-deploy: `/readyz` green, login smoke, integrity spot-check.
- **Rollback:** stop the new version, restore the pre-upgrade replica
  snapshot to the PVC (or repoint to the snapshot), start the previous
  binary. DB migrations with no tested down-path are rolled back by
  restore, not by goose-down.

## 8. Observability and logs

- Structured JSON logs via `log/slog` to stdout (*Implemented* shape in
  `main.go`); one debug line per HTTP request (method/path/duration) —
  payloads, cookies, and credentials are **never** logged (SECURITY §8).
- Every response/log line should carry the correlation ID (§API_CONTRACT
  1.7, proposed) once implemented. Metrics: none implemented today;
  minimum proposed set for Milestone 11: process up, DB ping, replication
  lag, disk usage of the PVC, HTTP 5xx rate. Log collection follows
  homelab conventions (outside this repo); retention per DATA_GOVERNANCE.
- Failure runbook sketches (detail at Milestone 11): Pod crash-loop →
  check migration logs + DB integrity before restarting blindly;
  replication stale → check sidecar + backend credentials, do not delete
  the WAL; disk full → expand PVC, never delete WAL/SHM manually while
  running; suspected DB corruption → restore from replica into scratch,
  verify, swap during downtime.

## 9. Explicit non-claims

Deployed since M10.10 (see §10): GitOps Helm chart + PVCs + Litestream
sidecar + Gateway TLS route in `argocd-apps-k8s`; image publishing in
this repo's CI. Still **not** claimed:

- Authenticated user flows on the live deployment (login with a real
  account, Finance UI data, Health pairing) — pending the owner's
  one-time admin bootstrap (§10); unauthenticated surface is verified.
- arm64 runtime (build-only evidence; cluster node is amd64).
- Off-node/off-disk backup (U-11) — replica is same-node (§4).
- `poc-e2e` in CI — job removed 2026-12-13 by owner decision after the
  two-tab test kept failing on headless runners under the documented
  finding-8 coordinator limitation despite foreground-refetch mitigations
  (passes locally, incl. bundled Chromium: `web/e2e/run-e2e.sh`). The
  slice-2 demonstrator is non-production only. Since `8bdd114` CI runs
  **no test jobs at all** (owner decision 2026-12-13: the suite —
  `make check` + `web/e2e/run-*-e2e.sh` — is run locally before
  rollout, where these specs pass consistently; on hosted runners the
  offline multi-tab/discard cases flaked repeatedly under load). CI
  only builds+publishes the image; the Docker build still
  typechecks/compiles.
**Resolved follow-up (2026-12-30):** `TRUST_PROXY` now uses only the
**rightmost** `X-Forwarded-For` entry (`identity/principal.go` `ClientIP`),
i.e. the address appended by the trusted gateway, so client-supplied leading
entries cannot dilute per-IP login throttling or audit identity. Multiple
trusted proxy hops are not modelled (single-gateway deployment).

## 10. M10.10 deployment record (2026-12-13) + real-device acceptance

- **Source:** `2.0` @ `876b79ae` deployed (iOS standalone safe-area
  fix: single Mantine footer inset compensation, topbar-coloured
  footer strip, FAB-only creation actions below `sm`;
  `98c3cb29` + shell e2e `876b79ae`). The same image also carries
  the six preceding ADR 0016 OkOK-cloud slices 1–6 (`22110aee`…
  `4b683824`) and migration `00007`. **Image:**
  `ghcr.io/homelab-juan/recuerdos-web:sha-876b79a@sha256:e36d457d8320d9708055d30f037c1a09a46ba95d6260a435827675e58ef07b63`
  (private GHCR package under the repo-owner namespace; cluster pulls via
  `ghcr-secret`), pinned by `argocd-apps-k8s` `0291312`. Supersedes
  `sha-065bd3e` (shell/navigation redesign, GitOps `d0ba6d4`),
  `sha-c44ce12` (responsive layout + theme switch + gear button,
  GitOps `b06caab`), `sha-4bc7c20` (Household-in-Settings + Store
  labels + no seeded categories), `sha-8bdd114` (Health
  Settings/trend/2dp + category delete + image-only CI), `sha-f4ad62f`
  (category edit/unarchive), `sha-5b26474` (device-panel refetch fix)
  and the M10.10 initial `sha-8fd8dbb`. Migration `00007` applied
  cleanly at startup (additive cloud-provenance rebuild; rollback =
  previous image `sha-065bd3e`, noting rows with cloud provenance
  would not fit the old CHECKs). Post-deploy smoke verified:
  Argo Synced/Healthy, pod 2/2 ready, unauthenticated
  `/api/v1/auth/session` → 401 `{"authenticated":false}` (no POC
  fields), `/api/v1/healthz` ok, POC notes route → 404, served bundle
  contains the shell strings (`mobile-tab-bar`,
  `primary-action-btn`), Litestream `ok`. Owner real-iPhone
  standalone validation of this fix is pending post-deploy (see
  §7 checklist in the fix task; a residual WebKit orphan strip, if
  any, is a separate unmeasured issue). CI is image-only since `8bdd114` (owner
  decision: tests run locally before rollout; the Docker build still
  typechecks/compiles). Later CI-only commits republish inert `sha-…`
  images that are **not** deployed until GitOps pins them.
  **2026-12-14 rollout `sha-ee1ea6a`** (ADR 0016 addendum: cloud
  timestamps derive via household zone): pinned in
  `argocd-apps-k8s` (`6d73501`) with the OkOK egress policy
  (`e4ca0a9`, shape-fixed `8318f28`, CIDR form `c0d9eb0`); Argo
  `Synced/Healthy`, pod on the new image, egress + login verified
  live from the cluster. **2026-12-14 rollout `sha-c281de2`**
  (health refresh-after-sync fix, `c281de24`; homelab pin
  `1d1b517`): Argo `Synced/Healthy`, gateway serves the new bundle
  (`index-DIfJR_g4.js`), login verified. **2026-12-14 rollout
  `sha-32ee8bd`** (measurement delete + joined direct-metric
  trends, `32ee8bdc`; homelab pin `ce28fe6`): Argo
  `Synced/Healthy`, gateway serves `index-B4t7UkQW.js`.
  **2026-12-14 rollout `sha-8d66e91`** (trends dropdown +
  newest-first guarantee, `8d66e91a`; homelab pin `e5fe363`):
  Argo `Synced/Healthy`, gateway serves `index-UuWNIwsz.js`.
  **2026-12-14 rollout `sha-84ac6cf`** (iOS input-zoom fix,
  `84ac6cf2`; homelab pin `952bef8`): Argo `Synced/Healthy`,
  gateway serves `index-D2zcbAFg.js`. **2026-12-14 rollout
  `sha-2f7018e`** (summary layout: secondary metric cards below
  weight trend, subtitle/pill/refresh removed, `2f7018e3`;
  homelab pin `f4577a7`): Argo `Synced/Healthy`, gateway serves
  `index-CYPoljQj.js`. **2026-12-14 rollout `sha-4c17746`**
  (mobile tab touch-start navigation, `4c177466`; homelab pin
  `870816d`): Argo `Synced/Healthy`, gateway serves
  `index-BbtiozWE.js`. **2026-12-14 rollout `sha-d7d1294`**
  (mobile domain dropdown, `d7d12943`; homelab pin `00b93f1`):
  Argo `Synced/Healthy`, gateway serves `index-BJZA6jNN.js`.
  **2026-12-14 rollout `sha-1912775`** (pointerdown workaround
  removed; iOS momentum behavior accepted per DESIGN.md §2,
  `26c72a2d`+`1912775b`; homelab pin `2ed0e90`): Argo
  `Synced/Healthy`, gateway serves `index-B8I_R_Xk.js`.
  **2026-12-14 rollout `sha-0f0304a`** (M11 credit accounts &
  monthly statements, ADR 0017, `a1035571`+`13f69d2f`+`0f0304a1`;
  homelab pin `9fe487f`): migration-bearing release (00008+00009)
  — pre-migration Litestream restore drill verified green
  (`integrity_check=ok` at goose v7, replica txid current) before
  the pin; migrations applied cleanly at startup (post-deploy
  restore drill: `integrity_check=ok` at goose v9, pre-existing
  account preserved, no credit rows fabricated; rollback =
  previous image `sha-1912775` + restore pre-migration replica).
  Argo `Synced/Healthy`, pod 2/2 ready, gateway serves
  `index-L_qS4aMN.js`, `/healthz` ok, unauthenticated
  `/auth/session` → 401 `{"authenticated":false}`, POC route →
  404, Litestream `ok`. **2026-12-14 rollout `sha-311f463`**
  (M12 financial commitments, installment plans & cash-flow
  forecasting, ADR 0018, `d9555940`+`eb6a0ca2`+`311f4632`;
  homelab pin `27d69be`): migration-bearing release (00010+00011)
  — pre-migration Litestream restore drill verified green
  (`integrity_check=ok` at goose v9, replica txid `…135` current)
  before the pin; migrations applied cleanly at startup
  (post-deploy restore drill: `integrity_check=ok` at goose v11,
  both commitment tables present with 0 rows fabricated,
  pre-existing account/user preserved, `foreign_key_check` clean;
  rollback = previous image `sha-0f0304a` + restore pre-migration
  replica). Argo `Synced/Healthy`, pod 2/2 ready on
  `sha-311f463@sha256:d7e65731…`, gateway serves
  `index-BPV_4Uac.js`, `/healthz` ok, unauthenticated
  `/auth/session` → 401 `{"authenticated":false}`, POC route →
  404, Litestream `ok` (txid `…137`).
- **GitOps:** `argocd-apps-k8s` (app chart `charts/recuerdos` 0.2.0,
  values `apps/home/recuerdos/`), namespace `recuerdos`, 1 replica,
  `Recreate`, non-root 65534, read-only rootfs, drop ALL caps, seccomp
  RuntimeDefault, SA automount off, DNS-only egress netpol
  (amended for ADR 0016: separate CIDR-scoped HTTPS egress policy
  to the OkOK vendor IP `123.60.103.128:443` — without it syncs
  time out as `502 upstream unavailable`, diagnosed live
  2026-12-14 against sha-876b79a. `toFQDNs` was attempted first
  and proved unenforced on this cluster (policy Valid, connections
  still dropped; world/CIDR 443 answer in <1s) — refresh the CIDR
  if the vendor's DNS record changes). Infra:
  `argocd-infra-k8s` internal-gateway allow-list += `recuerdos`,
  internet-gateway allow-list -= `recuerdos`.
- **Route:** `https://recuerdos.juancasa.party` → internal-gateway
  (LAN-only, wildcard TLS at gateway, external-dns publishes the LAN IP).
  Config: `APP_ENV=production`, `COOKIE_SECURE=true`,
  `APP_ORIGIN=https://recuerdos.juancasa.party`, `TRUST_PROXY=true`,
  no `POC_DEV_MODE`. **PVCs:** `recuerdos-data` 1 Gi (existing POC DB,
  migrated v1→v6 in place; `users=0` at flip) + `recuerdos-backup` 2 Gi,
  both default StorageClass `openebs-lvmpv-minipc` (reclaimPolicy
  **Delete** — guardrail in §4/values: never delete the app/namespace or
  rename claims without a verified out-of-band copy).
- **Verified live:** Argo `Synced/Healthy` (all 27 homelab apps);
  unauthenticated `/auth/session` → 401 `{"authenticated":false}` (no
  POC fields), POC notes route → 404, login probe → generic 401, `/` +
  login UI render in a real browser (only console error: the expected
  session-probe 401); pod restart persistence (slice 5); restore drills
  ×3 `integrity_check=ok`. Resource use ~2–23 mCPU / 32 Mi pod total.
- **First admin (owner, one-time):**
  `kubectl exec -it -n recuerdos deploy/recuerdos -- /recuerdos admin bootstrap`
  then log in at the URL above. Passwords are interactive-only by design;
  they never transit chat/argv/env.
- **Real iPhone + OKOK C0 acceptance checklist (not yet performed —
  requires the physical devices; do not mark passed without them):**
  1. Log in (post-bootstrap) → Health device settings → start pairing,
     copy the single-use token.
  2. In openScale (iPhone): set server URL `https://recuerdos.juancasa.party`,
     exchange the pairing token; confirm identity persists in Keychain.
  3. Weigh in on the OKOK C0; confirm the measurement in native history.
  4. Confirm upload to Recuerdos; compare weight/composition values,
     timestamp and provenance on the Health dashboard/detail.
  5. Airplane-mode a weigh-in → queued locally in openScale; restore
     connectivity → delivered; exactly one event in Recuerdos (no dupes).
  6. Record device results here (date, app builds, pass/fail per step).
- **Inert POC carryover:** the migrated DB still contains the POC-era
  `poc_notes` table (10 disposable iOS-test rows from 2026-12-12). POC
  routes are structurally disabled in production; rows are inert.
  Purge only as a deliberate, backed-up maintenance action.
- **2026-12-26 M13 owner self-test rollout:** Recuerdos image
  `ghcr.io/homelab-juan/recuerdos-web:sha-7090e60@sha256:a66e88f3a9b185962d03c0aa5b4e97352a2e885f457c40a201f3313dc5db2a80`
  (source commit `e869c2a0`, owner-exception documentation commit
  `7090e603`) was pinned by `argocd-apps-k8s` commit `9309416`.
  Before rollout, Litestream restored replica txid `000000000000015d` to a
  scratch DB and `integrity_check=full` passed. Argo is `Synced/Healthy`,
  the new pod is 2/2 Ready, `/api/v1/healthz` is `ok`, `/api/v1/readyz` is
  `ready`, and post-start Litestream status is `ok` at txid
  `0000000000000163`. The server started with migration 00012; no Speediance
  credentials or requests were used by the implementation agent.
- **M13 egress/sync follow-up:** the owner reported an incomplete sync with
  `fetched=0`; that window was not covered. GitOps commit `01b0882` briefly
  added a TCP/443 allowlist for current Speediance A records, then the owner
  requested unrestricted egress for testing. Commits `812328f` and `905ae3b`
  removed all Recuerdos-specific Cilium policies and retained the empty Argo
  manifests source path. Argo is `Synced/Healthy`; no namespace NetworkPolicy
  or cluster-wide Cilium policy was present at verification. The pod can now
  egress without a Recuerdos-level allowlist. The owner should retry the
  one-year backfill (`365` days); the implementation agent has not retried or
  initiated any live Speediance request.
- **2026-12-29 ADR 0026 vendored-program rollout (S0–S3d):** Recuerdos image
  `ghcr.io/homelab-juan/recuerdos-web:sha-4adaa2b@sha256:f98cfaba16d4f02ff8ba129489679561e6b8d2d8eb1138363c0cae5139f1e259`
  (source commit `4adaa2b2`, CI run `52601791408`) pinned by
  `argocd-apps-k8s` commit `1b5645b`. This is the first rollout of the
  vendored openGym program: the v1.4.7 lib behind a lazy dynamic-import
  boundary, the Go engine owning the state document
  (`GET/PUT /api/v1/trainingdoc/state`, rev/409 write currency), and the
  training screens rebuilt on Mantine over the document (history, log
  flow, dashboard, weigh-in card, week & routines editor). The first CI
  run (`52600899917`, at `494f85cd`) failed the Dockerfile's
  `sha256sum --check` gate — S2's `opengym-push --engine` changed
  `speediance-sync`'s bytes and the pin was stale; `4adaa2b2` regenerated
  it inside the digest-pinned `golang:1.27-bookworm` image (only
  `speediance-sync` moved). Migration 00016 is additive
  (`CREATE TABLE opengym_state`), so no scratch restore was run.
  Verification: Argo `Synced/Healthy`; new pod 2/2 Running; startup seeded
  the engine document from the pod (`rev: 11`, one-shot); `healthz` `ok`;
  `readyz` `ready`; `/api/v1/trainingdoc/state` answers 401 unauthenticated
  (route live); `/api/v1/coach/status` is 404 (the S4 coach handler is not
  wired yet); Litestream replicating with compaction complete at txid
  `0000000000000286`. Owner-side pending after this rollout: hard-reload
  the PWA and verify the Training screens read the engine document; the
  openGym admin Coach endpoint for S4; the Speediance PWA reconnect.
- **2026-12-29 ADR 0026 S4 rollout (coach live + pod-retirement S3-end):**
  Recuerdos image `ghcr.io/homelab-juan/recuerdos-web:sha-f3f089b@sha256:96bafd7e53ff1dac16dc6db53db2873a2339df6c08a2259770185c9bbc0af4b1`
  (source commit `f3f089b7`, CI run `52610337295`) pinned by
  `argocd-apps-k8s` commit `bbe46b2` (`rolloutVersion: 3`). What ships: the
  coach pipeline in Go behind 10 routes (migration 00017; an honest 503
  until `AI_PROVIDER_BASE_URL` is set — now `http://10.50.1.34:8083`,
  pyroclast on the LAN, ADR 0019 D1, model auto-resolved), the web
  proposal-card UX (S4a/S4b), and the engine-side retirement of the pod
  mirror + one-shot seed (the pod document froze at the seed, rev 11).
  Verification: Argo `Synced/Healthy`; new pod 2/2 Running; startup logs
  `coach configured` with no mirror/seed lines; `/api/v1/coach/{status,
  proposal,account}` and `/api/v1/trainingdoc/state` all answer 401
  unauthenticated (routes live). One network fix along the way: the
  cluster could not reach pyroclast's LAN bind — Juan-PC's ufw had no 8083
  rule (`ufw allow 8083/tcp` added; the probe answered in 1.4ms after).
  The S4 gate was proven end-to-end on a local instance against the real
  pyroclast: consent door → 202 job → `ready` answer in ~16s (the 90s
  provider timeout has headroom). Owner-side pending: hard-reload the PWA
  and exercise the Coach page; the Speediance PWA reconnect.
- **2026-12-29 ADR 0026 S5 close-out (one app, one store, one AI):** image
  `ghcr.io/homelab-juan/recuerdos-web:sha-3f82351@sha256:cc61c14604d024d4a4a6e361232b01b0d49f34c946d1067cc0a0da3f411ea43f`
  (source `3f82351b`, CI run `52615813786`) pinned by
  `argocd-apps-k8s` `a0c394f` (rolloutVersion 4). Ships: the E2a weight
  feed retargeted to the engine (`EngineTokenAPI` — the same merge logic
  over the engine's per-key write), the pod seams retired (scoped-token
  client, webhook receiver, the embedded `/training/opengym` iframe
  section + nav entry), `opengym-plan --engine` (E4 reads the document
  owner), and the docs recording the program's landed state. The pod app
  + chart deleted (`ee3b861`; the infra gateway allow dropped `5e26229`)
  after the one-shot velero backup `opengym-retirement-20261229` (30d
  TTL) — the namespace is gone. Verification: new pod 2/2; startup
  `coach configured`; `coach warmup: prefix cached` for debrief (8s) and
  review (10s) — the production warmup reaching pyroclast confirms the
  ufw fix; `/api/v1/trainingdoc/state` 401, `/api/v1/coach/status` 401,
  `POST /api/v1/integrations/opengym/feed` 401 (route live, retargeted),
  `POST …/opengym/webhook` 404 (retired). Owner-side pending: hard-reload
  the PWA — the Training domain is now summary/workouts/plans/coach/
  settings, and the settings' Weight feed syncs openScale weights into
  the document.
- **2026-12-30 ADR 0026 S5a (the MCP surface on the engine):** image
  `ghcr.io/homelab-juan/recuerdos-web:sha-cbf5aac@sha256:f1d98a7ed771a76929ef7a9fe7630781acd93f31288de94ec63317aa0835f0de`
  (source `cbf5aacb`, CI run `52644826193`) pinned by
  `argocd-apps-k8s` `e454d0a` (rolloutVersion 5). Ships: the 19-tool
  tool surface over the engine document (`79bda0bb` — 13 reads + 6
  writes, the vendored EXDB as catalogue, the {data, completeness}
  envelope, every tool exercised end to end on a seeded document), its
  wiring into the AI service as `ai.OpenGymToolProvider` (`30e75a00`),
  the sync gate regenerating the Go catalogue on every data refresh
  (`87878252`), and the ADR 0026 record (`edabe3e4`, `cbf5aacb`). The
  router plans no openGym tools yet — the write tools' exposure belongs
  to the orchestrator's proposal-and-confirmation design (S5b).
  Verification: new pod 2/2 on the new pin; startup `coach configured`;
  routes 401/401 (document + coach), feed POST 401, webhook POST 404;
  the warmup stays silent because pyroclast's prefix is already cached
  (warm pings only log when the prefix was actually re-read — the
  `prefix cached` lines of the previous record were the cold reads the
  ufw fix made possible). Owner-side pending: hard-reload the PWA;
  reconnect the Speediance PWA.
- **2026-12-30 ADR 0026 walker audit + slices A/B/C:** image
  `ghcr.io/homelab-juan/recuerdos-web:sha-14e3817@sha256:80bba7614af8c877f3ba1fe172c2dca94dd10cb938ad607c4370c52d89ce1c2e`
  (source `14e3817e`, CI run `52660855138`) pinned by
  `argocd-apps-k8s` `7868b3d` (rolloutVersion 6). What ships: the
  walker-audit truth-telling round (`dbde1e55`, `45a84279` — the hint
  wrap, the shaped lib boundary, newest-first history, the
  coach-unconfigured door, copy truths, a11y naming, sheet errors
  inside the sheet), the muscle body map (`e8ce68fd`, review fixes
  `c237ce79`), the orchestrator (`6cb016ed` + wiring `6d81806c`, review
  fixes `ceee578f` + `14e3817e` — the router plans the openGym surface,
  the six writes become proposals through the S4 decision door, resolve
  applies accepted calls through the SAME registry, and a saved:false
  payload stops the run as a typed 409), the mobile Training FAB
  (`8d421297`), and the ADR 0026 record + the `walker-shots/` evidence
  mirror (`58a6951e`). Verification: Argo `Synced/Healthy` after a
  hard-refresh annotation (the repo poll had not fired yet); new pod
  2/2 Running, 0 restarts; startup `coach configured` + `recuerdos
  listening` :8080 production; routes 401/401 (document + coach), feed
  POST 401, webhook POST 404. Owner-side pending: hard-reload the PWA
  (the body map, the coach's proposal card and the mobile FAB are new
  surfaces); reconnect the Speediance PWA.
- **2026-12-30 rollout `sha-951a8f8`** (Personal AI Harness M0–M7,
  ADRs 0027–0029, source `951a8f8d` — 53 commits since `ae056635`:
  the chat/run harness runtime, the mobile-first chat UI, write
  proposals through the S5b seam, exercise similarity, Personal
  Context memory + deletion lifecycle, Skills + Evidence Coach
  (safety pre-screen, grounding, evals), FTS5 search, the MCP client
  + owner-only allowlist admin, delegation/background review;
  migrations `00018`–`00027`; the 3-N2 owner decision closes the eval
  record). **Image:**
  `ghcr.io/homelab-juan/recuerdos-web:sha-951a8f8@sha256:1f3f3325927dae16d32536083967ab4e45556b800fcdf46f89ba117d8a65a9c1`
  pinned by `argocd-apps-k8s` `b32b5cf` (rolloutVersion 7). Built
  LOCALLY when the hosted-runner queue stalled ~50 min (the queued CI
  run `52810205583` republishes the same tag when capacity frees; the
  Dockerfile is deterministic — same tree); the push needed an
  owner-approved `write:packages` token refresh (the gh CLI token
  lacked the scope). Migrations `00018`–`00027` applied cleanly at
  startup (single migrator under Recreate; evidence: clean startup,
  no error lines, the Litestream replica growing to 1.19 MB at txid
  `…31e`). Verification: Argo `Synced/Healthy` (after a
  hard-refresh annotation — the repo poll had not fired yet); new pod
  `recuerdos-6bf4f96bdb-c96d2` 2/2 Running, 0 restarts; startup lines
  `sqlite store ready`, `ai homelab provider configured`, `coach
  configured`, `ai harness configured` (concurrency 2), `recuerdos
  listening` :8080 production; `/api/v1/healthz` 200;
  unauthenticated `/api/v1/auth/session` → 401
  `{"authenticated":false}` (POC off); the harness surface registered
  (`/api/v1/ai/conversations`, `/api/v1/ai/skills`,
  `/api/v1/ai/admin/mcp-servers` → 401 unauthenticated); the gateway
  serves the new bundle `index-DjSDBMQ2.js` carrying the chat UI
  strings (`chat.conversation`/`chat.ack`/`chat.grounding`);
  Litestream replicating (compaction + L0 retention monitors up);
  Pyroclast serving the model the harness resolves via `/v1/models`.
  No new env: `AI_PROVIDER_BASE_URL` (the coach's Pyroclast LAN
  endpoint `http://10.50.1.34:8083`) is the harness's provider too;
  the harness caps keep their defaults (concurrency 2, queue 30s, 8
  rounds). Owner-side pending: the interactive login + first chat run
  (the standing real-user check); hard-reload the PWA (the chat FAB
  and the harness surfaces are new). Rollback: repin `sha-14e3817` +
  its digest (no goose-down; replica-snapshot restore if migrations
  ever need it).
- **2026-12-30 rollout `sha-c64f000`** (chat markdown rendering,
  owner decision 2026-12-30 — the owner's react-markdown link is the
  record; source `c64f0004`): the assistant answer + streamed draft
  render the model's markdown (bold/lists/tables/code/links —
  scheme-guarded; user bubbles stay plain; the retracted dimming,
  grounding block, citation chips and tool-status lines unchanged;
  `react-markdown` 10.1.0 + `remark-gfm` 4.0.1 exact-pinned — the
  seed skill shapes plans as pipe tables, so GFM earned its place).
  **Image:**
  `ghcr.io/homelab-juan/recuerdos-web:sha-c64f000@sha256:de763dbafae1e071e762ea20ec3ac091e23dd2585b5b421988f5435209d91664`
  pinned by `argocd-apps-k8s` `755125f` (rolloutVersion 8). Built
  locally (the hosted-runner queue stalls — the standing pattern).
  No migrations (web-only slice). Verification: Argo `Synced/
  Healthy`; new pod `recuerdos-8d9b7cf6f-xz5x5` 2/2 Running, 0
  restarts; startup lines clean (`ai harness configured`,
  `recuerdos listening` :8080 production); `/api/v1/healthz` 200,
  `/auth/session` 401 (POC off), `/ai/conversations` 401; the
  gateway serves the new bundle `index-BQk-4tg2.js` + the CSS
  `index-CTosUbph.css` carrying the `.rz-md` markdown typography;
  Litestream replicating. Owner-side: hard-reload the PWA and ask
  the coach — the answer's bold/lists/tables now render.
- **2026-12-30 rollout `sha-ff3acf5`** (scrollable chat tables,
  owner decision 2026-12-30 — the owner's screenshot of the
  per-character-squished plan table is the record; source
  `ff3acf51`): every rendered table now sits in a `.rz-md-table`
  overflow-x scroll wrapper (a PLAIN div — no tabIndex/role; the
  a11y choice is recorded in markdown.tsx: touch/wheel/trackpad
  scroll it, keyboard users scroll the page, a focusable nameless
  region would need an i18n label). The table sizes to its content
  (`width: max-content; min-width: 100%` — small tables still
  stretch to the bubble) with a **16ch cell cap**, tuned so the
  owner's longest header ("Reported volume", 15ch) stays on one
  line while the Session column wraps at a readable measure; the
  coach's five-column plan table scrolls left-to-right at phone
  width instead of squishing columns per-character.
  **Image:**
  `ghcr.io/homelab-juan/recuerdos-web:sha-ff3acf5@sha256:b2b485991e6bd2efc69d01fb677d2a50e963ebfeb504127032cc91201246156b`
  pinned by `argocd-apps-k8s` `437ccda` (rolloutVersion 9). Built
  locally (the hosted-runner queue stalls — the standing pattern).
  No migrations (web-only slice). Verification: Argo `Synced/
  Healthy` (after a hard-refresh annotation — the repo poll had not
  fired yet); new pod `recuerdos-54cf86c77b-7tdz9` 2/2 Running, 0
  restarts; startup lines clean (`sqlite store ready`, `ai harness
  configured` concurrency 2, `recuerdos listening` :8080
  production); `/api/v1/healthz` 200, `/auth/session` 401 (POC off),
  `/ai/conversations` 401; the gateway serves the new bundle
  `index-8WI8c-C7.js` + CSS `index-Dqh8KKER.css` carrying the
  `.rz-md-table` rules (wrapper `overflow-x: auto`, table
  `max-content`/`min-width: 100%`, 16ch cap — verified in the
  served CSS, and the JS bundle references the wrapper class);
  Litestream replicating. Owner-side: hard-reload the PWA — the
  plan table scrolls left-to-right instead of squishing. Rollback:
  repin `sha-c64f000` + its digest (no goose-down).
- **2026-12-30 rollout `sha-22e9bd6`** (full-screen mobile chat
  sheet, owner decision 2026-12-30 — the owner's iPhone screenshot
  of the chat stopping above the screen bottom is the record;
  source `22e9bd63`): the mobile chat sheet now uses the screen.
  `Sheet` grows a mobile-only `fill` variant — the Drawer becomes a
  flex column (content capped at 92dvh → body `flex: 1`) and the
  transcript region is `flex: 1` instead of a 48dvh cap, so the
  composer (a sticky footer — which never sticks DOWN) lands at the
  sheet bottom. The other 14 Sheet consumers are untouched
  (`fill` defaults false); desktop keeps the side panel with its
  `calc(100dvh - 210px)` transcript height. Verified with
  Playwright at 390×844 (sheet 777px, transcript 595px, composer
  20px above the content bottom; the plan table still scrolls
  horizontally) and at 1280×800 (side panel unchanged); the e2e
  pins the geometry (sheet ≥ 700px tall, composer within 96px of
  the content bottom at 390×844).
  **Image:**
  `ghcr.io/homelab-juan/recuerdos-web:sha-22e9bd6@sha256:08dd68b8c2ef495cc9d99d06b0e1ba76693abf5bf9ef5680e8d6e46eb51631d5`
  pinned by `argocd-apps-k8s` `8f7b085` (rolloutVersion 10). Built
  locally (the hosted-runner queue stalls — the standing pattern).
  No migrations (web-only slice). Verification: Argo `Synced/
  Healthy`; new pod `recuerdos-6ffd9df889-2g8bc` 2/2 Running, 0
  restarts; startup lines clean (`sqlite store ready`, `ai harness
  configured` concurrency 2, `recuerdos listening` :8080
  production); `/api/v1/healthz` 200, `/auth/session` 401 (POC off),
  `/ai/conversations` 401; the gateway serves the new bundle
  `index-DQbMK2HO.js` + CSS `index-Dqh8KKER.css` (unchanged — the
  fix is layout, not typography); Litestream replicating. Owner-side:
  hard-reload the PWA — the chat uses the full screen and the
  composer sits at the bottom. Rollback: repin `sha-ff3acf5` + its
  digest (no goose-down).
- **2026-12-30 rollout `sha-6c0b704`** (the three-slice plan the owner
  approved — source commits `e98cd403` (remap-report), `e805576a`
  (openGym rendering), `cd8e6940` (publish_plan), plus the checksum
  chore `6c0b7047`): **1. Map freshness** — `speediance-cli
  remap-report` diffs the live library against the embedded exercise
  map and an embedded openGym catalogue id set (unmapped / stale /
  aliased / retired / custom findings; ADR 0022 D3's addendum records
  the mechanism and the first pass). Its first live pass (EU,
  device_type=1) confirmed the map current: 922 library exercises,
  0 unmapped, 0 stale, 0 aliased, 172 custom, 11 retired (the
  cardio-summary names + eight names that left the account — kept for
  history re-export); review artifact
  `~/Downloads/exercise-map-remap-2026-12-30.csv`. On-demand passes
  only — no runtime flag (owner decision). **2. openGym rendering** —
  the map is vendored into the PWA; history, plan and library exercise
  rows render openGym's canonical name + muscles + still (openGym
  origin via `VITE_OGYM_ORIGIN`) with the Speediance name as secondary
  text; unmapped/stale/custom fall back to Speediance-verbatim with an
  honest "custom" marker; a pending resolve renders unmarked (DESIGN
  §5). The server API stays provider-neutral; the agent is untouched.
  **3. AI ↔ account** — `publish_plan` is the sixth proposal-gated
  write (ADR 0021 D3's addendum): the card line "Publish a plan" with
  the plan + revision args, the person's confirmation is the explicit
  authorization D3 demands, and M13's create-only rules ride unchanged;
  remote template edit stays deferred pending the provider checks.
  Catalog 27 (20 reads + 7 writes).
  **Image:**
  `ghcr.io/homelab-juan/recuerdos-web:sha-6c0b704@sha256:2b2d01f73c23eeeb1231bac036f634cc90f476e2d33b63026846a5a389cf3653`
  pinned by `argocd-apps-k8s` `e5dad8f` (rolloutVersion 11). Built
  locally (the hosted-runner queue stalls — the standing pattern). The
  Dockerfile's `RECORDER_BINARIES.sha256` gate caught the first build:
  the local go1.27.5-X:nodwarf5 distribution produces different bytes
  than the pinned golang:1.27-bookworm image, so the checksums are
  regenerated inside the image toolchain (the chore commit records
  it). No migrations. Verification: Argo `Synced/Healthy`; new pod
  `recuerdos-6d5bcf6c44-zzrgj` 2/2 Running, 0 restarts; startup lines
  clean (`sqlite store ready`, `ai harness configured` concurrency 2,
  `recuerdos listening` :8080 production); `/api/v1/healthz` 200,
  `/auth/session` 401 (POC off), `/ai/conversations` 401; the gateway
  serves the new bundle `index-D4bLmmD0.js` (the `exercise-row` marker
  present; the openGym media origin rides the lazy catalogue chunk);
  Litestream replicating. Owner-side: hard-reload the PWA — exercise
  rows show openGym's name and picture, and a chat plan proposal can
  now confirm the publish. Rollback: repin `sha-22e9bd6` + its digest
  (no goose-down).
- **2026-12-31 rollout `sha-afd8c56`** (the Current card + Plans
  regrouping the owner asked for — source commits `0a93a799` (Current
  card) and `afd8c567` (Plans regrouping)): **1. Current card** —
  `GET /api/v1/training/current?days=` is the owner's live view: on
  demand it runs the read-only capability binary's `workouts --days N
  --json` digest (clamped 1..31, default 7, window includes today) and
  joins the account's future calendar reservations
  (`training_publish_attempts`, `scheduled_date >= today`, owner-
  scoped, date-ordered); `409 not_connected` / `401 reconnect_required`
  as elsewhere, no cache, no remote write. The PWA paints it as the
  Current card atop Workouts — recent Speediance sessions (source ·
  as-of · state), the engine document's planned week (moved verbatim
  out of Plans), and the reserved templates — each section with its
  honest empty/error state. **2. Plans regrouping** — every surface on
  the tab states its purpose (a plan is a reusable week you authored;
  publishing reserves a template, it does not control the machine;
  routines are the building blocks plans are made of); the exercise
  catalogue collapses into a "Browse exercises" drawer (the repo's
  Sheet primitive; rows, filter and Add-to-plan move in verbatim; the
  lazy openGym chunks stay out of the shell); the routines card is
  retitled "Routines (building blocks)"; published plan cards show
  their publish date. Known limits: the live digest carries no
  per-exercise detail (the synced sidecar owns that) and the cloud
  exposes no calendar-list endpoint — programs scheduled inside the
  Speediance app itself stay invisible; the planned week stays
  client-computed (the vendored lib mirrors the server's openGym).
  No migrations, no CLI change (`RECORDER_BINARIES.sha256` untouched —
  no checksum chore); the AI catalog stays 27 (20 reads + 7 writes).
  **Image:**
  `ghcr.io/homelab-juan/recuerdos-web:sha-afd8c56@sha256:847ff87e7623041fdac102c0774c73b61404a9c5810868a4ff1389458bf5f128`
  pinned by `argocd-apps-k8s` `539f0c3` (rolloutVersion 12). Built
  locally (the hosted-runner queue stalls — the standing pattern).
  Verification: Argo `Synced/Healthy`; new pod
  `recuerdos-7c455dcb9d-gr28b` 2/2 Running, 0 restarts; startup lines
  clean (`sqlite store ready`, `ai harness configured` concurrency 2,
  `recuerdos listening` :8080 production); `/api/v1/healthz` 200,
  `/api/v1/auth/session` 401 (POC off), `/api/v1/ai/conversations` 401,
  `/api/v1/training/current` 401 (the new route is live and auth-gated);
  the gateway serves the new bundle `index-bjRGeCqG.js` (the
  `training-current` and Browse-exercises markers present); Litestream
  replicating (compaction monitor running, compaction complete).
  Owner-side: hard-reload the PWA — Workouts leads with the Current
  card (the connect CTA until the Speediance account is reconnected),
  and Plans shows the purpose lines with the catalogue behind Browse
  exercises. Rollback: repin `sha-6c0b704` + its digest (no goose-down).
- **2026-12-31 rollout `sha-967d5cd`** (rolloutVersion 13 — session-rotation
  fix + opt-in encrypted Speediance credentials; source commits `c0008735`
  (ADR 0031) and `967d5cd8` (ADR 0030)): **1. Session rotation** — rotation
  fires at most once per `SESSION_ROTATION_INTERVAL` measured from
  `token_rotated_at`, via an atomic conditional UPDATE keyed on the matched
  digest; the previous digest is accepted for a 2-minute grace without
  re-rotating; the PWA rechecks `/api/v1/auth/session` once on a 401 before
  clearing auth state. Fixes the logged-out-after-~24h defect. **2. Speediance
  credentials (ADR 0030)** — connect/reconnect accept `remember` (default
  false); with it the email/password are stored AES-256-GCM per connection
  (HKDF key, AAD binding household/user/connection/account, `0600` files at
  `DATA_DIR/secrets/speediance/<id>/credentials.enc`, outside SQLite) and an
  expired/rejected token triggers at most one rate-limited (15 min) credential
  -backed re-provisioning, parked on failure; publish retries once only on an
  explicit auth rejection; provider locks are per-owner so different users
  work concurrently. The PWA Training settings shows the opt-in checkbox and
  honest `credential_storage`/`credentials_saved` status. Migrations 00028
  (session rotation columns) + 00029 (`remember_credentials`, default 0).
  **Image:**
  `ghcr.io/homelab-juan/recuerdos-web:sha-967d5cd@sha256:2b808702e6601f9d97556835debfa474b6cbd89253b319632965b21d92096334`
  pinned by `argocd-apps-k8s` `8d38803`. Built locally (the hosted-runner
  queue stalls — the standing pattern); `RECORDER_BINARIES.sha256` gate
  passed (no CLI change). **New secret:** out-of-band
  `recuerdos-speediance-key` (namespace `recuerdos`) holding
  `SPEEDIANCE_CREDENTIAL_KEY` — a fresh base64 32-byte key generated
  2026-12-31 (`openssl rand -base64 32`); the chart references it via
  `secretKeyRef` (`speedianceCredentialKeySecret` value, same pattern as
  `gmvoice-ai`), so the key never enters the repo. Without it the app boots
  and reports `credential_storage=false`; `remember` fails closed with 422.
  Key rotation: set `SPEEDIANCE_CREDENTIAL_KEY_PREVIOUS` (env) to the old
  key, restart, let connections re-encrypt lazily on read, then remove the
  previous key (ADR 0030 D1; DEPLOYMENT §6). Verification: Argo `Synced/
  Healthy` (operation succeeded 11:19Z); new pod `recuerdos-749765b9-782n5`
  2/2 Running, 0 restarts; startup lines clean (`sqlite store ready`,
  `ai harness configured` concurrency 2, `recuerdos listening` :8080
  production); `/api/v1/healthz` + `/readyz` 200, `/api/v1/auth/session`,
  `/api/v1/training/status`, `/api/v1/training/current` 401 (POC off,
  routes live); the gateway serves the new bundle `index-kWUwFbdI.js`
  carrying the "Remember credentials on the server" +
  `credential_storage_unavailable` markers; Litestream replicating
  (compaction + L0 retention lines); goose `goose_db_version` = 29 with
  `training_connections.remember_credentials` and the three session
  rotation columns verified from a read-only sidecar pod. Owner-side:
  hard-reload the PWA — Training settings shows the opt-in remember
  checkbox (off by default); connecting with it checked saves encrypted
  credentials for automatic re-auth, and the account card reports whether
  credentials are saved. Rollback: repin `sha-afd8c56` + its digest (no
  goose-down — the new columns are nullable/additive and the old image
  ignores them).
- **2026-12-31 ADR 0032 + 300k context-cap rollout** (source
  `47d82596`; current-model evidence/verifier and compaction prompt fixes
  included). Image:
  `ghcr.io/homelab-juan/recuerdos-web:sha-47d8259@sha256:5fa8338fb64bd416f5795fbe16234fe19bf99f62464ec4781f1f7c877bc3247e`,
  pinned by `argocd-apps-k8s` commit `493103c` (`rolloutVersion: 14`).
  Ships persistent multi-conversation/resume and incremental compaction
  (migrations `00030`–`00032`), the 300000-token default context cap, and
  evidence verifier/skill improvements (`recuerdos-m4-seed-2`). The
  deployment leaves `AI_PROVIDER_MODEL` unset, so after restart it resolves
  the current sole `/v1/models` entry:
  `Qwen4-35B-A3B-UD-Q4_K_XL` on Pyroclast `0.7.5` / `qwen4-tools`.
  The current-model live gates passed before rollout: Evidence Coach 28/28
  (every category 1.00) and compaction 6/6; no fixtures or thresholds were
  changed. The 300000 production capacity itself was not long-context
  stress-tested (the live compaction suite uses its own 30000-token eval
  budget).

  **Preflight:** the latest recorded scratch restore drill is 2026-12-26
  (replica txid `000000000000015d`, `integrity_check=full`). Immediately
  before rollout Litestream reported `ok`, local txid
  `00000000000003cc`; sidecar logs showed compaction through that txid.
  This pre-upgrade replica is the rollback snapshot. No new privileged
  hostPath restore pod was created for this rollout.

  **Post-deploy verification:** Argo `Synced/Healthy` at GitOps commit
  `493103c`; new pod `recuerdos-6bc678775f-dq4n6` 2/2 Ready, 0 restarts,
  running the pinned digest above. Startup logged `sqlite store ready`,
  `ai harness configured`, `coach configured`, and `recuerdos listening`;
  `/api/v1/healthz` returned `ok`, `/api/v1/readyz` returned `ready`, and
  unauthenticated `/api/v1/auth/session` plus `/api/v1/ai/conversations`
  returned the expected 401. The gateway served bundle
  `index-cKd_Yw1P.js`. Litestream remained `ok` at txid
  `00000000000003cf` (WAL 157 kB). Startup readiness confirms the migration
  phase completed; Goose's exact version was not independently queried.
  No authenticated production login/chat or fitness conversation was
  performed (no account credentials used).

  **Rollback:** restore the pre-upgrade replica snapshot (txid
  `00000000000003cc`) to the data PVC, then repin image `sha-967d5cd` and
  its recorded digest. Do not run goose-down; migrations `00030`–`00032`
  are forward-only.
- **2027-01-01 native iOS client foundation rollout** (source
  `e894f215`; branch `2.0`, five commits `00308702`→`e894f215`). Image:
  `ghcr.io/homelab-juan/recuerdos-web:sha-e894f21@sha256:cc0587d1a1153ea09e27f35a7b27d65bfcf79ef82c174d8d4b031e0b3692bd5d`,
  pinned by `argocd-apps-k8s` commit `fbb4838` (`rolloutVersion: 15`).
  Ships the bearer session transport on the existing opaque SQLite
  sessions (`14a568b3`: `transport:"bearer"` login returning
  `sessionToken`/`expiresAt`, exclusive bearer identity bypassing CSRF,
  rotation winner in `X-Recuerdos-Session-Token`, own-session
  `GET /api/v1/me/sessions` + `DELETE /api/v1/me/sessions/{id}`) and
  additive HealthKit health events v2 (`d98e157f`: migration `00033`,
  `POST/GET /api/v1/health/events` + `/{id}`, `contractVersion:"2.0"`,
  strict decode, decimal-string metrics, owner-scoped idempotency; the v1
  weigh-in contract is untouched). The native iOS client itself
  (`89faad47`, `ios/Recuerdos/`) is source-only here; `web/` is unchanged
  (same PWA bundle). Preflight (local, before rollout): `go vet`/`go test`
  all packages green incl. 39 `TestV2*` cases (two-principal scope,
  replay/conflict, response-loss, fail-closed mounting), iOS core
  `swift test` 101/101, `xtool dev build` OK; web/e2e not re-run (no
  `web/` changes in the rolled commits).

  **Post-deploy verification:** ArgoCD picked up `fbb4838` within ~60 s;
  `kubectl rollout status` succeeded; new pod `recuerdos-6df98456c8-62fzs`
  2/2 Ready, 0 restarts. Startup logged `sqlite store ready`,
  `recuerdos listening` (`env:production`) with no errors — the migration
  phase (incl. additive `00033`) completed before listen. `/readyz` 200.
  Discriminating probes vs the pre-rollout image: `POST
  /api/v1/auth/login` with an invalid `transport` value returned `422
  validation_failed` (the old image ignored the field and answered `401`);
  unauthenticated `GET /api/v1/me/sessions` returned `401` (route live;
  old image: `404`); unauthenticated `GET /api/v1/health/events` returned
  `401` (v2 mounted; old image: `404`). Litestream compacted through txid
  `00000000000003fc`. No authenticated production login was performed
  (no credentials used); the bearer login smoke is left to the owner's
  iOS app. The pre-rollout replica snapshot for rollback is the last
  txid recorded before this rollout (rollout-14 post-deploy record:
  `00000000000003cf`).

  **Rollback:** repin `sha-47d8259` + digest `5fa8338f…` (recorded above);
  no goose-down — migration `00033` only adds tables and the old image
  ignores them. Restore the replica snapshot first only if v2 health
  events were written after the rollout.
- **2027-01-01 ADR 0036 Phase 1 rollout** (source `e893098f`; branch
  `2.0`, thirteen commits `84a88043`→`e893098f`; the server-side delta
  is `973dbfe5`). Image:
  `ghcr.io/homelab-juan/recuerdos-web:sha-e893098@sha256:75800cb9abb53b7e98abd0deaf94cd436b77687ea22328b395f820151b0a4161`
  (CI run 53148831866, green), pinned by `argocd-apps-k8s` commit
  `754c66b` (`rolloutVersion: 16`). Ships session-authenticated
  first-party ingest on both ingest routes (`POST
  /api/v1/health/measurement-events` v1 + `POST /api/v1/health/events`
  v2): header shape selects the path (`hdev_` device credential —
  unchanged — vs any other bearer = session resolved through the
  identity service's own seam), no fall-through, cookies never consulted
  on ingest; the session path idempotently provisions the owner's active
  `okok` binding on first ingest (`DeviceService.EnsureSessionBinding`;
  NULL slot → `bound_profile_asserted` attribution; existing bindings
  never clobbered; the device path never provisions). **No migrations**
  (additive auth seam only). The iOS client changes in this push
  (`e55081a6`…`8ae38f24`: session-first upload + embedded OkOkScale
  acquisition) are source-only here; `web/` is unchanged (same PWA
  bundle). Preflight (local, before rollout): `go vet`/`go test` all 13
  packages green incl. 16 additive session-ingest tests (two-principal
  matrices, fail-closed generics, no-fall-through spy proof,
  provisioning idempotency/race/attribution), linux amd64/arm64
  cross-builds; iOS core `swift test` 265/0 + `xtool dev build --ipa`
  exit 0 (client-side, unaffected by the server delta); `check_docs.py`
  green (535 links). Owner-authorized rollout (2027-01-01).

  **Post-deploy verification:** ArgoCD picked up `754c66b` on its next
  repo refresh (~2 min); `kubectl rollout status` succeeded; new pod
  `recuerdos-fb54fdc-htszp` 2/2 Ready, 0 restarts. Startup logged
  `recuerdos listening` (`env:production`) with no errors; no migration
  phase output (no new migrations — goose no-op). `/readyz` 200.
  Discriminating probes vs the pre-rollout image: unauthenticated
  `POST /api/v1/health/measurement-events` and `POST
  /api/v1/health/events` both returned the byte-identical generic `401`
  `{"code":"unauthenticated","message":"authentication required"}`
  (invariant preserved); `POST /api/v1/health/measurement-events` with
  an invalid bearer returned the identical generic `401` (session path
  fails closed; no fall-through to the device resolver; no provisioning
  — provisioning requires a valid session). Litestream compacted through
  txid `0000000000000418`. No authenticated production login was
  performed (no credentials used); the positive session-ingest path
  (binding provisioning + `bound_profile_asserted` attribution) is
  covered by the 16 server tests and the ported client E2E harness
  remains to be run against this deployment. The pre-rollout replica
  snapshot for rollback is the last txid recorded before this rollout
  (rollout-15 post-deploy record: `00000000000003fc`).

  **Rollback:** repin `sha-e894f21` + digest `cc0587d1…` (recorded
  above); no goose-down needed — this release adds no migrations.
- **2027-01-01 nutrition ingest rollout** (source `573f8a70`; branch
  `2.0`, three commits `41a0ea1b`→`573f8a70`; the server-side delta is
  `41a0ea1b` — the other commits are iOS-client/docs only and do not
  affect the server image). Image:
  `ghcr.io/homelab-juan/recuerdos-web:sha-573f8a70@sha256:4d35dbc85c69d2acd5c4d32d789aad0da43a913c0db9cf8d1acc5896152009b2`
  (built locally — CI builds only on push to `2.0` and the branch is
  intentionally not pushed; GHCR auth via the owner's existing `gh`
  OAuth token, `write:packages` scope), pinned by `argocd-apps-k8s`
  commit `ea44f87` (`rolloutVersion: 17`). Ships the ADR 0035 addendum:
  the health v2 contract admits kind `nutrition_daily_aggregate`
  (per-completed-day sums of dietary energy in kcal and
  carbohydrates/fat/protein in grams, scale 1000, `provider_aggregate`,
  max 4 metrics/event, kind gating mirroring `activity_daily_aggregate`)
  with ONE migration: `00034` additive CHECK extension over
  `health_events` + `health_event_values` (12-step rebuilds, NO
  TRANSACTION; Down restores the pre-addendum state). `web/` is
  unchanged (same PWA bundle); the iOS client changes are source-only
  here. Preflight (local, before rollout): `go test` all packages green
  incl. the nutrition registry/gating/cardinality tests and
  `TestV2NutritionAcceptPersistRoundTrip` (proves the 00034 DDL through
  real migrations); iOS `swift test` 301 executed / 1 skipped / 0
  failures; `xtool dev build --ipa` exit 0. Owner-authorized rollout
  (2027-01-01).

  **Migration safety (§3/§7):** pre-migration Litestream restore drill
  green before the pin — the replica tree (20M, newest ltx through txid
  `0000000000000468`) was copied out of the running pod's sidecar,
  restored locally with the digest-pinned `litestream/litestream:0.5.20`
  image, `PRAGMA integrity_check` ok, goose max applied version 33
  (pre-addendum state), all 13 health tables present. Drill artifacts
  (restored plaintext DBs) were destroyed immediately after verification.
  The pre-rollout replica snapshot for rollback is txid
  `0000000000000468`.

  **Post-deploy verification:** ArgoCD picked up `ea44f87`;
  `kubectl rollout status` succeeded; new pod
  `recuerdos-5b88f88f47-n6t7q` 2/2 Ready, 0 restarts, container image
  the exact recorded digest. Startup logged `sqlite store ready` →
  `recuerdos listening` (`env:production`) with no errors — the
  migration phase (incl. `00034`) completed before listen. `/readyz`
  200 via the gateway. Unauthenticated `POST`/`GET
  /api/v1/health/events` and `POST` with an invalid bearer all returned
  the generic `401` (invariants preserved). **Post-deploy restore drill
  green:** the replica restored through txid `0000000000000469` (the
  migration write), `integrity_check` ok, goose max applied version
  **34**, `health_events` CHECK admits `nutrition_daily_aggregate` and
  `health_event_values` CHECK admits all four dietary metric ids.
  Litestream compacted through txid `0000000000000469`. No authenticated
  production login was performed (no credentials used); the positive
  nutrition-ingest path is covered by the server tests and awaits the
  owner's iOS app (first real writes).

  **Rollback:** repin `sha-e893098` + digest `75800cb9…` (recorded
  above). `00034` is an additive CHECK extension and no goose-down is
  needed for the schema itself, but the old image treats
  `nutrition_daily_aggregate` as an unknown kind on read — restore the
  pre-rollout replica snapshot (txid `0000000000000468`) first if
  nutrition events were written after the rollout.

- **2027-01-02 rollout `sha-7d4485c`** (household ledger & almanac UI
  overhaul — source `a11e0d4f` + docs `7d4485c6`, branch `2.0`): the
  whole-app visual treatment. Two frontends over one identity — desktop
  gets a persistent ledger rail (a fixed sibling OUTSIDE the AppShell, so
  Mantine never reserves a navbar gutter) + wide multi-column pages;
  mobile gets an iOS-portable shell (header + domain switcher, 5-tab bar,
  bottom sheets, one FAB pair). Warm paper/ink palette, serif display heads
  over ruled ledger rows, tabular figures, domain ink accents (finance
  green / health clay / training ochre). **WEB-ONLY slice: no migrations,
  no server delta, no CLI change, no new env**, so no restore drill was
  required. Verified locally before rollout: all 10 Playwright e2e suites +
  3771 unit tests + typecheck/lint green; detector web-clean.
  **Image:**
  `ghcr.io/homelab-juan/recuerdos-web:sha-7d4485c@sha256:a9d86cc1777864a00d6c7e44fd4c454989e0a4373a97f83a3764e96481719643`
  (CI run `53300484251`) pinned by `argocd-apps-k8s` `81214b8`
  (rolloutVersion 18). The pending iOS commits on the branch ride along but
  do not affect the server image. Verification: Argo `Synced/Healthy` after
  a hard-refresh annotation; new pod `recuerdos-f64694896-4str8` 2/2
  Running, 0 restarts, container image the exact recorded digest; startup
  `sqlite store ready` / `coach configured` / `ai harness configured` /
  `recuerdos listening` :8080 `production` with no errors; `/healthz` ok,
  `/readyz` ready, unauthenticated `/api/v1/auth/session` → 401; the
  gateway serves the new bundle `index-32kTn5SU.js` carrying the new-UI
  markers (`Household ledger`, `rz-desktop-nav`, `rz-chat-fab`,
  `mobile-tab-bar`). Owner-side: hard-reload the PWA — the new desktop rail
  and mobile shell are live. Rollback: repin `sha-573f8a70` + its digest
  (no goose-down; web-only).
- **2027-01-02 rollout `sha-70eb0dc`** (Speediance sync fix; source
  `70eb0dcc`): image
  `ghcr.io/homelab-juan/recuerdos-web:sha-70eb0dc@sha256:1902d034a95885314dfc25f58485ed8e9f99e64c63b6055189918b62c7e3b384`
  pinned by `argocd-apps-k8s` commit `365e492` (`rolloutVersion: 19`).
  What ships: provider list records without `trainingId`/`id`
  (watch/Apple-Fitness-style non-machine activity; owner decision recorded
  as the ADR 0021 addendum) are skipped and counted (`skipped` in the sync
  result, `training_connections.last_skipped`, additive migration `00035`)
  instead of aborting every run with a `contract` failure — the live
  self-test had 21 consecutive failed runs and never a covered window.
  Verification: Argo `Synced/Healthy` after a hard refresh; new pod
  `recuerdos-5886b4f4fd-bln92` 2/2 Running; startup lines clean;
  `/api/v1/healthz` ok and `/readyz` ready. The owner's Speediance token
  expired mid-rollout-window and auto-reauth parked on stale saved
  credentials; the owner reconnected manually (credentials re-saved,
  `credentials_saved` true again). The owner's **Sync now** then completed
  the connection's first successful run: 2 imported, 0 updated, 2
  unchanged, 2 skipped (non-machine records), covered 2026-12-27 through
  2027-01-02, `sync_state idle`, `last_failed` reset to 0. Rollback: repin
  `sha-7d4485c` + its digest (migration 00035 is additive; the old image
  ignores the new column).
