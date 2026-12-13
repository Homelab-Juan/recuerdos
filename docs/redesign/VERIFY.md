# Final verification (strong model)

Save as `docs/redesign/VERIFY.md`. Run after every task in PROGRESS.md is `done`. Paste: "Read docs/redesign/VERIFY.md and execute it."

You verify; you do not rebuild. Fix only trivial issues (typos, a missing label). Anything larger becomes a new task file `tasks/21-*.md` with status `todo`. Branch `redesign/shell-2.0`. No push, no merge.

## Steps
1. **Completeness.** Every task in PROGRESS.md is `done` with a commit hash that exists on the branch. List any `blocked` task and stop if one remains.
2. **Gates.** Run the full set once: typecheck, lint, Vitest, build, go vet, go test, `make docs-check`, and all four e2e scripts. Compare with the baseline in FINDINGS §8. Any regression is a finding.
3. **Dependencies and bundle.** Diff `package.json` and `go.mod` against `2.0`: no new dependency (D1, D2, D8). Compare bundle size and chunk count with the baseline. The build must stay single-bundle (no lazy route chunks).
4. **Visual and structural check.** With Playwright MCP, at 1280px and 390px, in light, dark and auto, capture every registry route plus: user menu, mobile kebab panel, Add transaction sheet (side and bottom), account sheet, measurement detail sheet, empty states, and the offline state. Check each against SPEC.md and its amendments. Confirm the domain accent switches, the active tab has `aria-current="page"`, and no hardcoded hex or raw user-facing string was added (grep the diff).
5. **Behavior.** Check these explicitly and record the evidence:
   - Router: deep link, back and forward, unknown path redirect, `/invite/:token` still works, focus moves to the page `<h1>` on route change.
   - Offline launch on a deep route works. Finance create, edit, void and transfer queue offline and replay; administration actions are disabled offline with an explanation.
   - Logout with a pending queue is still gated. Finance to Health to Finance keeps queued operations.
   - Privacy: a shared-to-private transfer viewed as the other member shows only the shared-side leg.
   - Legacy behavior is not lost: transfers, categories, groups and stores CRUD, household and invitations, theme switch, health pairing and revoke.
6. **Accessibility.** Keyboard-only walkthrough of the shell, user menu, kebab panel and every sheet (Esc closes, focus trapped and returned). Run the axe check if the repo has one. Check contrast of the tokens in both themes.
7. **Docs.** ADR 0015 exists and is indexed in the root `DECISIONS.md`. DESIGN.md §2 and §3 match the shipped shell. README and ROADMAP mention the new navigation where they referenced the old one. `make docs-check` is green.
8. **Write `docs/redesign/VERIFICATION.md`.** A pass/fail table per step and per screen, deviations from SPEC with reasons, new follow-up tasks, and the pending owner items (`owner-iphone-checklist.md` on a physical iPhone). End with one of: READY TO MERGE, READY AFTER FOLLOW-UPS (list them), or NOT READY (list blockers).
9. Commit `docs(redesign): verification` and stop.
