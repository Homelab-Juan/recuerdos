# Navigation + Accessibility — Audit Handoff & Next Steps

Status snapshot for a fresh agent session. Everything below is compacted from the audit run of 2026-09-10 (commit `51ca1d42`). Read this together with the audit docs linked from [docs/INDEX.md](../INDEX.md) before starting any navigation/accessibility work.

## TL;DR

- A read-only audit of navigation and accessibility is **complete**. Six docs were produced (4 domain audits + 1 nav map + 1 synthesis). Nothing in the app was modified.
- **Next step is a planning-only session** (prompt ready in [navigation-accessibility-next-prompt.md](./navigation-accessibility-next-prompt.md)): turn the 69 findings + nav map into a scoped, phased `docs/architecture/cross-cutting/NAVIGATION_ACCESSIBILITY_PLAN.md`, with decisions for Juan. No code until those decisions are approved.
- N4 ("deep-linkable nested routes for swipe-tab domains") is the largest piece and Juan's stated #1 pain. It must NOT be bundled with a full navigation redesign; scope it as its own cycle with the systemic accessibility fixes that share its root cause.
- Work in **orchestrator fashion**: Inspect → Plan → Implement → Verify, docs-first, subagents for disjoint workstreams, hard regression gates.

## Deliverables from the audit (all under `docs/architecture/cross-cutting/`)

| File | Content |
| --- | --- |
| `NAVIGATION_STRUCTURE_MAP.md` | Mermaid tree of the real app: bottom tabs, domain sub-tabs, nested tabs, view switchers; [URL] vs [state] per control; back/forward/reload behavior; N4 correction; observed crashes. |
| `ACCESSIBILITY_SUMMARY.md` | 69 findings totals, systemic S1–S6, one-offs, and the nav↔a11y same-root-cause table. |
| `ACCESSIBILITY_AUDIT_finance.md` | 20 findings (1C/12S/7M/0m). Includes the only reproducing navigation crash. |
| `ACCESSIBILITY_AUDIT_fitness_health.md` | 15 findings (1C/10S/3M/1m). Includes unlabeled form controls. |
| `ACCESSIBILITY_AUDIT_hogar_social.md` | 12 findings (1C/8S/2M/1m). Social hub unreachable (Convex error). |
| `ACCESSIBILITY_AUDIT_home.md` | 22 findings (1C/9S/6M/6m). Home + shell + Settings, both themes scanned. |

Also created for navigation: [docs/INDEX.md](../INDEX.md) (was missing; AGENTS.md expects it).

## Findings in one screen

Totals: **69** — Critical 4 · Serious 39 · Moderate 18 · Minor 8. By POUR: Perceivable 13, Operable 23, Understandable 11, Robust 22.

Systemic (present in 3+ domains):

| ID | Pattern | Domains |
| --- | --- | --- |
| S1 | Theme-token contrast fails in both themes (`#7a6f65` 4.37/4.25/4.11; `#6b8e6b` 3.29; `#a89880` 2.51; Serene `#5f7a76` 4.21/4.08). | all 4 |
| S2 | Role-less `div[tabindex=0]` Pressables; `aria-label` ignored (`aria-prohibited-attr`). | all 4 |
| S3 | Navigation/selection state not programmatic: no `aria-selected`/`tabpanel`, bottom tab only `disabled`, selection color-only. **Same root cause as URL-less state-only tabs.** | all 4 |
| S4 | Unnamed icon-only controls, incl. the shared header avatar (48×40, role-less). | all 4 |
| S5 | Shell gaps: empty `<title>`, `lang="en"` over Spanish, no headings/landmarks/skip link. | all 4 |
| S6 | Small targets (24×22 month nav, 30×30 back link, 26×26 info buttons, etc.). | all 4 |

Multi-domain (2 each): error/toast layer unusable by AT; focus not managed on route change; grids/calendars without table semantics or keyboard cell navigation; unlabeled form inputs.

## Navigation facts (from the live walk)

- Real URL routes: `/`, `/finance`, `/finance/budget`, `/finance/wealth`, `/finance/recurrentes`, `/finance/configuration`, `/finance/accounts`, `/finance/categories`, `/finance/stores`, `/finance/loans/[id]`, `/workouts`, `/health`, `/hogar`, `/social`, `/settings/user`. Deep links load on fresh entry.
- State-only (no URL, no history entry, resets on reload): finance inner Resumen/Movimientos; budget inner Presupuesto/Configuración; wealth inner Resumen/Configuración; budget view modes (bubble/list/table/funding); recurrentes Previsión anual + annual grid; workouts Entreno/Rutinas; health Resumen/Historial/Configuración; settings General/Modelos de IA.
- Bottom tabs and finance chips use history **replace** (Back does not walk the tab chain); secondary screens use `push` inconsistently.
- Observed problems: `/finance/categories` crash (React "Maximum update depth exceeded", blank page; reproduced from accounts → Cuentas chip); `/social` errors (`social/friendships:listFriends` — "ran multiple paginated queries").
- N4 verdict: confirmed for health/workouts/settings; **sharpened** — finance's inner tabs and view modes are state-only too, so the deep-link gap is cross-cutting.

## Environment & tooling (how to resume)

- App: Expo web dev server at `http://localhost:8081` (start with `npx expo start --web --port 8081` if down).
- **Web has no local persistence yet**: every reload re-downloads from Convex. Always wait for real content (e.g. body text contains `€`, `kg`, `calor`) before interacting; prefer in-page navigation over reloads.
- Playwright MCP is configured in `opencode.json` and is the ONLY logged-in browser session (profile `.playwright-mcp/profile`). Never clear its storage and never launch a separate browser expecting auth.
- Because the MCP browser is a single shared instance, **audit/verification subagents must run sequentially**, not in parallel. Parallel subagents are only safe for disjoint file edits with no browser use.
- axe-core 4.13.0 is available at `node_modules/axe-core/axe.min.js` and `@axe-core/playwright` is a devDependency (tooling only, added by the audit).
- Audit skill file `/mnt/skills/plugins/design:accessibility-review/SKILL.md` is unreadable on this machine (`drw-r--r-- root:root`, no execute bit). Use the POUR + WCAG-criterion + severity format already used in the audit docs.

## Process rules for the next agent

1. **Orchestrator fashion**: Inspect → Plan → Implement → Verify. Start from `docs/INDEX.md`; follow only relevant docs. For non-trivial work, use CodeGraph before broad grep/read, and record the plan in `docs/` before coding.
2. **Documentation-first**: the plan is a doc (plus ADRs in `docs/decisions/`, creating the dir on first use and updating the ADR index). Keep user-facing strings in both `i18n/es.ts` and `i18n/en.ts`. Keep code/identifiers/docs in English.
3. **Scope discipline**: every work item must cite a concrete finding ID or nav-map observation. No "while we're here" changes, no full redesign, no external framework adoption. If a file wasn't cited, stop and question scope.
4. **Regression gate**: full test suite after each step. Known baseline: **16 pre-existing failures** in [critical-bugfixes-status.md](./critical-bugfixes-status.md). Any NEW failure stops the batch; fix or revert before continuing, and document it.
5. **Git**: work on a new focused branch; NEVER merge, NEVER push. One commit per concern, focused. Never commit secrets. Do not touch the pending `fix/migration-proposals-batch-2` branch or its two schema migrations.
6. **Out of scope for the upcoming N4 cycle**: N1/N2, T-A/T-B/T-D, U-A/U-C, S-B/S-C, C1/C2, the silent-inconsistency/boundary items in `CRITICAL_FINDINGS.md`, and schema migrations. N4 itself is its own large cycle — do not fold it into a broader redesign.
7. **Verification honesty**: no completion claims without tests/checks; list pass counts; state blockers and regressions explicitly.

## Current state (2026-09-10, post-implementation)

- Branch `a11y/batch-1-tab-semantics`: Batch 1 (tabs/ARIA/focus + verbs), Batch 2 (deep-link health/workouts/settings via `?tab=`), lanes C1/C2/C3/C4/C5/D2 and Batch 3 (finance `?tab=`/`?view=` + crash fix) are implemented, committed and verified; never merged/pushed. Plan §10 records status; `docs/decisions/0001-tab-state-model.md` records Q1/Q2 (both option A). The pre-merge checkpoint's bottom-tab DOM-growth finding (§10.1) is fixed by `docs/decisions/0003-bottom-tab-navigation-model.md` / §10.2: top-level domains use `router.replace`, inner `?tab=`/`?view=` keep `push`, FinanceShell unchanged.
- Verified: `tsc` 0 errors; `lint` 0 errors (2 pre-existing warnings); `npm test` 16 pre-existing failures (enumerated in [critical-bugfixes-status.md](./critical-bugfixes-status.md)), no new; MCP walk confirmed Batch 3 deep links, reload/Back/Forward, one push per change, `aria-selected`/`tabpanel`, and the `/finance/accounts` → Cuentas crash fix. Axe is zero on the baseline URLs plus the new finance states, except two pre-existing out-of-scope states: the budget bubble canvas with rendered data (bubble palette contrast) and `/workouts?tab=routines` (unlabeled routine inputs). The ADR 0003 fix re-verified all of this plus flat DOM/heap across 5 tab cycles (§10.2); e2e specs 2 passed. Note: the suite's `setup` project does not load the saved auth state, so `npm run test:e2e` still demands a manual OAuth login once the stored session expires (pre-existing; fix separately).
- Next: **D1** grids/calendar and **D3** keyboard reorder; **C6** target sizes is advisory.
- Ready-to-paste orchestrator prompt for Batch 3: [navigation-accessibility-next-prompt.md](./navigation-accessibility-next-prompt.md) (historical; Batch 3 is done).

## Repo state as left by the audit (historical, commit `51ca1d42`)

Historical snapshot; the audit docs were later committed in `b22d8891` and the remediation is on the branch above.

- The audit added `docs/INDEX.md`, the nav map, the four `ACCESSIBILITY_AUDIT_*.md`, `ACCESSIBILITY_SUMMARY.md`, this handoff and the next-prompt pair. `@axe-core/playwright` was added as a devDependency (tooling only). No app code was modified by the audit.
- The MCP browser was left on `/` with the app authenticated (single session; never clear its storage).

## Known uncertainties / flags

- Findings come from axe + DOM/AX-tree inspection, not real screen readers; native iOS/Android accessibility was not audited; 200% zoom used a CSS-zoom proxy.
- `/social` functional content could not be audited (Convex `listFriends` error); `/finance/categories` crash reproduced only via in-app navigation from accounts → Cuentas chip.
- The 16-failure test baseline is assumed stable from `critical-bugfixes-status.md`; re-confirm it before the first implementation gate.
