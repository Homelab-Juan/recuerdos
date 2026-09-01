# Design: finance-sinking-funds-persistence-runtime

## Status

Runtime verification and narrowly scoped repair for the sinking-fund
persistence boundary. This design does not change UI, hooks, quota math,
timeline semantics, or presentation behavior.

## Durable decisions

### Deterministic SQLite fixtures

SQLite fixtures must be built through the project's supported migration/runtime
harness rather than by asserting only on migration source text. Each fixture
starts from a representative pre-sinking-fund schema, inserts legacy funding
rows including duplicates, and applies the real migration chain. Duplicate
resolution must be deterministic: tests state the ordering key and assert the
single retained row and its values. The fixture then applies the migration a
second time and asserts that schema, rows, indexes, and values are unchanged.

The runtime suite covers initialization and migration completion, sinking-fund
create/read/update/delete behavior, funding-row uniqueness, archive behavior,
hard-delete behavior where supported, and values after reopening the database.
When native SQLite is unavailable, the documented source-contract substitute
may verify migration registration/order and SQL/index contracts, but it must
not claim runtime persistence coverage that it did not execute.

### Convex-test fixtures

Convex tests use the canonical `convexTest({ schema, modules })` sandbox and
`withIdentity` for authenticated calls. Setup helpers seed two users and keep
their records distinct. Tests cover authenticated sinking-fund and funding
persistence, pull/push serialization, ownership isolation, deletion and
tombstone handling, and retry/idempotence. Repeating the same push or retrying
after a simulated interruption must not create duplicate funding rows or
silently transfer ownership. Assertions use serialized Convex error codes when
an operation is rejected.

Fixtures should seed data through `t.run` only where raw database setup is
needed; public mutations/queries are used to validate the application boundary.
The module glob excludes test files so the sandbox exercises production
functions, not test helpers.

### Pull index mismatch repair

The pull path in `convex/sync/getChangesSince.ts` is an explicit ownership item
because sinking-fund changes can be omitted or selected with the wrong index
when the query's index definition and its `withIndex` lookup disagree. The
implementation must use the canonical change-log index and field order already
established by the sync schema, with the same cursor boundary and ordering as
other entity types. Do not introduce a second index, alter global sync cursor
semantics, or broaden the repair to unrelated finance entities.

The regression fixture must include a sinking-fund change at the boundary,
changes before and after the cursor, and a second user's change. It asserts
that the correct owned changes are returned exactly once, that the cursor
advances deterministically, and that deletion/tombstone records remain
pullable. A push followed by pull must round-trip the serialized sinking-fund
and funding records without changing ownership or duplicate behavior.

## Interfaces and invariants

- Migration registration remains ordered and idempotent; no migration is
  silently skipped for an existing database.
- SQLite uniqueness is enforced at the database boundary, not only by callers.
- Authenticated Convex reads and writes are scoped to the caller's owner id.
- Tombstones remain visible to sync consumers until the established retention
  contract removes them.
- Pull results are ordered by the existing sync log key and honor exclusive
  cursor semantics; retries are safe.
- Existing public persistence and sync interfaces remain unchanged unless the
  failing runtime test proves a defect in their current implementation.

## Validation and failure accounting

Run the focused SQLite/migration and Convex suites first, then `npx convex
codegen` after any Convex source edit, `npx tsc --noEmit`, `npm run lint`,
`npm run check-sync`, `git diff --check`, and the relevant full test command
from `docs/architecture/validation.md`. Record known baseline failures from
that document separately; a new stable failure is a regression. Never run
`convex run --prod` or deploy.

## ADR

adr: none
