# ADR 0007 — Server-authoritative privacy and authorization

- **Status:** Accepted (invariant; finance implementation in Milestones 5–6)
- **Normative detail:** `SECURITY_AND_PRIVACY.md`, `DOMAIN_MODEL.md` §§3–4

## Context

Two household members share some finances and keep other finances private
from each other. The defining risk (T-1/T-2) is any path — record,
aggregate, export, event, AI context, log line, error — disclosing a
private account, balance, record, or cross-visibility transfer linkage
to the other member. Client-side filtering cannot meet this bar: the
browser of member B is outside member A's trust boundary.

## Decision

1. **Visibility is derived server-side** from persisted account/scope and
   enforced in scoped SQL queries on **every** path (list/detail/search/
   aggregate/export/SSE/attachment/AI tools). Load-broad-then-redact is
   forbidden. Frontend hiding is presentation only.
2. **Transfers are two independently-visible legs** linked by an internal
   server-side link. A principal who sees one leg receives a DTO with
   **no counterpart fields** (account/transaction/group IDs, balance,
   metadata) — absence, not redaction. The shared leg itself remains a
   fully visible shared movement (agreed residual disclosure,
   SECURITY §4.1).
3. **Existence hiding:** unauthorized IDs return the same `404` as missing.
4. Aggregates/exports/AI contexts are computed inside the same
   projection; AI additionally requires per-scope consent for egress and
   never touches SQL (AI_ARCHITECTURE).
5. Revocation is effective immediately (membership check per request +
   session kill).

## Alternatives

- *Client-side filtering of a household-wide sync payload:* rejected — it
  ships private data to the other member's browser by design.
- *Encrypted-at-rest per-user data sharing:* cryptographic separation
  (per-member keys) is stronger against a compromised server/host, but
  adds key management/recovery unsolved at this scale and does not remove
  the need for server authorization of shared data. The documented
  residual risk (host compromise, SECURITY T-12) is accepted for v1;
  revisit if the threat model changes.
- *No private scope (everything shared):* contradicts the product requirement.

## Trade-offs and consequences

- (+) The privacy property is testable at the HTTP layer with two
  principals (TESTING_STRATEGY §2.1–2.3) and independent of client code.
- (−) Every new query path must consciously scope — enforced by review
  checklist and the two-principal tests, not by convention alone.
- (−) Cross-visibility transfer UX must teach the residual disclosure
  (amount/date of the shared leg) at creation time (DESIGN §4).
- (−) Single-leg DTOs lose transfer affordances for the other member
  (by design — there is nothing they may safely be offered).

## M8 addendum (2026-12-12)

Implemented and hardened in M8 (ADR 0010): the single-leg projection
presents the leg as a plain income/expense with no transfer
association fields (the generic "is a transfer" fact is not disclosed
to a single-leg viewer), transfer loads are household-scoped and
fail closed on malformed pairs, and household referential integrity
is enforced by composite FKs (migration 00004). Decision §2 above is
unchanged in substance; ADR 0010 D1–D2 govern the wire detail.
