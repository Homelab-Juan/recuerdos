# Phase 2 Finance Contract

## Phase

Phase 2 finance domain sharing contract.

## Scope

Finance-only shared contract work in `convex/finance`:

- `resolveVisibleEntities` for account-rooted finance sharing
- finance traversal utilities
- partitioned finance read projection adapter
- focused contract and traversal tests in `convex/tests/`
- implementation-state documentation updates

No frontend, no workout sharing, no group capability logic, and no resolver redesign.

## Completed

- Added `convex/finance/shareTraversal.ts` with a finance-specific traversal helper that:
  - starts only from a finance account root
  - traverses only reachable entities in the account -> transaction -> category -> plan -> loan path
  - enforces bounded depth
  - enforces bounded fanout
  - uses a visited-set style deduplication pass so repeated rows do not expand the projection
  - filters out unrelated or deleted rows before they enter the visible set
- Added `convex/finance/shareContract.ts` with a finance `DomainShareContract` factory that:
  - resolves visible finance entities from an active bilateral grant
  - returns no entities for inactive or revoked grants
  - adapts visible entities into a partitioned read projection grouped by owner
  - keeps attribution explicit so shared rows are never silently merged
- Added `convex/tests/finance.contract.test.ts` covering:
  - reachable-only guarantees
  - cycle/duplicate prevention
  - traversal depth and fanout bounds
  - unrelated entity exclusion
  - revocation behavior
  - owner attribution and partitioning in the read model
  - harness compatibility

## Traversal Strategy

- Root: the shared account document.
- First hop: transactions whose `accountId` matches the account root.
- Second hop: categories referenced by those transactions.
- Third hop: plans whose `categoryId` is among the reachable categories.
- Loan visibility: loans referenced by reachable loan-payment transactions.

The traversal never expands to unrelated accounts, never walks owner-wide collections, and never crosses into other domains.

## Safety Guarantees

- Traversal is reachable-only.
- Traversal is bounded in depth and fanout.
- Duplicate rows are de-duplicated before projection.
- Revoked or inactive grants yield no visible entities.
- Shared read projection stays partitioned by owner.
- Ownership remains explicit in every projected entity ref.

## Validated

- Read the architecture document and continuity docs before editing.
- Ran targeted diagnostics on the new finance contract files; no errors were reported.
- Ran `npm test -- convex/tests/finance.contract.test.ts`; the finance contract slice passed.
- Ran `npm run lint`; lint and domain-boundary checks passed.

## Risks

- The finance contract is currently a domain-level implementation only; there is still no Convex-backed production query that consumes it.
- Loan visibility is inferred from loan-payment transactions, which matches the current data model but keeps the contract coupled to transaction linkage semantics.
- Shared finance read projection is still a contract-level model, not a user-facing UI surface.

## Next

Wire the finance contract into the production finance visibility surface when that layer is introduced, then continue the remaining sharing phases without moving traversal into the shared resolver.
