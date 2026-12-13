# 07 — Domain navbar (desktop)

Binding decisions: D8 (anchors + `aria-current="page"`, no Mantine Tabs), D1/D3 (registry labels).
Read first: DECISIONS.md D1/D3/D8, SPEC.md (Shell domain navbar), FINDINGS.md §3.

## Goal
Add the 48px sticky domain navbar under the topbar on desktop: small uppercase domain label, then
registry section links (icon + label) with active full-contrast text + 2px accent underline; the
domain's Settings tab right-aligned as "\<Domain\> settings". Rendered from the registry so a new
domain/section is one entry.

## Likely files
- new `web/src/shell/DomainNavbar.tsx`
- `web/src/App.tsx` (AppShell header second row / navbar slot; hide on `/settings`)
- `web/src/copy/en.ts` if labels need new keys (registry labels already keyed in 02)

## Steps
1. Navbar row 48px inside the sticky header area (below the 56px topbar): uppercase domain label
   (11px, tracked, muted) from registry; section links as anchors (`AppLink`) with Phosphor icon
   (20px) + label; active link: text token full contrast + `border-bottom: 2px` in
   `var(--accent)` (data-domain from task 05) + `aria-current="page"`.
2. Last tab = the domain's settings section (`/finance/settings`, `/health/settings`), pushed
   right (`margin-left: auto`), label "\<Domain\> settings".
3. Only on finance/health routes; on `/settings` (global) the navbar is absent (global page has
   its own left section list, task 10). Below `sm` the desktop navbar is hidden (tab bar, task 08).
4. Header total height grows: adjust `AppShell` header config so main content is not overlapped
   and scrolling keeps both rows sticky per SPEC ("sticky under the topbar").
5. Interim: the old segmented switcher still renders below (removed in 19). Do not restyle it here.

## Acceptance criteria
- ≥768px on finance/health routes: navbar matches SPEC (label, icons, active underline in domain
  accent, settings tab right-aligned); active tab has `aria-current="page"` (exactly one).
- `/settings` shows no domain navbar; <768px shows no desktop navbar row.
- Navigation via navbar updates URL + active states; e2e helpers updated same-commit if they
  relied on the segmented control for domain *section* navigation (domain switching still works
  via topbar links from task 05).

## Gates
- Fast: typecheck, lint, Vitest.
- E2E (relevant): `bash web/e2e/run-finance-e2e.sh` + `bash web/e2e/run-health-e2e.sh` (same-commit
  spec updates per D7 where selectors changed).

## Out of scope
- Mobile tab bar (08), removing the segmented switcher (19), page content changes (11+).

## Amendment A8 — real-device validation (binding)

**A8. Real-device validation (tasks 05 to 09, 20).** The PWA has prior real-iPhone validation (M5, `docs/poc/ios-validation-report.md`). Task 09 (sheet primitive) must also produce `docs/redesign/owner-iphone-checklist.md`: bottom-sheet focus and keyboard behavior with the on-screen keyboard, safe-area insets on the bottom tab bar and kebab panel in standalone PWA mode, scroll lock, and back-gesture behavior. The agent cannot run it. It does not block progress, but task 20 and final sign-off record it as pending until Juan runs it.

Acceptance addendum for this task: sticky-under-topbar behavior in standalone PWA mode (no browser chrome height changes; no content hidden under topbar+navbar) is covered by the task-09 checklist on a real iPhone — recorded **pending** in task 20/sign-off until Juan runs it; does not block this task.

Then update PROGRESS.md, commit, stop.
