# Recuerdos — Agent Instructions

Local-first personal tracker (Expo + React Native). Juan (or a
human-in-the-loop LLM session) is the brain: scope, sequence, decide.
Agents execute, verify, report. Do not decide strategy on your own.

## Read first

- `docs/OVERVIEW.md` — entry point, links every domain doc.
- `docs/architecture/<domain>.md` — sync, finance, fitness, health,
  hogar, social.
- `docs/architecture/cross-cutting/*.md` — navigation, theming,
  ui-components, state-management, domain-coupling.
- `docs/architecture/DECISION_OPTIONS.md`,
  `docs/architecture/cross-cutting/NAVIGATION_ACCESSIBILITY_PLAN.md` —
  active decisions and status.
- `docs/decisions/000N-*.md` — ADRs. Write one before making an
  architecture choice silently in a commit.
- `docs/decisions/0004-ui-unification.md` — settled: NativeWind stays,
  Reusables for new web-only views. Do not re-litigate; implement
  `docs/tasks/ui-unification/` in README order.
- `docs/tasks/critical-bugfixes-status.md` — known baseline (16
  pre-existing test failures). Any NEW failure beyond this list stops
  the task.

Read only what's relevant to the task at hand. Don't re-derive what a
doc already states.

## Rules (non-negotiable)

1. Run tests for real. Write a failing test first when fixing a bug,
   confirm it fails, fix minimally, confirm it passes. Static reasoning
   ("this should work") is not verification.
2. After any change: run the full suite, diff against the known
   baseline. Any new failure stops the task — fix or revert before
   continuing. Don't build on top of a broken gate.
3. Branches: never merged, never pushed by an agent unless a human
   says so. One branch per initiative, one commit per concern, clean
   history.
4. Schema/migration changes are proposals, not actions. If a change
   could conflict with or delete real data: write the proposal (impact,
   backfill plan, rollback), stop, wait for explicit sign-off. Never
   execute against real data without it.
5. Every change cites the specific finding, requirement, or doc section
   driving it. "While I'm here" edits outside that citation are out of
   scope — flag them, don't do them.
6. "Redesign X" / "unify Y" / "rewrite Z" → write a decision document
   first: current state, real options with trade-offs, no
   recommendation baked in. Implementation starts only once the human
   has picked an option — then ships in small, independently-shippable,
   domain-or-concern-sized batches, each with its own regression gate.
   Never one undifferentiated rewrite.
7. Accessibility floor: WCAG 2.1 AA, zero axe violations on `/`,
   `/ai`, `/diary`, `/finance`, `/workouts`, `/health`, `/settings/user`,
   `/settings/ai`, `/finance/budget`, `/finance/recurrentes`. Check before and
   after any UI-touching change — never regress this.
8. Playwright MCP is one shared authenticated session. Never clear its
   storage/profile. If it reports "already in use," kill the stale
   process and remove `.playwright-mcp/profile/SingletonLock` only.
9. Never target prod (`mild-echidna-341`) for anything, including
   read-only diagnostics. Dev is `joyous-goldfinch-620`.
10. Do not weaken validation, ownership checks, typing, or persistence
    guarantees to make a task easier.
11. A task is done only when: the behavior is implemented, architecture
    stays intact, tests were actually run and are green (or failures
    are explicitly reported), docs are updated if the change invalidated
    them, and the diff contains only intentional changes. Never claim
    success without having run the verification.

## Workflow: Inspect → Plan → Implement → Verify

**Inspect** — `git status` first. Read only the relevant docs. For
non-trivial changes, use CodeGraph before reading source. Check blast
radius before touching shared code. Don't edit while still learning the
architecture.

**Plan** — smallest design that satisfies the task. Preserve existing
architecture unless the task requires changing it. If the request
conflicts with existing architecture, stop and resolve that conflict
first, not in code.

**Implement** — follow existing patterns. No opportunistic refactors,
no stylistic rewrites of working code, stay inside the architectural
boundary the plan set.

**Verify** — cheapest checks first, then broader ones as the change
warrants. Localized failure → fix directly. Wrong assumption →
re-plan. Architectural problem → stop and re-plan. Re-check the final
diff and `git status` before reporting.

## Codebase navigation (CodeGraph MCP)

Use it before source reads for anything non-trivial: symbol
definitions, callers/callees, import graphs, the
UI→hook→repository→SQLite path, blast radius, related tests,
cross-domain dependencies.

- Simple, isolated change → read the file directly, skip CodeGraph.
- Query with exact symbols, not generic terms. Good:
  `transactionRepository.update applyTransactionTriggers`. Bad:
  `onSubmit create update`, `how does finance work`.
- CodeGraph is navigation evidence, not ground truth — if it disagrees
  with current source, trust the source.
- Don't re-run a query for a path already established this session.

## Architecture

```
app/routes → domains → hooks/domain services → repositories → SQLite
convex/    → authentication / authorization / sync / backend behavior
```

- SQLite is the local source of truth; the UI renders and writes
  locally without waiting for auth, network, or sync.
- Repositories own local persistence and must not import from
  `convex/`.
- Screens/routes orchestrate; domain behavior lives in `domains/`;
  reusable UI in `shared/`; backend behavior in `convex/`. UI
  components hold no persistence logic. Don't bypass repositories to
  make a feature work.
- For persistence changes, trace: caller → hook → repository → SQLite
  → triggers/derived data → related repositories → tests. Preserve
  idempotency and consistency guarantees. A successful write doesn't
  mean derived state (balances, summaries, allocations) is correct —
  verify it explicitly.
- Use `useTheme()` and existing tokens; never hardcode a color a token
  already covers. Prefer existing components/hooks/repositories/
  patterns over new abstractions. User-facing strings go in both
  `i18n/es.ts` and `i18n/en.ts`. Preserve existing interaction patterns
  unless the task explicitly changes UX. Code, identifiers, and docs
  stay in English.
- Convex changes: check ownership/auth and indexed, bounded reads, run
  `npx convex codegen`, verify, never target prod.
- Social is an unsynced domain by design (server-authoritative identity
  graph: no SQLite tables, no repositories, no `enqueueWrite`/`TABLE_MAP`
  entries — see `docs/architecture/social.md` §6 Q7); do not "fix" it
  into the local-first path.

## Testing

- Two deployments: dev (`joyous-goldfinch-620`), prod
  (`mild-echidna-341`). Never target prod, not even read-only.
- Dev-only test login (`e2e-dev@recuerdos.local`, a real
  Convex-verified session): the server enables the Password provider
  only when `AUTH_DEV_TEST_LOGIN_ENABLED=1` (dev only). The client path
  is gated behind build-time `__DEV__` plus a `metro.config.js` prod
  stub — absent from prod bundles. `scripts/axe-check.mjs` uses it
  automatically; no manual OAuth step needed for a11y runs.
- Playwright (`@playwright/test`) runs against Expo web
  (`localhost:8081`, auto-started by `playwright.config.ts`), using the
  real installed Chrome (`channel: 'chrome'`) with an isolated profile
  per run — personal Chrome data is never touched. Specs:
  `tests/*.spec.ts`; login setup: `tests/*.setup.ts`. `npm run
  test:e2e` (full run) / `npm run test:e2e:setup` (headed, manual
  login only).
- When waiting for login: wait for the return to the app (same origin,
  outside `/auth/*`) — waiting for merely "away from /auth/signin"
  false-passes on the redirect *to* the provider.
- Deeper history for the auth/a11y test infra:
  `docs/tasks/ui-unification/axe-check-dev-login-handoff.md`,
  `docs/tasks/ui-unification/14-fix-screen-scrollable-region-focusable.md`.

## Long-running / unsupervised sessions

Any task expected to run unattended for many hours or many turns
(overnight batches, multi-wave orchestration) maintains one state
file — `docs/tasks/<initiative>/STATE.md` — updated after every
completed step. Never rely on conversation history surviving context
compaction. STATE.md always holds: what's done (with commit hashes),
what's in progress right now and exactly where it left off, what's
next in order, anything blocked and why, and the single next action —
concrete enough that a fresh session with zero history could resume
from this file plus the relevant task doc alone. Commit STATE.md's
update immediately after finishing a step, before starting the next.
If a resumed session finds STATE.md's "in progress" step doesn't match
git reality, trust git and correct the file first.

## Skills

Reusable, repo-specific methodology lives in
`.opencode/skills/<name>/SKILL.md` (auto-discovered). Before writing ad
hoc instructions for a recurring kind of work (an audit, a check, a
review), check whether a skill for it exists; if it'll recur, write it
as a skill instead of a one-off prompt.

## Delegation & git

- Subagent prompts carry only: task + relevant files/symbols + approved
  plan + required context + latest failure/output. No full conversation
  history, no docs the subagent doesn't need. Don't use subagents to
  rediscover the whole project.
- Subagents report concisely: findings, decisions, changed files,
  verification results. Escalate — localized failure → fix directly;
  wrong assumption → re-plan; architectural conflict → re-plan.
- The orchestrator, not subagents, persists durable state to `docs/`.
- One focused commit per concern; never mix unrelated refactors with
  feature work. Review `git diff` and check untracked/generated files
  before declaring done. Never commit unverified or broken work.

## Documentation

Update the relevant existing note instead of creating a new one.
Record real architecture choices as ADRs and update the ADR index.
Documentation describes current reality, not intended or obsolete
behavior. Don't write docs for routine implementation work.

## Final response

Report only: what changed, key decisions, verification performed,
remaining issues. No narration, no repetition, no implementation diary.
