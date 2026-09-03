# Recuerdos

Recuerdos is a local-first personal tracker built with Expo and React Native.

## Reasoning

Maximum rigor. Minimum words.

### CAVEMAN MODE

- Think deeply before acting.
- Use fragments instead of full sentences.
- No narration.
- No repetition.
- No restating the task.
- Evidence → inference → action.
- Inspect before modifying.
- Verify after every change.

Examples:

"Need to inspect repository structure first."
→ "inspect structure"

"Check whether other modules call this function."
→ "find callers"

Goal: reduce reasoning verbosity, never reduce correctness.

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
* Before changing code, inspect relevant code, git state, and existing patterns. Make the smallest design that satisfies the task.
* For non-trivial changes, record the plan in the relevant `docs/` note. Do not create process paperwork for routine changes.
* Implement the approved plan directly. Prefer existing patterns and keep the change set minimal.
* Verify with the cheapest relevant checks. Never claim completion without verification.
* If verification fails, fix localized failures directly. Re-plan only when the failure reveals a wrong assumption or architectural issue.
* Do not repeatedly rediscover repository context. Use existing docs, git diff, and verification output as state.

## Context & Delegation

* Start with `docs/INDEX.md`; follow only the relevant index/task/design/architecture docs. Do not read broad documentation by default.
* Treat `docs/` as persistent state: update the relevant existing note instead of repeating context in prompts.
* Keep delegated prompts minimal: **task + relevant files + approved plan + required context + latest failure/output**.
* Do not pass full conversation history, unrelated docs, or already-known repository context to subagents.
* Subagents return concise findings, decisions, changed files, and verification results; the orchestrator persists important state to `docs/`.
* Use subagents for focused investigation, design review, or implementation—not to rediscover the whole project.
* Escalate only when needed: localized failures -> fix directly; incorrect assumptions/architecture -> re-plan.

## Documentation

* Keep useful implementation notes in the relevant `docs/` area.
* Record meaningful architectural choices as ADRs in `docs/decisions/` and update its index.
* Update existing task or project notes when they are directly affected; do not create process paperwork for routine changes.
