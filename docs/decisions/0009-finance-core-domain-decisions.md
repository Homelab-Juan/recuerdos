# ADR 0009 — Finance core domain decisions (M7 / Roadmap Milestone 5)

## Status

Accepted (M7 implementation). Resolves M4 unresolved decisions **U-1, U-2,
U-5, U-6, U-7**; defers **U-3** (budgets) explicitly. Companion records:
ADR 0007 (server-authoritative privacy, invariant) and ADR 0008 (offline
operation/conflict principles). Where this ADR and DOMAIN_MODEL §4
wording differ on details, this ADR plus the updated DOMAIN_MODEL text in
the same milestone govern; OpenAPI (`server/internal/api/openapi.yaml`)
is the wire normative source.

## Context

M6 shipped real authentication (opaque SQLite sessions, Argon2id,
household membership) behind the single `PrincipalFromRequest` seam
(ADR 0006). M7 (Roadmap Milestone 5) implements the first finance domain
on that seam. The M4 specifications left five finance decisions open
(U-1, U-2, U-5, U-6, U-7) and one sequencing question (U-3 budgets).
This ADR closes them with the smallest coherent set that supports a
usable two-user finance core without foreclosing later milestones.

Normative background: DOMAIN_MODEL §§1–4, SECURITY_AND_PRIVACY §§3–4/9–10,
API_CONTRACT §1, OFFLINE_AND_SYNC, DATA_GOVERNANCE (provenance/units).

## Decisions

### D1. Shared financial permissions are equal for both roles (resolves U-1)

Any active household member may read, create, edit and void shared-account
financial records; the household owner/member administrative distinction
grants **no** additional finance rights (it continues to gate only
membership/invitation/recovery administration, per ADR 0006). Private
records remain owner-only (ADR 0007). This adopts the SECURITY §9 matrix
as implemented behavior rather than proposal.

Deletion policy (safe-shared-history rule): financial records are never
hard-deleted by users. A transaction is **voided** (tombstoned
`voided_at`, excluded from balances/reports, retained for audit/history);
accounts are **archived**, never deleted, and retain full history. Voiding
requires the same write rights as editing. There is no single-member
"delete shared history" operation in v1.

### D2. Money: integer minor units, signed relative to the account (resolves U-2, U-7)

- All amounts are signed 64-bit integers in minor units
  (`amountMinor`) plus an ISO 4217 `currencyCode`. Floating point never
  represents or computes money, on server or client.
- **Sign convention:** positive = money **into** the account, negative =
  money **out of** the account. Balance = sum of non-voided transaction
  amounts for the account (including the `opening` leg created at account
  creation when the opening balance is non-zero; the account's
  `openingBalanceMinor` mirrors that leg and is immutable).
- Types and sign rules: `income` > 0, `expense` < 0, `opening` ≠ 0,
  `adjustment` ≠ 0 (free sign, description required), `transfer_leg`
  signed by direction and creatable **only** via `POST /transfers`.
  Zero-amount transactions are invalid everywhere.
- Worked examples (asset accounts only — see D4): salary €2,500.00 →
  `income, +250000`; groceries €82.40 → `expense, -8240`; transfer
  €500 shared→private → legs `-50000` (shared) / `+50000` (private).
- Per-amount bound: `|amountMinor| ≤ 9007199254740991` (2^53−1, the
  largest integer exactly representable in JSON/JavaScript numbers).
  Larger magnitudes are rejected (`invalid_amount`). Sums are computed
  in SQL `SUM` over int64; the per-amount bound plus realistic record
  counts keep household aggregates far from int64 overflow.
- **Currency exponent (U-7):** the exponent is a property of the
  currency, resolved by a small in-code table (no new dependency):
  EUR = 2. The table is the pinned source for v1; adding a currency is a
  deliberate code + test change. EUR is the only supported currency in
  v1 (D3); the table shape (code → exponent) carries the extension point
  without a database redesign.

### D3. Single household currency (EUR); FX deferred (resolves U-6)

All accounts in the (single, v1) household use **EUR**. Cross-currency
transfers and FX conversion are unsupported; amounts with different
currency codes are never silently summed in any aggregate. Every amount
row still carries its `currencyCode` (copied from its account, immutable)
so a future multi-currency extension needs no fundamental schema change.
Account currency is immutable after creation (changing currency = new
account).

### D4. Account types v1: `checking | savings | cash` (resolves U-5)

Only asset-like accounts whose balance semantics match D2 ("positive =
in") ship in v1. Liability/valuation types (`credit_card`, `mortgage`,
`investment`, brokerage) are **excluded** rather than given misleading
sign semantics; they may return in a later milestone with their own
balance rules documented before implementation. Accounts with financial
history are archived, never hard-deleted; archived accounts reject new
transactions and transfers but stay readable for history. Visibility
(shared/private) is fixed at creation in v1 — there is no visibility
change operation (a safe one needs its own design; deferred).

### D5. Transfer model and hidden association (implements SECURITY §4)

A transfer is an internal `finance_transfers` row plus exactly two
`finance_transactions` legs (`from` negative, `to` positive, equal
magnitude, same `transaction_date`, same currency), created atomically
in one SQLite transaction. Each leg carries `transfer_id` server-side.
The `transfer_id` (and counterpart account/transaction fields) are
serialized **only** to a principal who can see both legs; a single-leg
viewer receives that leg with all counterpart fields absent (never
nulled-with-a-hint). `GET /transfers/{id}` therefore 404s for
single-leg viewers (existence hiding, ADR 0007).

Creation requires write rights over **both** accounts (shared: any active
member; private: its owner only). Consequently cross-member
private↔private transfers are impossible in v1. Supported combinations:
shared→shared, shared→own-private, own-private→shared,
own-private→own-private.

Void policy: voiding a transfer (via `DELETE` on either leg) requires
write rights over **both** legs, so a single-leg viewer cannot silently
destroy the hidden counterpart's balance effect; both legs are voided
atomically. Editing a transfer leg (amount/date/account) is rejected in
v1 — void and re-create instead. Transfers never count as income or
expense in summaries (leg type is `transfer_leg`).

### D6. Taxonomy scoping v1: shared categories; scoped payees

Categories and category groups are **household-shared vocabulary** in v1
(any member may administer them; no private categories yet). A category's
existence reveals nothing about use: per-category aggregates are computed
over the requester's visible set only, so the other member's private
amounts never appear in a shared category total. Payees are explicitly
scoped: a `shared` payee may be used by any transaction; a `private`
payee (owner = creator) may be used only by that owner's private-account
transactions. A shared-account transaction may never reference a private
payee. Tags and splits are deferred (no v1 consumer justifies them);
the transaction model reserves no conflicting fields.

### D7. Online-only finance in M7; budgets deferred (U-3)

Finance mutations in M7 require an authenticated **online** API call
(idempotency keys + expected-revision concurrency apply from day one).
No finance mutation is registered with the TanStack offline outbox in
this milestone; the UI must say so truthfully and never present an
unacknowledged write as saved. Offline finance remains Roadmap
Milestone 7, gated on Milestone 6 privacy hardening. **Budgets (U-3)
are deferred** past M7: the DOMAIN_MODEL §4.6 model stands, but no
budget tables/endpoints ship here.

### D8. Idempotency storage

Finance creates (`account.create`, `transaction.create`,
`transfer.create`) require an `Idempotency-Key` header. The key is stored
scoped to `(principal user, operation)` with a fingerprint (SHA-256 of
the canonical request payload) and the created entity ID, committed in
the same SQLite transaction as the mutation (generalizing the PoC
semantics, API_CONTRACT §1.5). Same key + same fingerprint replays the
original result (`200`, `replayed: true`); same key + different
fingerprint is `409 idempotency_key_reuse`. Client-supplied entity IDs,
when present, collide as `409` under a different key.

## Consequences

- Balances are always derived server-side; clients never supply them.
- Authorization lives in repository SQL predicates
  (`visibility = 'shared' OR owner_user_id = :principal`), never in
  load-and-redact code or frontend filters (ADR 0007).
- U-8 (household timezone) is narrowed, not closed: `transaction_date`
  is a date-only `YYYY-MM-DD` string compared lexicographically;
  households gain a `timezone` column (default `UTC`) recorded for
  future "today"/period-boundary use. Per-user timezone override stays
  open.
- Future work that must revisit this ADR: liability account semantics,
  multi-currency/FX, private categories/tags/splits, transfer edits,
  visibility-change operation, offline finance (Milestone 7).

## Alternatives considered

- **Unsigned amount + direction field:** rejected — two ways to encode
  one fact, and balance derivation needs the sign anyway.
- **Liability types in v1 with flipped signs:** rejected — misleading
  balances/reports for the common case; D4 keeps the release honest.
- **Multi-currency accounts now:** rejected — FX storage/conversion is
  a product decision, not a schema detail (D3).
- **Private categories in v1:** rejected — shared vocabulary with
  scoped aggregates satisfies the no-leak invariant with far less
  surface; private payees cover the merchant-privacy need.
- **Per-leg void by single-leg rights:** rejected — see D5.

## M8 addendum (2026-12-12)

M8 (ADR 0010) amends D5's wire detail only: a single-leg viewer now
receives the leg as plain `income`/`expense` (stored type stays
`transfer_leg`; both-legs viewers unchanged), the `type` filter is
viewer-aware, single-leg edit/void refusals use the generic
`invalid_state`, and migration 00004 adds household composite FKs
behind the D5/D6 scope rules. All other D1–D8 decisions stand.
