# PROGRESS — redesign tasks

Status values: `todo` · `doing` · `done` · `blocked`. One commit per task; the commit column gets
the task commit's short hash when done. Baseline for all gate comparisons: FINDINGS.md §8
(measured once in Session 0 at `69a5b8d6`; never re-measured).

| ID | Task | Depends on | Status | Commit | Note |
|---|---|---|---|---|---|
| 00 | Docs reconciliation (DESIGN.md §2/§3 + ADR) | — | todo | | |
| 01 | Tokens, theme mapping, font token, `t()` copy seam | 00 | todo | | |
| 02 | Domain registry, hand-rolled router, redirects | 01 | todo | | |
| 03 | Finance runtime provider (behavior-preserving) | 02 | todo | | Full gate set (D7) |
| 04 | Health data provider (behavior-preserving) | 02 | todo | | |
| 05 | Desktop topbar and user menu | 01, 02 | todo | | |
| 06 | Mobile topbar and kebab panel | 05 | todo | | |
| 07 | Domain navbar (desktop) | 02, 05 | todo | | |
| 08 | Bottom tab bar and primary action (mobile) | 02, 06, 07 | todo | | |
| 09 | Sheet primitive (side / bottom) | 01 | todo | | Precedes 12, 13, 17 |
| 10 | Global Settings split (`/settings`) | 02 | todo | | Health device leaves in 18 |
| 11 | Finance Summary page | 03, 07 | todo | | Full gate set (D7) |
| 12 | Finance Transactions + Add sheet (incl. Transfer) | 03, 09 | todo | | |
| 13 | Finance Accounts + account sheet | 03, 09 | todo | | |
| 14 | Finance Settings (categories/groups/stores) | 03, 12, 13 | todo | | |
| 15 | Health Summary page | 04 | todo | | Full gate set (D7) |
| 16 | Health Trends page | 04, 15 | todo | | |
| 17 | Health Measurements + detail sheet | 04, 09, 15 | todo | | |
| 18 | Health Settings (pairing + danger zone) | 04, 10 | todo | | |
| 19 | Remove old switcher, gear, inline forms | 11, 12, 13, 14, 15, 16, 17, 18 | todo | | Full gate set (D7) |
| 20 | Final e2e and a11y sweep | 19 | todo | | Full gate set (D7) |
