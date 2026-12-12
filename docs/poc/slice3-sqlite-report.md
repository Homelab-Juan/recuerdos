# Slice 3 report — SQLite portability, migrations, backup/restore

Date: 2026-12-12 · Host: linux/amd64 (CachyOS), Go 1.27.5

## Selected versions (pinned in `server/go.mod`/`go.sum`)

| Module | Version | Source / note |
|---|---|---|
| `modernc.org/sqlite` | v1.64.0 | Pure-Go driver (SQLite 3.54.1); pkg.go.dev + upstream builder results confirm linux/amd64 and linux/arm64 support |
| `modernc.org/libc` | v1.80.2 | See pin note below |
| `github.com/pressly/goose/v3` | v3.30.2 | SQL migrations via embedded FS + Provider API |
| Litestream (external binary) | v0.5.20 | Official GitHub release `litestream-0.5.20-linux-x86_64.tar.gz`; used as a sidecar-style binary, not a Go dependency |

**Libc pin note (verified, not assumed):** `modernc.org/sqlite` v1.64.0's
`go.mod` directs libc `v1.80.1`, and upstream warns the libc version pairing
is fragile. Pinning `v1.80.1` exactly was tried first: the module graph then
downgrades goose to v3.29.0, which **fails to build** under Go 1.27
(`interpolate.Env` interface mismatch in goose's sqlparser). The compatible
pinned set that builds and passes all tests is sqlite v1.64.0 + libc v1.80.2
+ goose v3.30.2 (libc v1.80.2 is the MVS selection above sqlite's `v1.80.1`
floor). All three are exact in `go.mod`; upgrades move together.

## What was built

- `server/internal/platform/database.go` — `OpenSQLite`: DSN
  `file:<path>?_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=synchronous(NORMAL)`,
  `SetMaxOpenConns(1)` (deliberate single-writer policy for this
  single-instance monolith), readiness ping, `PRAGMA integrity_check` helper.
- Goose SQL migration `00001_poc_notes.sql` (embedded): `poc_notes`
  (PK `(principal, id)`) and `poc_idempotency`
  (PK `(principal, operation, idem_key)`, FK to `poc_notes`). Applied at
  startup when `DATA_DIR` is set (single-instance/single-migrator).
- `SQLiteStore` implements the same `pocnotes.Store` interface as the
  in-memory store: note + idempotency result commit in ONE transaction;
  replay returns the original row; key-reuse-with-different-payload →
  `ErrKeyReuse` (HTTP 409); note-id conflict → `ErrIDConflict` (409).
- `main`: `DATA_DIR` set → SQLite store + DB-backed `/readyz`; unset →
  in-memory store (used by the slice-2 browser suite).

## Test evidence

- `go test ./...` (CGO_ENABLED=0, `-count=1`): **pass**, including new
  SQLite contract tests: create/replay-once, key-reuse rejection, id
  conflict, principal scoping — the same semantics as the memory store.
- PRAGMA tests: `journal_mode=wal`, `foreign_keys=1` **and enforced**
  (inserting an idempotency row for a missing note fails), `busy_timeout=5000`,
  `integrity_check = ok`. Migration re-run at version is a safe no-op.
- Live amd64 binary smoke: create → `201 {replayed:false}`; same key+payload
  → `200 {replayed:true}` (one record); restart on same `DATA_DIR` → note
  still served; `goose_db_version` shows v1 applied.

## CGO-free cross builds (`make cross`)

| Target | Result |
|---|---|
| `linux/amd64` | **Build pass, run pass** (smoke above) — statically linked ELF |
| `linux/arm64` | **Build pass** (`CGO_ENABLED=0 GOOS=linux GOARCH=arm64`, statically linked ARM aarch64 ELF); **runtime not run** — no qemu-aarch64 on this host. CI builds both arches on every push |

## Litestream backup/restore (`make litestream-poc`)

Local demonstrator with a `file` replica (`scripts/litestream-poc.sh`):

1. Server on a fresh `DATA_DIR`; note1 written before replication starts.
2. `litestream replicate` (v0.5.20, file replica) starts; note2 written
   during the WAL-streaming window; both stop gracefully.
3. Replica holds LTX segments (snapshot + WAL increments).
4. `litestream restore` into an **empty** directory.
5. `PRAGMA integrity_check` → `ok`; both notes present in SQLite.
6. Server rebooted on the restored DB serves both notes over HTTP.

**Result: PASS** (`make litestream-poc` prints `PASS: litestream backup/restore demonstrator`).

## Tested locally vs requires the homelab Kubernetes environment

Tested locally here: driver build/run on amd64, migrations, WAL/FK/timeout
policy, restart durability, Litestream file-replica backup + empty-dir
restore + integrity check, CGO-free arm64 **build**.

Requires the homelab K8s environment (NOT done in this bootstrap, by
instruction): StatefulSet with local block-backed PVC on the app host
(never NFS/SMB for the live WAL), Litestream as sidecar replicating to real
backup storage (S3/object store), restore onto a fresh PVC in-cluster,
pod restart/reschedule behavior, and arm64 **runtime** on the actual node
architecture. No deployment was performed.
