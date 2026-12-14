# ADR 0018 — Financial commitments, installment plans & cash-flow forecasting (M12)

## Status

Accepted — implemented in M12 (migrations `00010` + `00011`, branch
`2.0`). Extends ADR 0009 (finance core), ADR 0011 (offline finance)
and ADR 0017 (credit statements); the M11 statement/settlement
engine is consumed, never duplicated.

## Context

Users need one trustworthy answer to "how much can I safely spend
after everything I still have to pay?" Recurring bills (internet,
electricity, subscriptions) have indefinite schedules with variable
amounts; installment plans (PayPal Pay in 3/Later, bank loans,
deferred purchases) are finite schedules whose installments may
individually deviate in date, amount and funding account. Banks
adjust due dates off weekends, but each arrangement may follow its
own rule. M11 already computes credit-card statement obligations;
M12 unifies them with commitment occurrences in a single
per-account projection.

## Decisions

### D1. Two commitment kinds, one occurrence model, no loan principal

`finance_commitments` (`recurring | installment`) defines the
schedule; `finance_commitment_occurrences` materializes payments.
There is deliberately **no loan/principal/APR/amortization state**
anywhere: a plan completes when its occurrences are all resolved
(paid/skipped/cancelled), never when a computed balance hits zero.
Commitments never create `finance_transactions` rows and never move
balances — they are forecasts and reconciliation targets only
(migration `00010`).

### D2. Calendar dates stay distinct

Every occurrence persists four dates: `nominal_due_date` (the
schedule anchor's calendar date), `policy_adjusted_date` (after the
commitment's weekend policy), `date_override` (individual user
override, wins over policy) and stored `effective_due_date`
(`COALESCE(override, policy_adjusted)`), plus the actual linked
transaction's date at reconciliation. All arithmetic is whole-day
UTC calendar math (the M11 billing-calendar rules extended):
month-based frequencies preserve the anchor day-of-month, clamped
per month (31st → Feb 28/29 → Mar 31) without anchor drift; weekly
frequencies step whole days. Weekend policies are per commitment:
`keep` preserves Sat/Sun; `next_working_day` moves Sat +2 / Sun +1
to Monday (no holiday calendar in v1).

### D3. Deterministic, bounded, idempotent generation

Installments generate exactly `total_installments` occurrences.
Recurring payments materialize a bounded rolling window (nominal
dates from ~400 days ago through today + 12 months; row-bounded
regardless of anchor age), with deterministic IDs and
`UNIQUE(household_id, commitment_id, sequence_no)` so repeated
initialization, multi-tab opens and retries cannot duplicate.
Reconciliation runs on Finance lifecycle reads/mutations (list,
get, forecast, create/update) — no timers or background work.
Schedule edits rewrite only *mutable* occurrences (unresolved and
not past-due): nominal/policy/snapshot fields follow the new
configuration, individual overrides survive, and resolved/past
history is never rewritten. Occurrences cancelled *by* a schedule
shrink (`schedule_cancelled`, migration `00011`) revive if the
schedule regrows over them; explicit owner cancellations are
permanent. Completion requires **every** stored occurrence
resolved, including preserved past-due rows beyond a shrunken
target.

### D4. Amounts: snapshot, override, unknown

`expected_amount_minor` is the generation snapshot of the
commitment default; `expected_amount_override` (per occurrence)
wins. Fixed recurring payments require a default; variable ones
may leave occurrences unknown. **Unknown is NULL, never zero**: it
appears in lists/forecasts flagged `needs_attention`, reserves
nothing, and marks the whole projection incomplete until estimated.

### D5. Funding accounts: snapshot + per-occurrence override, M11 gating

Each occurrence snapshots the commitment's default payment account
at generation and may carry an individual override (validated like
an M11 payment account: visible to the principal, asset type, not
archived, currency-matching, never the commitment itself). The
effective account identity/name is DTO-gated exactly like M11
linked payment accounts: a shared commitment funded from another
member's private account reveals neither its identity nor balance
to them, and their projection is explicitly incomplete. An
occurrence with no (or an archived/invisible) funding account is
`unassigned`/`invisible` in the forecast — never silently deducted
from an unrelated account. Commitment visibility is its own
shared/private scope (server-derived owner), independent of the
funding account's.

### D6. Reconciliation is explicit; actuals stay actual

The real payment is recorded through the existing transaction
workflow (online or via the offline outbox). Linking is an
explicit, revision-checked, idempotent action against a visible
non-voided money-out transaction (expense, or a negative transfer
leg so a card-payment commitment can reconcile its settlement
transfer) whose account matches the funding account (adopted as
override when unassigned — asset accounts only). Server-ranked
suggestions (account, amount, date proximity, description/category
affinity) only propose; ambiguous matches are never auto-linked.
Expected amount stays frozen; actual amount/date derive from the
linked transaction, so variance is shown without rewriting history.
Once linked, the reservation leaves the forecast (the expense
already moved the balance — no double count). Unlinking, and
voiding/editing-away the linked transaction (including transfer
voids), un-reconcile the occurrence and reopen a completed plan.

### D7. Unified forecast consumes M11, counts each obligation once

`GET /finance/forecast?from&to` (defaults: today → month end)
projects per visible asset account in deterministic due-date
order: running balance before/after each known obligation,
`covered | partial | uncovered`, per-account available/shortfall,
and a per-currency headline (`cash − known assigned obligations`).
Sources: upcoming commitment occurrences (overdue ones included —
still owed; non-overdue items before a future `from` excluded) and
M11 statement remainders (`amount_due − linked payments`, captured
payment account, scheduled date, settled statements excluded).
The same cash is never promised twice to two obligations sharing
an account. Unknown amounts don't consume balance but flip
`complete=false`; unassigned/invisible funding (including
statements on credit accounts the viewer cannot see, counted
without revealing amounts) likewise. Currencies are never summed
across. Forecasting never settles statements or moves money.
Modeling a credit-card payment as a commitment on top of the
statement obligation would double-count by construction — the
statement is already in the forecast; ADR 0017 remains the single
credit-card scheduler.

### D8. Offline posture mirrors M11 administration

Commitment/occurrence mutations are online-only server actions
(creation idempotent under `Idempotency-Key`; edits
revision-checked). Reads are read-mirrored into the principal's
OPFS working set (collections `…-commitments-v1`,
`…-commitment-occurrences-v1`; schema v3 → v4), so commitments stay
visible offline. The forecast is server-computed; offline the UI
shows the last synchronized forecast from its scoped cache,
labelled stale, and says so when none exists. Occurrence
generation is server-side on read, so a closed PWA reconciles on
next open — no cross-device safety is claimed from client locks.

## Consequences

- No bank integration, debit instruction, automatic transfer,
  income forecasting, interest or principal tracking (explicit
  non-goals). A future income-forecasting milestone can add inflow
  occurrences to the same projection boundary.
- M11 coverage (`StatementCoverage`) is unchanged: it answers the
  per-statement question from statement obligations only, while
  the M12 forecast is the unified household answer. They never
  sum into each other.
- Independent review (M12.7) fixed: reopen-on-void for completed
  plans, credit-account funding adoption, schedule-cancel revival,
  completion blocked by preserved past occurrences, transfer-leg
  linking, backdated-weekly truncation, and forecast window
  semantics — each with a regression test.
