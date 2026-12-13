# Decisions (binding for every redesign session)

> This file is the redesign's local decision log and is NOT the repo-root `DECISIONS.md` ADR index (that index, at the repository root, lists the ADRs in `docs/decisions/`).

**D1. Router.** Hand-rolled History-API router over the static registry, no new dependency. One module (e.g. `web/src/shell/router.ts`) exposing `useRoute()`, `navigate()` and an `AppLink` component, with unit tests. It must handle popstate, scroll reset, and focus management (on every route change, move focus to the page `<h1>` with `tabIndex={-1}` and announce through an aria-live region). Preserve the `/invite/:token` special case before registry matching. `/` redirects to the last-used domain summary using the existing offline last-mode hints, else `/finance/summary`. Unknown paths redirect to the default summary. Routes stay param-free: detail views (a measurement, an account, a transaction edit) open as sheets, not routes. Revisit react-router only if a future route needs params.

**D2. Fonts.** System font stack, per DESIGN.md §3. No webfont, no new dependency. Define it once as a token (`--font-sans`) so Inter self-hosted via `@fontsource-variable/inter` can be swapped in later with a one-line change. Use `font-variant-numeric: tabular-nums` for money and metrics. The spec's "Inter" is superseded.

**D3. Copy and i18n.** No i18n framework. All new UI strings go through a small typed `t(key)` helper over a single English dictionary (e.g. `web/src/copy/en.ts`), so adding another locale later is mechanical. Registry labels live in that dictionary. Keep the existing float-free es-ES money formatter in `web/src/finance/money.ts` unchanged. Record this as a deviation in FINDINGS.md.

**D4. Spec-silent finance features.** Transfers become a third segment in the Add sheet (Expense | Income | Transfer, with From and To accounts) and appear in the Transactions list with a distinct treatment. Categories, groups and stores CRUD (edit, archive, delete) moves to Finance Settings. Nothing from TransferSection or taxonomy may be dropped. Session 0 writes the exact task for each.

**D5. Docs first.** Task 00 reconciles DESIGN.md with the new shell before any code: patch §2 (AppShell topbar + domain navbar, bottom tab bar on mobile, domain registry) and §3 (font tokens), and add a short ADR recording the supersession. This follows AGENTS.md §1.

**D6. Behavior-preserving prerequisites.** Before any page is split, add two tasks with zero visible change: (a) lift the finance offline runtime into an app-level provider above the router outlet, so pages are pure views that mount and unmount freely and the logout-with-pending gate and sync reporting keep working; (b) extract a shared health data hook or provider. Each must pass the existing e2e unchanged.

**D7. E2E stays green at every commit.** Each task updates the specs, testids and helpers it breaks in the same commit. The last task is a sweep, not a rescue. Per-task fast gates: typecheck, lint, vitest, plus the one or two e2e scripts relevant to the task. Run the full gate set (all e2e scripts, go vet and go test, make docs-check) at tasks 03, 11, 15, 19 and 20.

**D8. Mantine mapping.** Map the spec tokens through `createTheme` and CSS variables. Switch the domain accent with a `data-domain` attribute on the shell root. Use AppShell for the topbar (header) and the mobile tab bar (footer, collapsed on desktop), Drawer for sheets (right side 440px on desktop, bottom on mobile), Menu for the user menu. For route navigation use anchors or NavLink with `aria-current="page"`, not Mantine Tabs (those are panel semantics). No new UI library.

**D9. Git hygiene.** Create `redesign/shell-2.0` from `2.0`. Commit `docs/redesign/PROMPT.md` and `docs/redesign/SESSION0.md`. Leave the mockup .zip files out of every commit (add them to `.git/info/exclude`).

**D10. Model tiers.** Set `strong` for the risky tasks: 02 (router and focus), 03 (finance runtime provider), 04 (health provider), 09 (sheet primitive), 12 (transfer privacy and offline parity). Everything else is `standard`. Tasks 03 and 04 start with characterization tests that lock current behavior (logout-with-pending gate, multi-tab dispose, Finance to Health to Finance keeping queued operations, Health load abort and stale-response handling) before any refactor. Those tests must pass before and after the change.
