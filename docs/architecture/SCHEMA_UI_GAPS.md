# Schema ↔ UI gaps

Catalog of Convex schema fields with no UI path to set or view them, found
during active functional exploration of the seeded dev account
(e2e-dev@recuerdos.local). One line per gap. No build recommendations —
just the gap, catalogued.

Seed: `npm run seed:dev-account` (trigger-aware; see Task S notes).

## Finance

- `finance_transactions.participants` is accepted by the Convex schema and transaction create/update payloads, but Finance has no form control, setter, or row/detail rendering path to create or view participant shares.
- `finance_transactions.externalRef` is accepted by the Convex schema and transaction create/update payloads, but Finance has no form control, setter, or row/detail rendering path to create or view an external reference.
- `finance_transactions.tags` is accepted by the Convex schema and transaction create/update payloads, but Finance has no form control, setter, filter, or row/detail rendering path to create or view transaction tags.

## Fitness

(empty — Task W appends here)

## Health

(empty — Task H appends here)
