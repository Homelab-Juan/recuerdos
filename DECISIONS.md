# Decisions index

Summary of architecture decisions. **The ADR file is normative**; this
index must not drift from it (update both in the same commit).

| ADR | Decision | Status |
|---|---|---|
| [0001](docs/decisions/0001-bootstrap-scope-and-documentation-gap.md) | Bootstrap scope, documentation gap, verified package corrections | Accepted (bootstrap) |
| [0002](docs/decisions/0002-tanstack-db-adoption-and-package-composition.md) | TanStack DB as client data layer; exact package composition (`@tanstack/query-db-collection` et al., RC set pinned) | Accepted (slice-2 evidence) |
| [0003](docs/decisions/0003-browser-opfs-persistence-and-indexeddb-outbox.md) | OPFS SQLite for synced rows; separate IndexedDB outbox; two coordinators; stable names; SW shell-only | Accepted; iOS gate (Milestone 3) pending |
| [0004](docs/decisions/0004-pure-go-sqlite-driver.md) | `modernc.org/sqlite` v1.64.0 + libc v1.80.2 + goose v3.30.2 set; CGO-free builds | Accepted (slice-3 evidence) |
| [0005](docs/decisions/0005-single-instance-sqlite-deployment.md) | One instance, one SQLite DB on local block PVC, Litestream to separate storage, mandatory restore drills | Accepted (direction); Kubernetes form untested |
| [0006](docs/decisions/0006-authentication-and-session-architecture.md) | Opaque server-side SQLite sessions + Argon2id + CSRF; no JWT (v1), external IdP deferred; `X-Poc-Principal` eliminated from production | Accepted (M6 implemented) |
| [0007](docs/decisions/0007-server-authoritative-privacy-and-authorization.md) | Server-derived visibility, scoped queries, single-leg transfer projection, existence hiding | Accepted (invariant; M8 addendum — wire-type detail in ADR 0010) |
| [0008](docs/decisions/0008-offline-operation-and-conflict-model.md) | Durable outbox, idempotency, retry classification, optimistic concurrency, no LWW, principal-scoped namespaces | Accepted (principles) |
| [0009](docs/decisions/0009-finance-core-domain-decisions.md) | Finance core: equal shared rights (U-1), signed integer minor units + EUR exponent table (U-2/U-7), asset account types (U-5), single-currency v1 (U-6), atomic transfers with hidden association, shared categories/scoped payees, online-only M7, budgets deferred (U-3) | Accepted (M7; D5 wire type amended by ADR 0010) |
| [0010](docs/decisions/0010-transfer-projection-and-household-integrity.md) | M8 hardening: single-leg wire type = plain income/expense (no transfer disclosure), fail-closed transfer validation, household-scoped internal loads, composite-FK household integrity (migration 00004), scope-checked taxonomy joins, route-pattern logging | Accepted (M8) |
| [0011](docs/decisions/0011-offline-financial-workflows.md) | M9 offline finance: principal-scoped OPFS collections + IndexedDB outbox for create/edit/void/transfer, durable idempotent replay (update/void), indefinite idempotency retention (U-17), bounded 200-transaction working set (U-18), conflict UX, logout-with-pending policy (U-19) | Accepted (M9; iOS finance runbook NOT RUN) |
| [0012](docs/decisions/0012-canonical-training-domain-and-provider-neutral-architecture.md) | Training domain: Recuerdos system of record (field-level authority matrix), provider-neutral internal model (`origin_system` ≠ `via`, scoped TEXT identity), subject-confirmed mapping, window/hash sync + tombstone precedence, staged offline posture; GMVoice transport conditional only | Accepted (principles M10.0.2); GMVoice transport Proposed (U-29) |
| [0013](docs/decisions/0013-canonical-health-domain-and-body-composition-architecture.md) | Health domain: Recuerdos system of record for permanent body-composition history, provider-neutral event model (weigh-in event → metric values + frozen profile snapshot; only weight/impedance direct, composition outputs are **client-calculated frozen estimates** with per-value calculator provenance — audited M10.1.1, not provider-reported), subject-confirmed binding + per-device ingestion credential, client-UUID idempotent ingest with no covered-window tombstones; native iOS app is acquisition-only, direct monolith ingestion (no gateway); U-38 narrowed by source audit (schema/API **not** freeze-ready, U-51 closed: no raw archive); manual entry deferred past v1 | Accepted (principles M10.1); M10.1.1 reconciliation amended D1/D2/D3/D4/D7 |

No ADR currently records a rejected major technology beyond the
alternatives sections inside these files (PostgreSQL, Redis/brokers,
microservices, CRDT sync, JWT v1 — all rejected/deferred with reasons
there). New decisions get new ADR numbers; superseded ADRs keep their
text and point forward.
