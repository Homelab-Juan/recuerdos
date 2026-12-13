# Recuerdos 2.0 — shell and domain-navigation redesign

Goal: replace the state-based shell (segmented Finance|Health switcher, header gear, mixed
Settings, stacked single-scroll panels with inline forms) with the decided IA in
[`SPEC.md`](SPEC.md): one always-visible topbar with domain links, a per-domain section navbar, a
separate global Settings page (`/settings`), param-free routes driven by one typed registry, and
all create/edit forms in sheets. UI only — no schema, sync, API-contract or auth changes.

Authority and binding inputs, in order:

1. [`DECISIONS.md`](DECISIONS.md) — D1–D9, verbatim from Juan. **These resolve every open question
   from planning (router, fonts, i18n, spec-silent finance features); they override SPEC.md where
   they conflict.** Reference it from any task that touches its areas.
2. [`SPEC.md`](SPEC.md) — the verbatim spec plus binding amendments (D1–D4).
3. [`FINDINGS.md`](FINDINGS.md) — Session 0 exploration: stack, current shell/nav, panel
   inventories, legacy-route map, coexistence rules, the measured gate baseline, recorded
   deviations and risks. Read it once; do not re-explore or re-measure the baseline.
4. [`PROMPT.md`](PROMPT.md) / [`SESSION0.md`](SESSION0.md) — the original prompts (historical).
5. Repo `AGENTS.md` still binds everything (Mantine-first, server authority, privacy markers,
   dependency policy). `DESIGN.md` is reconciled by task 00 — until it lands, this folder wins
   on shell/navigation specifics.

## Rules

- Branch `redesign/shell-2.0`, created from `2.0` in Session 0. **One commit per task. No push,
  no merge, never touch prod.** Mockup `.zip` files are never committed (`.git/info/exclude`, D9).
- UI only. Do not change the data schema, sync engine, API contracts or auth. If the codebase makes
  part of SPEC impossible, stop, record a short note in `FINDINGS.md` (dated addendum) and mark the
  task `blocked` — do not invent a workaround silently.
- No new UI framework/library and no new runtime dependency (D1, D2, D8). Mantine + Phosphor +
  existing TanStack stack only. Icons: Phosphor (`@phosphor-icons/react`).
- Behavior-preserving before beauty: tasks 03/04 lift the finance runtime and health data into
  providers with zero visible change, existing e2e passing unchanged (D6). Page splits follow.
- E2E green at every commit (D7): each task updates the specs/testids/helpers it breaks in the same
  commit. Fast gates per task: typecheck, lint, vitest + the task's relevant e2e script(s). Full
  gate set (all four e2e scripts, `go vet`, `go test ./...`, `make docs-check`) at tasks
  **03, 11, 15, 19, 20**, compared against the FINDINGS §8 baseline — never re-measure the baseline.
- Show real states only (SPEC principle 5): no invented data, no placeholder destinations. Privacy
  markers stay textual (DESIGN.md §4); nothing private may leak through chips, counts or sheets.
- `data-testid` names are a contract with e2e: preserve them unless your task file says to change
  one, and update the spec in the same commit when you do.

## Procedure — "do the next task"

1. Read this README, [`PROGRESS.md`](PROGRESS.md), and [`DECISIONS.md`](DECISIONS.md) sections your
   task touches. Take the first task with status `todo` whose dependencies are `done`.
   **Model tiers (D10):** if your session is `standard` tier and the next task's tier is `strong`,
   stop and report — do not start it. Only a `strong`-tier session runs `strong` tasks.
2. Read **only** that task file (`tasks/NN-*.md`) and the SPEC sections it references. Do not
   re-explore the repo and do not re-measure baselines (FINDINGS.md has both).
3. Implement exactly the task scope. Run its gates (D7 fast set; full set if your task is
   03/11/15/19/20). Fix your own breakage; a pre-existing baseline failure is not yours to hide —
   report it, don't work around it silently.
4. Update `PROGRESS.md`: status `done`, commit hash, two-line note (what changed + gate outcome).
   If blocked: status `blocked` + reason in the table and in the task file, commit that bookkeeping
   change, and stop.
5. Commit only your task's files (code + spec updates + PROGRESS.md) with a descriptive message.
   Then **stop**. Do not start the next task.

After task 20, a final verification session (strong model) checks every acceptance criterion at
1280px and 390px in both themes (Playwright MCP if available), runs a11y/gates, reviews the full
diff against SPEC.md, and writes `VERIFICATION.md` (passes, deviations, follow-ups).

## Task map

See [`PROGRESS.md`](PROGRESS.md) for ids, dependencies and status, and `tasks/` for the
self-contained task files (00 docs reconciliation → 20 final sweep).
