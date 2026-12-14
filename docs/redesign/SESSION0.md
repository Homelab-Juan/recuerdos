# Session 0: execute with these decisions (build mode)

Save as `docs/redesign/SESSION0.md`. Execute Session 0 from `docs/redesign/PROMPT.md` now. The decisions below resolve the open items from your plan. They are binding for every later session. Write them verbatim to `docs/redesign/DECISIONS.md` and reference that file from README.md and from every task that touches them.

## Decisions

**D1. Router.** Hand-rolled History-API router over the static registry, no new dependency. One module (e.g. `web/src/shell/router.ts`) exposing `useRoute()`, `navigate()` and an `AppLink` component, with unit tests. It must handle popstate, scroll reset, and focus management (on every route change, move focus to the page `<h1>` with `tabIndex={-1}` and announce through an aria-live region). Preserve the `/invite/:token` special case before registry matching. `/` redirects to the last-used domain summary using the existing offline last-mode hints, else `/finance/summary`. Unknown paths redirect to the default summary. Routes stay param-free: detail views (a measurement, an account, a transaction edit) open as sheets, not routes. Revisit react-router only if a future route needs params.

**D2. Fonts.** System font stack, per DESIGN.md §3. No webfont, no new dependency. Define it once as a token (`--font-sans`) so Inter self-hosted via `@fontsource-variable/inter` can be swapped in later with a one-line change. Use `font-variant-numeric: tabular-nums` for money and metrics. The spec's "Inter" is superseded.

**D3. Copy and i18n.** No i18n framework. All new UI strings go through a small typed `t(key)` helper over a single English dictionary (e.g. `web/src/copy/en.ts`), so adding another locale later is mechanical. Registry labels live in that dictionary. Keep the existing float-free es-ES money formatter in `web/src/finance/money.ts` unchanged. Record this as a deviation in FINDINGS.md.

**D4. Spec-silent finance features.** Transfers become a third segment in the Add sheet (Expense | Income | Transfer, with From and To accounts) and appear in the Transactions list with a distinct treatment. Categories, groups and stores CRUD (edit, archive, delete) moves to Finance Settings. Nothing from TransferSection or taxonomy may be dropped. Session 0 writes the exact task for each.

**D5. Docs first.** Task 00 reconciles DESIGN.md with the new shell before any code: patch §2 (AppShell topbar + domain navbar, bottom tab bar on mobile, domain registry) and §3 (font tokens), and add a short ADR recording the supersession. This follows AGENTS.md §1.

**D6. Behavior-preserving prerequisites.** Before any page is split, add two tasks with zero visible change: (a) lift the finance offline runtime into an app-level provider above the router outlet, so pages are pure views that mount and unmount freely and the logout-with-pending gate and sync reporting keep working; (b) extract a shared health data hook or provider. Each must pass the existing e2e unchanged.

**D7. E2E stays green at every commit.** Each task updates the specs, testids and helpers it breaks in the same commit. The last task is a sweep, not a rescue. Per-task fast gates: typecheck, lint, vitest, plus the one or two e2e scripts relevant to the task. Run the full gate set (all e2e scripts, go vet and go test, make docs-check) at tasks 03, 11, 15, 19 and 20.

**D8. Mantine mapping.** Map the spec tokens through `createTheme` and CSS variables. Switch the domain accent with a `data-domain` attribute on the shell root. Use AppShell for the topbar (header) and the mobile tab bar (footer, collapsed on desktop), Drawer for sheets (right side 440px on desktop, bottom on mobile), Menu for the user menu. For route navigation use anchors or NavLink with `aria-current="page"`, not Mantine Tabs (those are panel semantics). No new UI library.

**D9. Git hygiene.** Create `redesign/shell-2.0` from `2.0`. Commit `docs/redesign/PROMPT.md` and `docs/redesign/SESSION0.md`. Leave the mockup .zip files out of every commit (add them to `.git/info/exclude`).

## Session 0 steps (changes from the plan)
1. Do the plan as you laid it out, with one exploration pass. Fill the remaining gaps: RangeKey values, summary API fields for Income, Expenses and Net, service-worker navigation handling, DESIGN.md §6.
2. **Service worker:** check that an offline launch on a deep route (e.g. `/finance/transactions`) serves the precached `index.html`. If not, add a task for the navigation fallback.
3. **Gate baseline:** run each gate exactly once (typecheck, lint, test, build, go vet, go test, docs-check, the four e2e scripts) and record exact outcomes and how to run e2e locally in FINDINGS.md. Never re-measure later.
4. **FINDINGS.md** must also state how the PoC dev panel, login and invite flows, and the offline last-mode and last-scope hints coexist with the registry. The PoC panel stays dev-only. Invite and login are not registry routes.
5. Copy the Spec from PROMPT.md verbatim into SPEC.md, then append an "Amendments (binding, override the spec where they conflict)" section containing D1 to D4 and the Transfer segment.
6. **Tasks** (refine sizes; each is one reviewable commit with its own task file): 00 docs reconciliation (D5), 01 tokens, theme mapping, font token and `t()` seam, 02 registry, router and redirects (D1), 03 finance runtime provider (D6a), 04 health data provider (D6b), 05 desktop topbar and user menu, 06 mobile topbar and kebab panel, 07 domain navbar, 08 bottom tab bar and primary action, 09 sheet primitive, 10 global Settings split (Household, Appearance, This device, Account), 11 Finance Summary, 12 Transactions and Add sheet including Transfer, 13 Accounts and account sheet, 14 Finance Settings (taxonomy), 15 Health Summary, 16 Trends, 17 Measurements and detail sheet, 18 Health Settings (pairing and danger zone, moved out of global Settings), 19 remove the old switcher, gear and inline forms, 20 final e2e and a11y sweep.
   Dependencies: 03 and 04 precede every page task (11 and later); 09 precedes 12, 13 and 17.
7. Write README.md, PROGRESS.md and `tasks/NN-*.md` as specified in PROMPT.md. Each task file is self-contained: goal, likely files, steps, acceptance criteria, gates (per D7), out-of-scope, and "update PROGRESS.md, commit, stop".
8. Stop. No feature code. Report the open risks you found, in at most ten lines.

The final verification session (strong model) runs after task 20, as described in PROMPT.md.
