# Deployment and operations

- **Status:** local PoC *Implemented and tested* (slice 3); homelab
  Kubernetes deployment *Proposed/untested*. §2 separates the two
  rigorously — **no production deployment has been performed from this
  repository**, and Kubernetes behaviour must not be described as verified
  until Milestone 11 runs it.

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

## 2. Verified (local PoC) vs untested (Kubernetes) — evidence table

| Capability | Local evidence (2026-12-12) | Kubernetes status |
|---|---|---|
| Pure-Go SQLite (`modernc.org/sqlite` v1.64.0) build/run | amd64 build+runtime pass; arm64 **build** pass | arm64 runtime on the real node: **untested** |
| WAL + FK + busy_timeout policy | PRAGMA tests pass (`journal_mode=wal`, `foreign_keys=1` enforced, `busy_timeout=5000`, `synchronous=NORMAL`, `MaxOpenConns(1)`) | same DSN policy intended; PVC behaviour untested |
| Goose migrations at startup | v1 applied; re-run is a safe no-op; `goose_db_version` verified | single-migrator guarantee under StatefulSet: **untested** |
| Restart durability | Note survives process restart on same `DATA_DIR` | Pod restart/reschedule: **untested** |
| Litestream backup/restore | v0.5.20 file replica: WAL-streamed note captured, restore into empty dir, `integrity_check=ok`, served over HTTP (`make litestream-poc` PASS) | Sidecar + real (S3/object) replica, restore onto fresh PVC in-cluster: **untested** |
| Probes | `/healthz` (process) and `/readyz` (DB ping when `DATA_DIR` set) *Implemented* | Probe wiring in manifests: **untested** (no manifests exist yet) |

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
- **Litestream:** runs as a sidecar (or equivalent) replicating the WAL to
  **separate backup storage** (object/S3 or an off-host file replica —
  backend *Unresolved* U-11; the local PoC used a `file` replica).
  Replication lag is a monitored metric; alert on staleness (proposed
  threshold at implementation).
- **Restore drills (mandatory, scheduled):** restore latest replica to a
  scratch location, run `PRAGMA integrity_check`, boot the previous
  binary against it, smoke `/readyz` + a read. Record drill date/result.
  A backup not drill-restored within the drill cadence (proposed: monthly,
  U-25) is treated as broken.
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

No Kubernetes manifests, Helm charts, StatefulSet/PVC, sidecar wiring,
TLS termination, or in-cluster restore exists in this repository today
(verified: no deploy manifests under version control). Milestone 10/11
in ROADMAP own producing and testing them. Local `make cross` /
`make litestream-poc` success is **not** deployment evidence.
