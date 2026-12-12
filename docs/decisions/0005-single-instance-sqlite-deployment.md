# ADR 0005 — Single-instance SQLite deployment with Litestream backup

- **Status:** Accepted (direction); Kubernetes form **untested** until Milestone 11
- **Evidence:** slice-3 local demonstrator (`make litestream-poc` PASS); `DEPLOYMENT_AND_OPERATIONS.md` §2

## Context

A two-user household app on a homelab does not need — and should not
operate — a client/server database. SQLite in WAL mode with one writer
instance is sufficient, provided backups are real, restores are drilled,
and the database file never lives on a network filesystem (broken WAL/locking).

## Decision

Run **one** application instance (StatefulSet, 1 replica) with **one**
authoritative SQLite database (`modernc.org/sqlite`, WAL) on a **local
block-backed PVC on the Pod's host**. Back up with **Litestream** (v0.5.20
in the PoC) replicating WAL segments to **separate backup storage**;
restore drills into empty locations are mandatory and recorded.
Migrations (Goose) run at startup under a single-migrator guarantee;
rollback = restore previous snapshot + previous binary.

## Alternatives

- *PostgreSQL:* operationally heavier (server, backups, upgrades), buys
  multi-writer concurrency this workload does not have. Rejected without a
  measured need (AGENTS.md §2.9).
- *Multiple replicas sharing one DB file/volume:* unsafe with SQLite WAL
  semantics and pointless at this scale. Forbidden.
- *Whole-file backup cron (copy .sqlite):* inconsistent under WAL writes
  and no point-in-time restore; Litestream's WAL streaming is strictly
  better and PoC-proven.

## Trade-offs and consequences

- (+) One binary + one file + one backup mechanism to operate for years.
- (−) No horizontal scaling and a brief restart on upgrade (1 replica) —
  accepted at household scale; documented in DEPLOYMENT §7.
- (−) Single-host affinity: node loss = restore elsewhere from replicas;
  the PVC is local by design, so disaster recovery *is* the Litestream
  restore — hence mandatory drills.
- **Untested remainder (explicit):** StatefulSet/PVC behaviour, sidecar
  wiring, real object-storage replica, in-cluster restore, arm64 runtime.
  None may be described as verified until Milestone 11 evidence exists.
