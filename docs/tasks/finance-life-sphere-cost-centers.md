# finance-life-sphere-cost-centers — Life-Sphere Cost-Center Categorization & Aggregation

workstream: core
complexity: high
design: done
build: not-started
review: pending
verification: pending
next: implement dynamic property cost centers, sphere mappings, and aggregated summary cards across Finance
auto-continue: no

Status: to-do
Owner: Orchestrator → Planner → Designer → Builder → Reviewer
Dependencies: finance category, recurring-item, loan, budget, and transaction repositories plus Presupuesto and Recurrentes screens.

## Goal

Give users a semantic view of the real cost of each life sphere rather than
isolated category totals, making it possible to understand ownership costs and
filter planning screens by meaningful cost center. Housing is a dynamic set of
first-class properties, not a single hardcoded `Vivienda` chip: a user may own,
rent, or manage N properties, each with its own financial profile.

## Scope

- Define life-sphere cost centers and bilingual labels: Housing properties,
  Mobility/Vehículo, Living Essentials/Vida Cotidiana / Nosotros, and
  Savings/Ahorro.
- Add a dynamic Property entity. Properties such as `Cuenca`, `San Miguel`,
  and future additions are independently selectable cost centers; they may be
  owned, rented, or managed and are archivable without schema changes.
- Map categories, recurring items, loans, sinking funds, and transactions to a
  specific property where applicable, with documented precedence and fallback.
- Add per-property cards and filter chips showing recurring bills,
  mortgage/rent, utilities, taxes, and net cost/yield. The per-property
  breakdown is the default detail view; an optional consolidated roll-up sums
  all properties without hiding their individual detail.
- Keep `Vehículo` for loan, fuel, tax, insurance, and maintenance; `Vida
  Cotidiana / Nosotros` for groceries and household consumables; and `Ahorro`
  for savings reserve allocations.
- Map Pets/Hogar only as a Finance category/tag where relevant; do not embed or
  couple Hogar screens into Finance.

## Property data model

`finance_properties` is a local SQLite-first entity (with a matching Convex
validator, indexes, and sync mapping) with these fields:

| Field | Definition |
|---|---|
| `id` | Local stable identifier |
| `userId` | Owning user/scope |
| `name` | User-facing name, for example `Cuenca`, `San Miguel`, or `Piso Centro` |
| `type` | `residence` \| `rental` \| `investment` \| `other` |
| `isActive` | Boolean; false archives the property without deleting history |
| `createdAt` / `updatedAt` | Local lifecycle timestamps |
| `syncedAt` | Last successful sync timestamp |
| `convexId` | Optional cloud replica identifier |

Categories, recurring items, loans, sinking funds, and transactions may each
carry nullable `propertyId`. Existing records remain valid without a property
and use the documented unmapped fallback. Foreign-key remapping and ownership
checks apply during sync; derived roll-ups are never the sole authority.

## Decisions required from Planner/Designer

- Whether each item has one primary sphere or may contribute to multiple
  spheres, and how shared costs are allocated.
- Whether mappings live on categories, individual records, or both, and the
  migration/default behavior for existing data.
- Which transaction types count toward cost of ownership, including transfers,
  refunds, reimbursements, and savings contributions.
- Whether users can override an inherited category sphere on an individual
  recurring item or loan.
- Whether property is inherited from category metadata or selected explicitly
  on a record, and the precedence when both are present.
- How net cost/yield treats income, refunds, transfers, shared costs, and
  records without a property; consolidated housing must not double-count them.
- Whether archived properties remain available in historical filters and how
  rename/archive actions affect future recurring occurrences.
- Card ordering, zero-value visibility, and the filter interaction between
  Presupuesto and Recurrentes.

## Acceptance criteria

- Existing categories, recurring items, loans, sinking funds, and transactions
  receive deterministic sphere/property mappings with an understandable
  fallback for unmapped records.
- Users can add, rename, edit, and archive any number of properties without a
  schema change. `Cuenca` and `San Miguel` can coexist as distinct properties
  with distinct accounts, bills, and profiles.
- Each active property has its own card and filter chip, and its default detail
  view shows recurring bills, mortgage/rent, utilities, taxes, and net
  cost/yield. A consolidated roll-up sums all properties while retaining the
  per-property breakdown.
- Presupuesto and Recurrentes can filter their displayed totals/items by
  property and sphere, including a clear all-properties/all-spheres state.
- Summary cards show per-sphere totals and item counts. `Vehículo` aggregates
  loan payment, fuel, insurance, tax, and maintenance; `Vida Cotidiana /
  Nosotros` aggregates groceries and household consumables; `Ahorro` aggregates
  reserve allocations.
- Pets/Hogar-related costs can be represented by Finance tags/categories, but
  Finance does not import or render Hogar screens.
- Mappings and aggregate totals use the SQLite-first repository/hook chain,
  update from local writes immediately, and never mutate source transactions.
- Cards and filters are themed, localized in Spanish and English, accessible,
  and usable with empty or unmapped data.
- Focused tests cover property CRUD/archive/rename, ownership and sync FK
  remapping, mapping precedence, unmapped records, property/sphere filters,
  aggregation/deduplication, refunds/transfers, net cost/yield, and total
  vehicle cost.

## Technical breakdown

- Define the sphere/property types and localized labels; add the
  `finance_properties` migration, repository CRUD/archive APIs, indexes,
  ownership checks, sync validators, and nullable `propertyId` relationships.
- Define mapping precedence across explicit record property, category metadata,
  and unmapped fallback. Preserve the source category and transaction truth.
- Add pure aggregation functions for per-property and consolidated housing
  totals, net cost/yield, per-sphere totals, counts, ownership-cost
  composition, and filter predicates; ensure each source is counted once.
- Expose a shared Finance hook/view-model consumed by Presupuesto and
  Recurrentes rather than duplicating sphere logic in screens.
- Build reusable property cards, property CRUD/archive flow, roll-up/detail
  controls, and filter controls using `useTheme()`, current Finance UI
  primitives, and both locale files; keep Pets/Hogar integration at the
  tag/category boundary.
- Add focused calculation/source-contract tests and run relevant lint,
  typecheck, and test validation before review.
