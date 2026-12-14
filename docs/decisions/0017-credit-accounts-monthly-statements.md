# ADR 0017 — Credit accounts & monthly statement settlement (M11)

## Status

Accepted — implemented in M11 (migration `00008`, branch `2.0`).
Extends ADR 0009 (finance core) and ADR 0011 (offline finance);
ADR 0010 transfer-projection privacy applies unchanged.

## Context

ADR 0009 D4 shipped asset accounts only (`checking | savings |
cash`) and explicitly excluded liability types "until their balance
semantics are designed". M11 designs them: a credit account must
behave like a normal account for purchases/refunds while adding a
configurable credit limit, a monthly billing cycle with a
next-Monday weekend closing rule, a user-adjustable transaction
cutoff per statement, full-balance settlement by internal transfer,
and a truthful payment-coverage readout. Automatic payment is
bookkeeping only — Recuerdos never instructs a bank.

## Decisions

### D1. Liability on the existing signed ledger

`credit` is a fourth account type on the same
`finance_accounts`/`finance_transactions` schema. Balances stay
derived (sum of non-voided signed amounts): purchases are
`expense` (negative), refunds `income` (positive), repayment a
`transfer_leg` (positive). Outstanding = max(0, −balance);
available credit = max(0, limit − outstanding); over-limit is shown
explicitly, never blocked silently. No stored balance, no parallel
ledger, no floating-point money. Summary totals keep their existing
meaning (expense counted once at purchase; transfer legs never
count as flows), so a credit purchase cannot double-count.

### D2. Configuration lives on the account; statements snapshot it

Credit accounts carry `credit_limit_minor`, `payment_account_id`
(same-household composite FK to a cash/bank account — never itself
or another credit account, validated in the domain layer and the
form), `closing_day` (1–31), `payment_delay_days` (0–60 calendar
days) and `auto_settle`. Changing configuration never rewrites a
generated statement: each statement captures its payment account
and dates at generation.

### D3. Calendar rules are pure date arithmetic

Nominal close = configured day clamped to the month's final day.
Saturday +2 / Sunday +1 (next Monday); Monday–Friday unchanged; no
holiday rule. Payment date = effective close + delay **calendar**
days, with no further adjustment. All arithmetic is on UTC calendar
dates (`YYYY-MM-DD`), so timezones and DST cannot shift a date.
Mirrored in Go (`credit_calendar.go`) and TypeScript
(`creditDates.ts`) with matching tests.

### D4. Statements are snapshots with explicit membership

One statement per (credit account, cycle), enforced by unique
constraints. Membership is a separate relation
(`finance_credit_statement_items`) holding amount/date/description
snapshots: editing or voiding a member transaction afterwards
flags the statement inconsistent but never moves its total — and
settlement refuses to pay a stale snapshot (see D6); re-applying
the cutoff is the explicit repair path that refreshes snapshots.
A transaction belongs to at most one statement. Default membership
is the unassigned eligible pool (`income|expense|adjustment`,
statement order = `transaction_date, created_at, id`) through the
effective close, *skipping* assigned transactions: a
backdated/late-posted transaction sorting between billed members,
or one freed by a cutoff shrink above an existing neighbour, is
billed by the next generated statement instead of orphaned.
Before payment the owner may move the cutoff to any transaction
in the statement's pool (bounded by neighbouring statements'
members) or to none, atomically, with a before/after preview;
after payment the statement is locked, and a cutoff change is
also refused while statements have linked payments or a later
statement is paid (its dues are frozen history). The correction
path for a paid statement is voiding its settlement transfer,
which reopens the statement with membership and totals untouched.

**Due amounts partition the ledger (cumulative rule).** Statement
gross due is not just its own members: liability billed through
cycle *n* = opening effect (the account's `opening` leg negated —
pre-existing debt is billed exactly once by the first statement)
+ Σ(charges − credits) over cycles ≤ *n* − Σ dues of earlier
statements, floored at zero. Excess credits therefore carry
forward automatically and every eligible amount is billed exactly
once. Cutoff changes recompute the affected statement and cascade
through later *unpaid* statements in the same transaction.

### D5. Deterministic reconciliation, no scheduler

There is no timer, worker or generic scheduling framework.
Elapsed statements generate and due settlements attempt during
reconciliation triggered by finance init, visibility return, and
acknowledged transaction syncs (plus the explicit reconcile
endpoint). A closed PWA reconciles on its next execution.
Statement generation also runs lazily inside statement/overview
reads so the API is self-consistent. Exactly-once is structural:
unique statement per cycle, one settlement transfer per statement
(partial unique index + status guard), server-side idempotency for
cutoff/settle actions, and the single-connection SQLite store
serializing writers across tabs and devices of the one instance.

### D6. Settlement never guesses and never partially pays

Payments are an explicit relation
(`finance_credit_statement_payments`, migration `00009`): the
automatic settlement transfer and owner-linked manual transfers
(exact or partial, never more than the remaining due) all record
there, and settlement pays only the **remaining** due (gross due
minus linked payments). Settlement reuses the atomic transfer
representation (one `finance_transfers` row, two legs) dated with
the actual processing date; the scheduled date stays on the
statement. Automatic reconciliation runs in deterministic due
order across cards sharing a payment account against the live
balance and never queue-jumps a failed earlier obligation on the
same account (explicit pay-now is user-instructed and may bypass
due order, but never visibility, consistency, unlinked-money or
funds checks). Insufficient funds creates **no** transfer: the
statement enters `attention` with the exact shortfall and retries
on later reconciliation. Any unlinked inbound transfer from the
captured payment account — partial, early, future-dated or
ambiguous — freezes automatic settlement: exactly one candidate
matching the remaining amount links automatically, anything else
requires explicit linking (`link-transfer`, with a candidate list
in the statement detail) rather than a blind guess or a second
payment on top. Voiding any linked transfer removes its payment
row and reopens affected statements.

### D7. Coverage is per-principal and projected, never reserved

Coverage for a statement = captured payment account's current
derived balance, minus earlier-or-simultaneous visible obligations
on the same account (deterministic due order), minus this amount
due → projected remainder or shortfall. Several cards sharing one
payment account therefore never each promise the full cash.
Coverage is a forecast over statements the requesting principal
may see; money is not reserved or moved before settlement.

### D8. Privacy gates identity, not just amounts

Statement amounts follow the credit account's visibility (shared
card ⇒ both members see the obligation). The captured payment
account's identity, its balance, and the settlement transfer
association are exposed only to principals who can see that
account — a shared card linked to a private payment account leaks
neither to the other member, and only a principal who can see both
accounts can settle it. Account DTOs gate `paymentAccountId` the
same way.

## Consequences / limitations

- Statement mutations (cutoff, settle, link, reconcile, account
  admin) are online-only, matching the existing account/taxonomy
  administration precedent; transactions keep full offline queueing
  and statements reconcile when sync acknowledges them. While
  offline, cached statement *lists* remain readable (detail fetches
  need a connection and say so), and the next-cycle preview is
  computable locally, but generation/settlement wait for the next
  connection. The persisted-collection schema bump to v3 also
  discards v2 rows: an offline first launch after upgrade shows an
  empty working set until the next successful sync.
- `auto_settle` is captured per statement at generation
  (migration `00009`); flipping the account setting affects only
  future statements. Coverage/order guarantees are per-principal
  over visible obligations (D7/D8): two members can each see their
  own visible cards as covered against cash that also backs the
  other's private card — privacy deliberately beats global
  completeness, and automatic ordering cannot see across that
  boundary either.
- A purchase recorded after its cycle closed (backdated or
  late-posted) belongs to a later statement unless the owner moves
  an unsettled statement's cutoff to include it.
- There are no budgets yet in the product (DOMAIN_MODEL §4.6
  deferred), so there is no budget integration to preserve;
  category reports work unchanged because purchases are ordinary
  expenses.
- No minimum payment, revolving credit, interest/APR, installments,
  bank API, or generic scheduler (explicit non-goals).
