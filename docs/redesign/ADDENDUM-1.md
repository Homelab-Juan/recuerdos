# Session 0.5: addendum (docs only, run once before task 00)

Save as `docs/redesign/ADDENDUM-1.md`. Strong model, build mode. Docs only: no feature code, no push. Branch `redesign/shell-2.0`.

These amendments come from re-reading the repo's README and its stated constraints against the SPEC. They are binding. Apply them in this order, commit once (`docs(redesign): addendum 1`), update PROGRESS.md, stop.

## Apply

1. **SPEC.md**: append amendments A5 to A9 below to the existing "Amendments" section, verbatim.
2. **DECISIONS.md (docs/redesign)**: add a header line saying this file is the redesign's local decision log and is NOT the repo-root `DECISIONS.md` ADR index. Add D10 (model tiers, below).
3. **PROGRESS.md**: add a `tier` column (`strong` or `standard`) and set it as in D10.
4. **Task files**: add the acceptance criteria below to the named tasks, and keep each task self-contained (copy the text in, do not just reference this file).
5. **README.md**: update the "do the next task" procedure to say a `standard`-tier session must stop and report if the next task is `strong`.

## Amendments

**A5. ADR, not a note (task 00).** The supersession of DESIGN.md §2 and §3 is recorded as a new ADR (0015) in `docs/decisions/` using the repo's ADR template, and added to the root `DECISIONS.md` index. Follow AGENTS.md's ADR rules. `make docs-check` must stay green.

**A6. Offline truthfulness (tasks 11, 12, 13, 14).** The repo's contract: transaction create, edit, void and transfers queue durably offline and sync with idempotent replay; account, category and payee administration is online-only.
- Task 12: the new Add sheet and Transactions list must keep full parity with today's inline form: create, edit, void and transfer, each with the existing offline queue behavior. Show queued, pending and failed-sync states using the existing runtime status. Never invent a status. Void must remain reachable (row action and detail sheet).
- Tasks 13 and 14: when offline, administration actions (new, rename, archive, delete, taxonomy CRUD) are disabled with an inline explanation that a connection is required. Never queue them silently.
- Task 11: keep the "server totals ... last synchronized" footer truthful, and show a stale indicator when offline.

**A7. Privacy invariant (tasks 11, 12).** Read `SECURITY_AND_PRIVACY.md` (transfer projection) before task 12. The UI renders exactly what the API returns for the signed-in viewer and never infers hidden data client-side. Account pickers list only accounts the viewer can access. A shared-to-private transfer viewed by the other member shows only the shared-side leg. Task 12 acceptance includes a test of this using existing fixtures where possible. Keep the current copy semantics for balances: "Shared" and "Your private accounts" (private means private to the viewer).

**A8. Real-device validation (tasks 05 to 09, 20).** The PWA has prior real-iPhone validation (M5, `docs/poc/ios-validation-report.md`). Task 09 (sheet primitive) must also produce `docs/redesign/owner-iphone-checklist.md`: bottom-sheet focus and keyboard behavior with the on-screen keyboard, safe-area insets on the bottom tab bar and kebab panel in standalone PWA mode, scroll lock, and back-gesture behavior. The agent cannot run it. It does not block progress, but task 20 and final sign-off record it as pending until Juan runs it.

**A9. Health scope restraint (tasks 15 to 18).** The native iOS payload is not frozen and the Health backend defines what exists. Build UI only from fields the current API returns. A metric the API does not return is absent, not placeholdered. "Show trend" links appear only for metrics with a series. No new Health endpoints.

**D10. Model tiers.** Set `strong` for the risky tasks: 02 (router and focus), 03 (finance runtime provider), 04 (health provider), 09 (sheet primitive), 12 (transfer privacy and offline parity). Everything else is `standard`. Tasks 03 and 04 start with characterization tests that lock current behavior (logout-with-pending gate, multi-tab dispose, Finance to Health to Finance keeping queued operations, Health load abort and stale-response handling) before any refactor. Those tests must pass before and after the change.
