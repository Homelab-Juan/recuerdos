# Recuerdos

Recuerdos is a local-first personal tracker built with Expo and React Native.

## Engineering Rules

* SQLite on the device is the source of truth. The UI must render and write locally without waiting for auth, network, or sync.
* Keep the dependency chain `screen -> hook -> repository -> SQLite`. Repositories must not import from `convex/`.
* Put user-facing strings in both `i18n/es.ts` and `i18n/en.ts`.
* Use `useTheme()` and the existing theme tokens for UI.
* Keep routes thin, domain behavior in `domains/`, reusable UI in `shared/`, and backend behavior in `convex/`.
* Enforce authentication and ownership in Convex mutations and use indexed, bounded reads.
* Keep code, identifiers, and documentation in English.
* When changing Convex code, run `npx convex codegen` and do not target production unless explicitly requested.

## Agent Workflow

* Work in this order: **Inspect -> Plan -> Implement -> Verify**.
* Before changing code, inspect the relevant code, git state, and existing patterns. Make the smallest design that satisfies the task.
* For non-trivial changes, record the plan in the relevant `docs/` note. Do not create process paperwork for routine changes.
* Implement the approved plan directly. Prefer existing patterns and keep the change set minimal.
* Verify with the cheapest relevant checks. Never claim completion without verification.
* If verification fails, fix localized failures directly. Re-plan only when the failure reveals a wrong assumption or architectural issue.
* Do not repeatedly rediscover repository context. Use existing `docs/` notes, git diff, and verification output as state.
* When delegating work, pass only the task, relevant files, approved plan, and necessary verification output.

## Documentation

* Keep useful implementation notes in the relevant `docs/` area.
* Record meaningful architectural choices as ADRs in `docs/decisions/` and update its index.
* Update existing task or project notes when they are directly affected; do not create process paperwork for routine changes.
