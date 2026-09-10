# Recuerdos

Recuerdos is a local-first personal tracker built with Expo and React Native.

## Reasoning

Default: rigorous, concise reasoning.

For tasks requiring substantial investigation, long tool chains, codebase exploration, or extended implementation, activate the **Caveman** skill.

Caveman is a reasoning-compression mode, not a reduced-reasoning mode.

When active:

* preserve reasoning depth
* minimize linguistic overhead
* prefer fragments over prose
* preserve exact technical information
* eliminate narration and repetition
* use evidence → inference → action
* stop exploration when evidence is sufficient
* never trade correctness for token savings

**Core principle:**

**Small mouth. Full brain.**

## Engineering Rules

* SQLite on the device is the source of truth. The UI must render and write locally without waiting for auth, network, or sync.
* Keep the dependency chain `screen -> hook -> repository -> SQLite`.
* Repositories must not import from `convex/`.
* Keep routes thin, domain behavior in `domains/`, reusable UI in `shared/`, and backend behavior in `convex/`.
* Put user-facing strings in both `i18n/es.ts` and `i18n/en.ts`.
* Use `useTheme()` and the existing theme tokens for UI.
* Prefer existing components, hooks, repositories, utilities, and patterns over introducing new abstractions.
* Keep changes minimal and localized.
* Do not introduce dependencies unless clearly justified.
* Enforce authentication and ownership in Convex mutations and use indexed, bounded reads.
* Keep code, identifiers, and documentation in English.
* When changing Convex code, run `npx convex codegen`.
* Never target production unless explicitly requested.
* Do not weaken validation, ownership checks, typing, or persistence guarantees to make a task easier.

## Agent Workflow

Work in this order:

**Inspect → Plan → Implement → Verify**

### Inspect

Before changing code:

1. Check `git status` and relevant recent changes.
2. Start with `docs/INDEX.md`.
3. Follow only the relevant documentation.
4. For non-trivial changes, use CodeGraph to establish the relevant code path.
5. Read the specific source needed to confirm behavior.
6. Identify existing patterns and tests.
7. Check the blast radius before modifying shared code.

Do not modify code while still discovering basic architecture.

### Plan

* Make the smallest design that satisfies the task.
* Preserve existing architecture unless the task explicitly requires architectural change.
* For non-trivial changes, record the plan in the relevant existing `docs/` note.
* Do not create process paperwork for routine changes.
* Identify relevant verification before implementation.
* If the requested change conflicts with existing architecture, stop and resolve the architectural conflict before coding.

### Implement

* Implement the approved plan directly.
* Prefer existing patterns.
* Keep the change set minimal.
* Do not opportunistically refactor unrelated code.
* Do not rewrite working code merely for stylistic preference.
* Keep changes within the intended architectural boundary.
* Update documentation when implementation changes invalidate existing documented behavior.

### Verify

* Run the cheapest relevant checks first.
* Then run broader checks when the change warrants them.
* Verify behavior, types, lint, tests, and generated artifacts as applicable.
* Never claim completion without verification.
* If verification fails:

  * localized failure → fix directly
  * wrong assumption → re-plan
  * architectural problem → stop and re-plan
* Re-check the final diff and `git status`.

## Codebase Navigation

Use the **CodeGraph MCP** as the primary tool for structural codebase navigation and relationship discovery for non-trivial tasks.

Use CodeGraph to discover:

* symbol definitions and implementations
* callers and callees
* import/reference relationships
* UI → hook → repository → SQLite paths
* dependency and blast radius before modifying shared code
* related tests
* cross-domain dependencies
* architectural boundaries
* persistence paths
* affected consumers of shared symbols

### Navigation Rules

* Simple, isolated change → inspect the relevant file directly.
* Non-trivial change → CodeGraph first, then targeted source reads.
* Shared/core change → CodeGraph blast radius first, then inspect callers and tests.
* Unknown code path → CodeGraph before broad repository searching.
* Do not use broad `grep`, `find`, or indiscriminate file reads when CodeGraph can establish the structure more efficiently.
* Use direct source reads to confirm important implementation details after graph discovery.

### Exploration Strategy

Explore incrementally:

1. Find the relevant entry point.
2. Follow the call path.
3. Identify the domain/business-logic boundary.
4. Identify the persistence boundary.
5. Identify affected callers.
6. Identify relevant tests.
7. Read only the source required to confirm the findings.

Do not repeatedly rediscover a path that has already been established.

### CodeGraph Query Quality

Prefer exact symbols and concrete concepts.

Good:

`useTransactionForm onSubmit transactionRepository.create`

`transactionRepository.update applyTransactionTriggers`

`FinanceTransactionEditorModal useTransactionForm`

`wealthRepository.replaceAllocations enqueueWrite`

`useTransactions transactionRepository delete`

Bad:

`onSubmit create update`

`data flow`

`how does finance work`

Avoid generic terms such as:

* `onSubmit`
* `create`
* `update`
* `handle`
* `data`
* `state`

unless they are anchored to a specific domain symbol, operation, or file.

Prefer:

`<specific entry symbol> <specific operation> <specific dependency/boundary>`

### CodeGraph Trust Model

* Treat CodeGraph as structural navigation evidence, not architectural truth.
* Confirm important behavior against current source before modifying code.
* If CodeGraph and source disagree, trust the current source.
* If a result is incomplete, run a focused follow-up query rather than repeating a broad exploration.
* If a result contains unrelated generic symbols, narrow the query with exact symbol names or paths.
* Do not assume that a graph edge proves runtime behavior when dynamic dispatch, hooks, callbacks, dependency injection, or framework behavior is involved.
* Prefer current source and tests when determining actual behavior.

### Token Efficiency

The objective is:

**minimum exploration tokens + maximum architectural certainty**

Do not make unnecessary CodeGraph calls.

Do not make unnecessary source reads.

Do not repeatedly ask the model to rediscover:

* repository structure
* documented architecture
* already-established call paths
* previous investigation results
* known design decisions

Persist durable findings in `docs/` when they matter beyond the current task.

## Context & Delegation

* Start with `docs/INDEX.md`; follow only the relevant index/task/design/architecture docs.

* Treat `docs/` as persistent project state.

* Update the relevant existing note instead of repeating context in prompts.

* Do not read broad documentation by default.

* Do not pass full conversation history to subagents.

* Do not pass unrelated documentation or already-known repository context to subagents.

* Keep delegated prompts minimal:

  **task + relevant files/symbols + approved plan + required context + latest failure/output**

* Use subagents for:

  * focused investigation
  * design review
  * implementation
  * verification

* Do not use subagents to rediscover the whole project.

* Subagents must return concise:

  * findings
  * decisions
  * changed files
  * verification results

* The orchestrator persists important durable state to `docs/`.

* Escalate only when needed:

  * localized failure → fix directly
  * incorrect assumption → re-plan
  * architectural conflict → re-plan

## Documentation

* Keep useful implementation notes in the relevant `docs/` area.
* Prefer updating an existing task/design note over creating a new document.
* Record meaningful architectural choices as ADRs in `docs/decisions/`.
* Update the ADR index when adding an ADR.
* Update existing task or project notes when directly affected.
* Do not create documentation solely to describe routine implementation work.
* Documentation must describe current reality, not intended or obsolete behavior.
* Keep documentation concise and actionable.

## Architecture Boundaries

Maintain this dependency direction:

```text
app/routes
    ↓
domains
    ↓
hooks / domain services
    ↓
repositories
    ↓
SQLite
```

Backend:

```text
convex/
    ↓
authentication / authorization / sync / backend behavior
```

Rules:

* UI components must not contain persistence logic.
* Screens/routes should orchestrate, not implement domain behavior.
* Hooks may coordinate UI state and domain operations.
* Repositories own local persistence.
* Repositories must not depend on `convex/`.
* SQLite remains the local source of truth.
* Network/authentication must not block local rendering or local writes.
* Do not bypass repositories merely to make a feature work.

## Database & Persistence

* Treat the local SQLite schema and repository layer as critical infrastructure.
* Inspect repository behavior before changing persistence code.
* For persistence changes, trace:

  * caller
  * hook/domain logic
  * repository
  * SQLite operation
  * triggers/derived data
  * related repositories
  * tests
* Check whether writes are queued, transactional, synchronous, asynchronous, or trigger-driven before changing them.
* Preserve idempotency and consistency guarantees.
* Consider partial-failure behavior when multiple persistence operations occur during one user action.
* Do not assume that a successful repository call means every related derived-data operation succeeded.
* Verify affected balances, summaries, allocations, or other derived state when applicable.

## UI

* Use existing UI primitives and patterns.
* Use `useTheme()` and existing theme tokens.
* Do not introduce hard-coded colors when an existing theme token exists.
* Keep screens thin.
* Keep domain-specific behavior in `domains/`.
* Keep reusable UI in `shared/`.
* Keep user-facing strings in both Spanish and English translation files.
* Preserve existing interaction patterns unless the task explicitly changes UX.

## Convex

When modifying Convex:

1. Inspect the relevant schema/functions/indexes.
2. Check ownership/authentication behavior.
3. Check query bounds and indexes.
4. Run:

```bash
npx convex codegen
```

5. Run relevant verification.
6. Never target production unless explicitly requested.

## E2E Testing (Playwright)

* Playwright (`@playwright/test`) is installed. Web E2E runs against Expo web (`http://localhost:8081`, auto-started by `playwright.config.ts`).
* Tests use the installed Google Chrome (`channel: 'chrome'`), never the bundled Chromium. Each run gets an isolated browser profile; personal Chrome data is never touched.
* Specs live in `tests/*.spec.ts`; the login setup lives in `tests/*.setup.ts`. Vitest (`*.test.ts`) and Playwright (`*.spec.ts`/`*.setup.ts`) do not overlap.
* Scripts: `npm run test:e2e` (runs setup, then specs) and `npm run test:e2e:setup` (headed, manual login only).
* Sign-in is OAuth-only (GitHub/Google via Convex Auth) and cannot be scripted. The setup project saves the session to `playwright/.auth/user.json` (gitignored). It skips the manual step while the saved session is still valid; delete that file to force re-login.
* When waiting for login in Playwright, wait for the return to the app (same origin, outside `/auth/*`). Waiting for merely "away from `/auth/signin`" false-passes on the redirect *to* the provider.
* A Playwright MCP server is configured in `opencode.json` (`--browser=chrome`, profile in gitignored `.playwright-mcp/profile`). Restart opencode after changing it.

## Git

* Check git state before starting.
* Do not overwrite unrelated user changes.
* Keep commits focused.
* Do not mix unrelated refactors with feature work.
* Review `git diff` before declaring completion.
* Verify generated/untracked files before finishing.
* If the project workflow requires one commit per completed task, create the commit after verification.
* Never commit broken or unverified work.

## Completion Criteria

A task is complete only when:

* the requested behavior is implemented
* architecture remains intact
* relevant callers were considered
* relevant tests/checks were run
* failures were resolved or explicitly reported
* documentation was updated when necessary
* the final diff contains only intentional changes
* git state is understood
* no unsupported claim of success is made

### Final Response

Report only:

* what changed
* important decisions
* verification performed
* remaining issues, if any

No long narration.

No repetition.

No unnecessary implementation diary.
