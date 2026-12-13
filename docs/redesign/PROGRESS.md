# PROGRESS — redesign tasks

Status values: `todo` · `doing` · `done` · `blocked`. One commit per task; the commit column gets
the task commit's short hash when done. Baseline for all gate comparisons: FINDINGS.md §8
(measured once in Session 0 at `69a5b8d6`; never re-measured). Tier per D10: `strong` tasks
(02, 03, 04, 09, 12) run only in a strong-tier session; a standard-tier session stops and reports
at a strong task (README procedure).

| ID | Task | Depends on | Tier | Status | Commit | Note |
|---|---|---|---|---|---|---|
| 00 | Docs reconciliation (DESIGN.md §2/§3 + ADR) | — | standard | done | 8c399a58 | DESIGN.md §2/§3 patched (registry shell, mobile tab bar, `--font-sans`); ADR 0015 + root index row added. Gate: docs-check PASS. |
| 01 | Tokens, theme mapping, font token, `t()` copy seam | 00 | standard | done | 65ebde6b | createTheme+cssVariablesResolver tokens (dark=SPEC verbatim, light derived ≥4.5:1), `--font-sans`, `--rz-accent` contract, tabular-nums; `t()` seam seeded in App chrome. Gates: typecheck/lint/vitest 66/66, auth e2e 3/3; Playwright screenshots (auto/dark/light/390px) verified. |
| 02 | Domain registry, hand-rolled router, redirects | 01 | strong | done | 19e70aa5 | Typed registry + History router (popstate, replaceState redirects, last-domain hint, /invite pre-match), shell h1 focus + aria-live announcer; view state replaced, panels unchanged behind routes. Gates: typecheck/lint/vitest 72/72, auth+finance e2e green (openSettings made idempotent); Playwright deep-link/redirect/focus/back verified. |
| 03 | Finance runtime provider (behavior-preserving) | 02 | strong | done | 011b1ab4 | Runtime lifecycle lifted verbatim into FinanceProvider above outlet (init/dispose per principal, diagnostics poll + sync reporting, failures, logout-gate reporting); FinancePanel consumes context. Characterization: offline e2e 7/7 before and after, no spec edits. Full gates green. |
| 04 | Health data provider (behavior-preserving) | 02 | strong | done | 77ec83ac | Load logic + derived memos extracted verbatim into HealthDataProvider/useHealthDataContext (abort/stale, ready, per-kind failure semantics preserved); HealthPanel consumes context, trend/detail view state stays local. Characterization: health e2e green before and after, no spec edits. Gates: typecheck/lint/vitest 72/72, health e2e 1/1. |
| 05 | Desktop topbar and user menu | 01, 02 | standard | done | 9aaaaa5c | Topbar with registry domain links (accent dots, active surface-2), API OK pill (useHealth extracted to shell/HealthBadge), Mantine user menu (avatar/username/chevron → Settings + gated Log out); gear + standalone logout removed; data-domain on shell root. Router navigate() now broadcasts popstate so all useRoute instances sync. Gates: typecheck/lint/vitest 72, auth+finance+offline e2e green (helpers updated); Playwright desktop/mobile screenshots verified. |
| 06 | Mobile topbar and kebab panel | 05 | standard | done | 4c491c25 | Mobile topbar (<sm): wordmark + current domain (dot+name) + 44px kebab; Drawer panel under topbar with scrim (DOMAINS+check, ACCOUNT signed-in/API status/Global settings/Log out, 52px rows, safe-area padding). Desktop topbar unchanged ≥sm. Gates: typecheck/lint/vitest 72, auth e2e 4/4 incl. new mobile kebab test; Playwright 390px screenshots + Esc-closes/focus-return verified. Real-iPhone items recorded pending (A8, task 09 checklist). |
| 07 | Domain navbar (desktop) | 02, 05 | standard | done | 95313893 | 48px registry navbar under topbar (uppercase domain label, icon tabs, active full-contrast + 2px --rz-accent underline + aria-current, Settings tab right-aligned); hidden <sm and on global routes; header height responsive 56/104. Topbar domain links drop aria-current (exactly one per page). Fixed Topbar h=56 (was 100%, overlapped navbar). Gates: typecheck/lint/vitest 72, finance+health e2e green; Playwright screenshots both domains verified. |
| 08 | Bottom tab bar and primary action (mobile) | 02, 06, 07 | standard | done | 1425309b | AppShell footer tab bar (<sm, 68px+safe-area height in config, 4 registry items icon-over-label, active accent + aria-current) on domain routes only; PrimaryAction context+hook+FAB (56px round above bar, token-guarded registration, Registrar component inside provider). Interim: finance summary registers Add-transaction→transactions (sheet wiring in 12/13). Router navigate useCallback. Gates: typecheck/lint/vitest 72, auth 4/4 (mobile test extended: tab bar, FAB, domain switch via kebab), finance 1/1; Playwright 390px screenshot + desktop-hidden verified. |
| 09 | Sheet primitive (side / bottom) | 01 | strong | done | 604a9771 | Sheet primitive wrapping Mantine Drawer (right 440px ≥sm / bottom ≤92dvh mobile, scrim, Esc, labelled dialog, focus trap + explicit restore to trigger, sticky footer, safe-area padding). Plus docs/redesign/owner-iphone-checklist.md (A8: keyboard/focus, safe-area, scroll lock, back gesture + shell spot checks) — pending Juan's real-iPhone run, does not block. Gates: typecheck/lint/vitest 72, finance e2e smoke green (primitive unused until 12), docs-check green. |
| 10 | Global Settings split (`/settings`) | 02 | standard | todo | | Health device leaves in 18 |
| 11 | Finance Summary page | 03, 07 | standard | todo | | Full gate set (D7) |
| 12 | Finance Transactions + Add sheet (incl. Transfer) | 03, 09 | strong | todo | | |
| 13 | Finance Accounts + account sheet | 03, 09 | standard | todo | | |
| 14 | Finance Settings (taxonomy) | 03, 12, 13 | standard | todo | | |
| 15 | Health Summary page | 04 | standard | todo | | Full gate set (D7) |
| 16 | Health Trends page | 04, 15 | standard | todo | | |
| 17 | Health Measurements + detail sheet | 04, 09, 15 | standard | todo | | |
| 18 | Health Settings (pairing + danger zone) | 04, 10 | standard | todo | | |
| 19 | Remove old switcher, gear, inline forms | 11, 12, 13, 14, 15, 16, 17, 18 | standard | todo | | Full gate set (D7) |
| 20 | Final e2e and a11y sweep | 19 | standard | todo | | Full gate set (D7) |
