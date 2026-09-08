# Design: finance-sinking-funds-persistence-runtime-v2

## Status

Executable runtime evidence and narrowly scoped repair for sinking-fund
persistence. This design preserves the `0aac2fb9` persistence baseline and
does not change UI, hooks, quota math, timeline semantics, or presentation.

## Durable decisions

### SQLite migration and runtime

Use the project's native Expo/Drizzle runtime and migration runner as the
primary fixture; do not replace it with an in-memory imitation. Start from a
representative legacy schema and insert duplicate funding rows. Execute the
real migration registry in order, asserting every migration's completion,
the final schema and indexes, and deterministic duplicate retention according
to the explicit ordering key used by the migration. Apply the chain again and
compare schema, indexes, rows, and values to prove idempotence.

The runtime fixture must exercise initialization, sinking-fund and funding
CRUD, database-level uniqueness, archive/delete behavior, and reopen or
reinitialize persistence. If native SQLite cannot run in the supported test
environment, use the project's honest source-contract fallback: prove
registration/order, SQL and index contracts, idempotence, and expected values,
but do not label that result native persistence evidence.

### Public Convex boundary

Use the canonical `convexTest({ schema, modules })` sandbox with
`withIdentity` for two authenticated users. Exclude test modules from module
discovery. Validate public authenticated APIs rather than test-only database
seeding except where raw setup is required to create a precise cursor fixture.

For both sinking-fund tables, assert complete create/read/update/delete CRUD,
ownership isolation, every serialized persisted field and timestamp, and
serialized push/pull round trips. Deletions use the established tombstone
contract. Repeating a push, retrying after an interruption, or applying the
same tombstone repeatedly must preserve values, timestamps, ownership, and
row cardinality; accepted IDs alone are insufficient evidence.

### Sync cursor and repair boundary

The pull fixture places owned changes before, exactly at, and after `since`,
plus another user's change and a deletion/tombstone. It asserts strict
exclusive equality (`updatedAt === since` is absent), later changes are
included, older records and other-user records do not leak, output ordering
and cursor advancement are deterministic, and both sinking-fund payload
shapes are complete.

Only a demonstrated failure may change `convex/sync/getChangesSince.ts`. If
needed, use the canonical change-log index and its established field order,
with the same exclusive cursor and ordering behavior as other entity types.
Do not add a second index, alter global cursor semantics, or broaden the repair
to unrelated finance entities. If the fixture passes, leave the implementation
unchanged and retain the regression evidence.

## Interfaces and invariants

- Migration registration and execution stay ordered and idempotent.
- Uniqueness is enforced at the SQLite boundary, not just by callers.
- Authenticated Convex operations scope every read, write, and sync result to
  the caller's owner identity.
- Tombstones remain pullable under the established retention policy.
- Serialized round trips preserve all persisted fields and timestamps.
- Pull cursors are strictly exclusive and deterministic.
- Existing public interfaces remain unchanged unless executable evidence proves
  a defect within the Ownership list.

## Validation and failure accounting

Run focused migration/SQLite and Convex suites first. After any Convex source
edit run `npx convex codegen`, then run `npx tsc --noEmit`, `npm run lint`,
`npm run check-sync`, `git diff --check`, and the relevant full command from
`docs/architecture/validation.md`. Record documented baseline failures
separately from new regressions. Never deploy or invoke `convex run --prod`.

## ADR

adr: none
