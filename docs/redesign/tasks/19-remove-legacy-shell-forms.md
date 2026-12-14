# 19 — Remove old switcher, gear, inline forms (cleanup)

Binding decisions: D7 (full gate set), D8. Read first: DECISIONS.md D7/D8, FINDINGS.md §3/§9.
By now the gear (05) and page forms (12–14, 17) should already be gone — this task is the audited
removal of everything left, not a rescue (D7). If you find live behavior depending on something
listed here, stop and report blocked instead of deleting around it.

## Goal
Delete the legacy shell remnants: the segmented Finance|Health switcher (`app-nav`), any remaining
gear/settings-button code, any remaining inline create/edit forms on overview pages, interim
navigations from tasks 11/15, and dead legacy panel files — with a full gate run proving the new
IA stands alone.

## Likely files
- `web/src/App.tsx` (segmented control + any leftover view state)
- `web/src/finance/FinancePanel.tsx`, `web/src/health/HealthPanel.tsx` (delete if empty/remnant)
- `web/src/settings/GlobalSettingsPage.tsx`, summary pages (interim links)
- e2e specs (grep-clean requirement below)

## Steps
1. Audit before deleting (commit the audit result in PROGRESS note): `grep` the tree for
   `app-nav`, `settings-btn`, `SegmentedControl` (domain switching), `Gear` (header usage),
   `txn-edit-form`, inline form sections, `onOpenSettings`, `view ===` unions, TODO(task 18)/
   interim comments from tasks 10/11/15. List every hit with its disposition.
2. Remove: segmented switcher; leftover gear button code/imports; any inline forms; interim
   "navigate to transactions/accounts for the sheet" behaviors (sheets are live since 12/13);
   interim inline health detail (17 should have removed it — verify); dead imports/feature code
   only reachable from removed UI. Keep `PocPanel` dev branch and login/invite modes intact
   (FINDINGS §6 — they are not legacy shell).
3. E2E grep-clean: no spec references `app-nav`, `settings-btn`, `logout-btn` (header), or
   sheet-bypassing inline-form flows. Update helpers to the registry routes/sheets (D7).
4. Confirm `data-domain`, navbar, tab bar, kebab, sheets all render from registry/primitives
   with no parallel route lists left in `App.tsx`.

## Acceptance criteria
- Grep audit clean (or each remaining hit explicitly justified in PROGRESS note as non-legacy,
  e.g. PoC/invite).
- App IA is exactly: topbar + domain navbar/tab bar + registry routes + sheets. Nothing reachable
  only via removed controls.
- No behavior regressions: all flows previously covered still covered by updated e2e.

## Gates
- **Full gate set (D7):** typecheck, lint, Vitest, `go vet ./...`, `go test ./...`,
  `make docs-check`, all four e2e scripts. Record outcomes in PROGRESS.md note.

## Out of scope
- New features or restyling; a11y sweep fixes beyond removal fallout (20); deleting PoC/invite/
  login machinery (explicitly kept).

Then update PROGRESS.md, commit, stop.
