# ADR 0010 — Single-leg transfer wire type and household referential integrity (M8)

## Status

Accepted and implemented (M8 / Roadmap Milestone 6). Amends ADR 0009
D5 (wire type for single-leg viewers) and clarifies ADR 0007 §2;
SECURITY_AND_PRIVACY §4 remains normative. Inventory:
[M8 attack surface](../M8_ATTACK_SURFACE.md); implementation record:
SECURITY_AND_PRIVACY §11. Migration 00004 ships D3; the projection
tests under `server/internal/finance/` ship D1–D2; route-pattern
logging ships D4.

## Context

M7 scrubbed `TransferID` and counterpart fields for a principal who
sees one leg of a cross-visibility transfer, but retained the internal
`type = transfer_leg` on the wire. SECURITY §4.2 required the
single-leg wire representation to resemble an ordinary inflow/outflow,
while DESIGN allowed a neutral "Transfer" label. The combination
`type = transfer_leg` + absent counterpart fields identifies a
cross-visibility transfer, revealing that the unseen counterpart is
not shared-visible — beyond the agreed residual disclosure (amount,
date, description of the shared leg itself). The `type=transfer_leg`
list filter and the distinct `invalid_transfer` void error were
further oracles. Separately, migration 00003 foreign keys proved only
that referenced IDs exist somewhere, not that they belong to the same
household; private-owner membership was unenforced at the DB layer;
and taxonomy joins matched payees/categories by ID alone.

## Decisions

### D1. Single-leg wire type is a plain inflow/outflow

- A principal who sees **both** legs receives `type = "transfer_leg"`
  with `transferId` and counterpart account/transaction fields.
- A principal who sees **one** leg receives that leg with **no**
  transfer association fields at all and with `type` presented as
  `income` (positive amount) or `expense` (negative amount) — the
  same shape and sign rules as a non-transfer movement. The generic
  fact "this movement is one leg of a transfer" is **not** an accepted
  disclosure to a single-leg viewer; nothing on the wire reveals
  whether a counterpart exists, whether it is private, who owns it,
  or which account it is. No `counterpartPrivate`-style flag is used.
- List filtering follows the same projection: `type=transfer_leg`
  matches only both-legs-visible legs; `type=income`/`expense`
  include single-leg legs by sign. Summary flows still exclude all
  transfer legs (stored type) for every viewer — transfers are never
  income/expense in aggregates (ADR 0009 D5 unchanged).
- Editing any transfer leg stays rejected; voiding requires rights
  over both legs. A single-leg edit/void attempt fails with the
  generic `409 invalid_state` (same code as editing a voided record):
  the refusal prevents an unsafe one-sided mutation, and its message
  names neither transfers nor private accounts. The residual
  differential (a refusal where a plain expense would succeed) is
  accepted and documented; it discloses no counterpart identity.
- Stored `type` stays `transfer_leg` server-side; remapping is
  projection-only, applied before serialization on every path
  (detail, list, summary recent, void response for the actor).

### D2. Fail-closed transfer validation

Internal transfer loads are household-scoped. A transfer is
disclosed as linked only when it is well-formed: exactly two legs,
transfer/leg households equal, `transfer_leg` types, distinct
accounts, negative/positive signs with equal magnitude, same date
and currency. Malformed or incomplete transfers are presented to a
single-leg viewer as a plain leg (all association fields scrubbed)
and `GET /transfers/{id}` returns the same `404` as missing;
mutations against malformed transfers fail generically without
writing. No handler or external interface ever receives the raw
unscoped legs.

### D3. Household referential integrity (migration 00004)

Composite foreign keys `(household_id, …) → parent(household_id, id)`
for transaction→account/transfer/payee/category and
category→group; private account/payee owners must be household
members (`household_memberships(user_id, household_id)` FK, bypassed
by NULL for shared rows); a CHECK ties `transfer_leg` ⇔ non-NULL
`transfer_id`; triggers reject a private payee referenced by a
shared account or by another owner's private account. Migration is
forward-only, preserves all M7 rows, and is proven by migration
tests (valid M7 data survives; invalid cross-household inserts are
rejected). Taxonomy joins additionally require household (and, for
payees, scope/owner) agreement at query time, and payee/category
IDs are projected only from an authorized join match — defense in
depth behind the FKs, for corrupted/migrated rows.

### D4. Logging

The request logger records method, matched route pattern
(`r.Pattern`), status and duration at debug. Raw URL paths (which
contain resource IDs), query strings, headers and bodies are never
logged. No new logging framework.

## Consequences

- DESIGN §4 is amended: a single-leg leg renders as an ordinary
  shared inflow/outflow; the neutral "Transfer" badge is shown only
  to both-legs viewers (who also see the counterpart name).
- Persisted browser finance rows change semantics for single-leg
  rows, so the finance collection `schemaVersion` bumps (rows reset
  and resync from the server; no private data was ever persisted
  from these rows beyond the amount/date/description already
  authorized).
- Export/SSE/attachment/AI features remain unimplemented; when they
  land they must reuse this projection (including D1 wire types)
  and ship their own two-principal tests first.

## Alternatives considered

- **Keep `transfer_leg` as accepted generic disclosure:** rejected —
  combined with absent counterpart fields it reveals cross-visibility
  (hence a non-shared counterpart), and it forced the type filter and
  void error to stay oracles. Plain inflow/outflow is the only wire
  shape that satisfies "never reveal whether the other account is
  private".
- **A redacted/hidden transfer marker (`transferId: null`,
  `counterpartPrivate` flag):** rejected — presence of the marker is
  itself the disclosure (SECURITY §4).
- **Query-time-only household checks without composite FKs:**
  rejected as the sole control — the DB layer must reject corrupting
  writes (migrations, future importers, raw tooling) independent of
  service code paths.
- **Per-leg void for the visible leg:** rejected (ADR 0009 D5) — it
  would break the two-leg balance invariant unilaterally.
