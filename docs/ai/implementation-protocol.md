# Implementation Protocol

This protocol governs all implementation work for the recuerdos social and sharing architecture. It is subordinate to [docs/architecture/social_sharing.md](../architecture/social_sharing.md) and must never be used to relax or reinterpret that document.

## Coding Session Rules

1. Start from the architecture document and the current-state document before making changes.
2. Preserve architectural continuity. Do not reframe a missing feature as if it already exists.
3. Treat implementation work as additive unless the architecture document explicitly requires a replacement.
4. If live code conflicts with the architecture document, stop, record the conflict, explain the risk, and propose remediation before changing direction.
5. Keep changes scoped to the smallest set of files needed to satisfy the approved step.

## Architectural Boundaries

1. Route files stay thin and orchestration-only.
2. Domain logic stays in the owning domain layer.
3. Shared UI stays domain-agnostic.
4. Social graph logic, grant policy, access resolution, and domain contract traversal must remain separate concerns.
5. Ownership must always be explicit; it may never be inferred from grant authorship.
6. Entity roots must use raw Convex document ID strings with no transformation.

## Forbidden Implementation Patterns

1. Do not retrofit sharing into owner-only queries with optional flags.
2. Do not inline canonical friend pair ordering.
3. Do not infer ownership from granter identity.
4. Do not expand access by traversing domain entities inside the resolver.
5. Do not reactivate revoked grant rows.
6. Do not use group creator metadata as an access source of truth.
7. Do not add feed-shaped or notification-fanout behavior to this architecture.

## Validation Requirements

1. Validate every new rule against [docs/architecture/social_sharing.md](../architecture/social_sharing.md).
2. Confirm the current-state document stays accurate after every implementation step.
3. Verify invariant coverage before finalizing a session.
4. Prefer explicit checks, tests, or documented proofs over implied behavior.
5. If a change touches social graph, grants, resolver behavior, or domain contracts, add a matching note to the progress log.

## Session Finalization Requirements

1. Update [docs/implementation/current-state.md](../implementation/current-state.md) when the implementation state changes.
2. Update [docs/implementation/invariant-checklist.md](../implementation/invariant-checklist.md) when a new invariant is introduced or an existing one is refined.
3. Append a phase summary under [docs/implementation/progress/](../implementation/progress/README.md) for every finished implementation step.
4. Record unresolved risks instead of hiding them behind optimistic wording.
5. End the session only when the implemented state, the documentation, and the architecture document are aligned.

## Continuity Rules Across Fresh Sessions

1. Read the architecture document first.
2. Read the current-state document second.
3. Check the invariant checklist before touching code.
4. Resume from the latest phase summary in the progress log.
5. Never assume prior conversational context is still valid unless it is written in one of these docs.
6. If the next task depends on an unresolved risk, surface the dependency before starting work.
