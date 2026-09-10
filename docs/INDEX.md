# Recuerdos — Documentation Index

Start here. This index exists so any agent can orient in one read before touching the repo.

## Project overview

- [OVERVIEW.md](./OVERVIEW.md) — living architecture map and entry point.

## Architecture

Domain docs: [finance](./architecture/finance.md) · [fitness](./architecture/fitness.md) · [health](./architecture/health.md) · [hogar](./architecture/hogar.md) · [social](./architecture/social.md) · [sync](./architecture/sync.md)

Cross-cutting docs: [navigation](./architecture/cross-cutting/navigation.md) · [state-management](./architecture/cross-cutting/state-management.md) · [ui-components](./architecture/cross-cutting/ui-components.md) · [theming](./architecture/cross-cutting/theming.md) · [domain-coupling](./architecture/cross-cutting/domain-coupling.md)

Findings & options:

- [CRITICAL_FINDINGS.md](./architecture/CRITICAL_FINDINGS.md) — architecture audit phase 2 (data-loss / silent-inconsistency / boundary).
- [DECISION_OPTIONS.md](./architecture/DECISION_OPTIONS.md) — option catalog N1–N4, S-A…, U-A…, T-A…, C1–C3 with scope sizes.

## Audits (read-only, live app)

- [NAVIGATION_STRUCTURE_MAP.md](./architecture/cross-cutting/NAVIGATION_STRUCTURE_MAP.md) — real navigation tree walked with Playwright, URL vs state-only tabs, back/forward behavior.
- [ACCESSIBILITY_SUMMARY.md](./architecture/cross-cutting/ACCESSIBILITY_SUMMARY.md) — 69 findings, systemic patterns, nav↔a11y cross-reference.
- [ACCESSIBILITY_AUDIT_finance.md](./architecture/cross-cutting/ACCESSIBILITY_AUDIT_finance.md)
- [ACCESSIBILITY_AUDIT_fitness_health.md](./architecture/cross-cutting/ACCESSIBILITY_AUDIT_fitness_health.md)
- [ACCESSIBILITY_AUDIT_hogar_social.md](./architecture/cross-cutting/ACCESSIBILITY_AUDIT_hogar_social.md)
- [ACCESSIBILITY_AUDIT_home.md](./architecture/cross-cutting/ACCESSIBILITY_AUDIT_home.md)

## Tasks

- [web-opfs-persistence.md](./tasks/web-opfs-persistence.md) — **active**: persist the web SQLite DB in OPFS with a tested `:memory:` fallback; removes the full re-download on every web reload.
- [navigation-accessibility-handoff.md](./tasks/navigation-accessibility-handoff.md) — **current state + next steps. Read this before continuing navigation/accessibility work.**
- [navigation-accessibility-next-prompt.md](./tasks/navigation-accessibility-next-prompt.md) — ready-to-paste prompt for the next (planning) session.
- [critical-bugfixes-status.md](./tasks/critical-bugfixes-status.md) — regression baseline: 16 pre-existing test failures.
- [audit-architecture-kickoff.md](./tasks/audit-architecture-kickoff.md), [DUPLICATE_DETECTION_RESULTS.md](./tasks/DUPLICATE_DETECTION_RESULTS.md), [MIGRATION_PROPOSALS.md](./tasks/MIGRATION_PROPOSALS.md).

## Decisions

- [ADR 0001 — Tab state model: URL query params + one push per change](./decisions/0001-tab-state-model.md)
- [ADR 0002 — Persist the web SQLite database in OPFS with an in-memory fallback](./decisions/0002-web-opfs-persistence.md) — accepted 2026-09-10.
- [ADR 0003 — Bottom-tab navigation model: replace for top-level domains, push within a domain](./decisions/0003-bottom-tab-navigation-model.md) — accepted 2026-09-11.
