# 00 — Docs reconciliation (DESIGN.md + ADR)

Binding decisions: D5 (primary), D8. Read first: DECISIONS.md D5/D8, SPEC.md (Shell, Tokens),
FINDINGS.md §9. Docs only — no code changes in this task.

## Goal
Reconcile `DESIGN.md` with the decided shell before any code lands (AGENTS.md §1), so later tasks
implement against consistent docs.

## Likely files
- `DESIGN.md` (§2 responsive/navigation, §3 tokens/theming)
- `docs/decisions/` — one new short ADR (next free number; follow the existing ADR format)

## Steps
1. Patch DESIGN.md §2: topbar (domains) + per-domain navbar as the structure; mobile bottom tab
   bar below `sm` (48em/768px) plus kebab panel; destinations come from the typed domain registry
   (Finance/Health today; future domains are registry entries, never placeholder destinations).
   Remove/replace the "AppShell.Navbar + Burger, no bottom bar in v1" and six-destination text.
   Keep §2's unaffected principles (Mantine-first, server authority).
2. Patch DESIGN.md §3: font token `--font-sans` = system stack (D2), tabular numerals for money/
   metrics, spec token roles (surface/border/accent/status/chip/danger) mapped through Mantine.
3. Add a short ADR recording the supersession: what changed (shell IA, bottom tab bar, registry,
   system-font decision over SPEC Inter), why (Juan-approved redesign, SPEC + DECISIONS),
   consequences (tasks reference the ADR). Note explicitly that DESIGN.md §4/§5/§6 are unchanged.
4. Cross-check no other DESIGN.md section contradicts the patches; fix wording only where it does.

## Acceptance criteria
- §2 describes the SPEC shell (topbar domains, domain navbar, mobile tab bar + kebab, registry)
  with no leftover navbar/bottom-bar contradiction.
- §3 names `--font-sans` system stack and tabular-nums roles; no webfont requirement.
- ADR exists, is linked or findable from DESIGN.md, and states the supersession scope precisely.
- `make docs-check` passes (new links valid).

## Gates
- `make docs-check` (docs-only task; no code touched, fast code gates not applicable).

## Out of scope
- Any code, theme, or component change. Screen-level design beyond §2/§3 mechanics.

## Amendment A5 — ADR, not a note (binding)

**A5. ADR, not a note (task 00).** The supersession of DESIGN.md §2 and §3 is recorded as a new ADR (0015) in `docs/decisions/` using the repo's ADR template, and added to the root `DECISIONS.md` index. Follow AGENTS.md's ADR rules. `make docs-check` must stay green.

Acceptance addendum for this task: ADR **0015** (next free number — verify at execution) created from the repo ADR template under `docs/decisions/`, linked from the root `DECISIONS.md` index in the same commit; docs-check green including the new index entry.

Then update PROGRESS.md, commit, stop.
