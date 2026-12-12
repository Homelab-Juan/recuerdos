# ADR 0004 — Pure-Go SQLite driver (`modernc.org/sqlite`), CGO-free

- **Status:** Accepted (evidence: slice 3, 2026-12-12)
- **Evidence:** `docs/poc/slice3-sqlite-report.md`; `server/go.mod`

## Context

The authoritative store is SQLite accessed from Go. The mainstream stable
driver (`github.com/mattn/go-sqlite3`) requires CGO, which complicates
CGO-free static builds and cross-compilation (linux/amd64 + linux/arm64)
and ties the binary to a C toolchain/ABI.

## Decision

Use **`modernc.org/sqlite` v1.64.0** (pure Go, SQLite 3.54.1) behind
`database/sql`, pinned together with `modernc.org/libc` **v1.80.2** and
`github.com/pressly/goose/v3` **v3.30.2` — the tested set. (Libc v1.80.1,
sqlite's own floor, downgrades goose to a version that fails to build
under Go 1.27; verified by attempting it — see slice-3 report.)
Connection policy: WAL, FK on, `busy_timeout=5000`,
`synchronous(NORMAL)`, `MaxOpenConns(1)` (`server/internal/platform/database.go`).

## Alternatives

- *mattn/go-sqlite3 (CGO):* mature and fast, but CGO_ENABLED=0 cross-builds
  for two arches — a hard deployment requirement (DEPLOYMENT §1) — become
  cross-toolchain problems. Rejected while a pure-Go driver proves viable.
- *ncruces/go-sqlite3 (WASM-based):* viable pure-Go alternative; not chosen
  because modernc's `database/sql` shape and slice-3 evidence came first.
  Revisit only on measured defects (performance is not a household-scale concern).

## Trade-offs and consequences

- (+) Single static binary, `CGO_ENABLED=0` builds for amd64/arm64 (`make cross`).
- (−) Transpiled-libc dependency chain (modernc.org/libc/memory/…) is large
  and version-fragile — hence set-pinning and CI build tests for both arches.
- (−) arm64 **runtime** is unproven (build only) until tested on target-class
  hardware (ROADMAP Milestone 11); amd64 runtime is proven.
- Driver stays behind `platform.OpenSQLite`/repository boundaries so a
  future swap touches initialization, not domain code.
