# Accessibility Audit — Finanzas (WCAG 2.1 AA)

- **Date:** 2026-09-10
- **Commit:** `51ca1d42`
- **Environment:** Recuerdos Expo web dev server at `http://localhost:8081` (already running), authenticated session in the shared Playwright MCP Chrome profile. Google Chrome via Playwright MCP; default viewport 1280×800, narrow-viewport checks at 390×844.
- **Method:** axe-core 4.13.0 injected from `node_modules/axe-core/axe.min.js`, run with tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`; keyboard walks (blur + click on blank space, up to 40 × Tab) recording `document.activeElement`, role/name, and a computed-style focus-indicator comparison (outline/boxShadow/border before vs. after focus); accessibility tree via Playwright `ariaSnapshot`/snapshot; touch-target measurement of visible `button,[role=button],[role=tab],[role=link],[tabindex=0],a[href]`; CSS-zoom 200% proxy (`document.body.style.zoom='2'`). Raw results: `/tmp/opencode/a11y-finance/results/*.json`.
- **Severity:** Critical / Serious / Moderate / Minor. axe impacts map directly; manual findings use the closest mapping. WCAG 2.1 AA contains no target-size success criterion; target sizes are reported under Operable as 2.5.5/2.5.8 advisory.

## Scope (screens + counts)

| Screen / state | axe violations (rules / nodes) | Keyboard walk | Targets |
|---|---|---|---|
| `/finance` — Resumen | 3 / 31 (`aria-prohibited-attr` 5, `color-contrast` 25, `document-title` 1); 3 incomplete | 40 tabs, 16 generic stops | 55 visible; 4 <24, 19 <44 |
| `/finance` — Movimientos | state not reachable (inert tab) | n/a | n/a |
| `/finance/accounts` | 3 / 45 (14, 30, 1); 3 incomplete | 40 tabs, 23 generic stops | 34 visible; 0 <24, 10 <44 |
| `/finance/configuration` | same component as accounts (14, 30, 1) | 40 tabs, 22 generic stops | 33 visible; 0 <24, 9 <44 |
| `/finance/budget` — Presupuesto (bubble) | 3 / 17 (10, 6, 1); 10 incomplete | 40 tabs, 13 generic stops | 153* visible |
| `/finance/budget` — Vista lista | 3 / 23 (7, 15, 1) | — | — |
| `/finance/budget` — Planificación (annual grid) | 3 / 100 (6, 93, 1) | 40 tabs, didn't leave row 2 of grid | 146 visible; 0 <24, 127 <44 |
| `/finance/budget` — Fondos por cuenta | 3 / 34 (7, 26, 1); 17 incomplete | — | — |
| `/finance/budget` — inner Configuración page | covered in same DOM (horizontal pager) | — | — |
| `/finance/wealth` — Resumen | 4 / 28 (`aria-progressbar-name` 2, prohibited 3, contrast 22, title 1); 4 incomplete | 40 tabs, 14 generic stops | 28 visible; 0 <24, 9 <44 |
| `/finance/wealth` — Configuración | state not reachable (inert tab) | n/a | n/a |
| `/finance/recurrentes` — list + Previsión anual | 4 / 50 (progressbar 2, prohibited 10, contrast 35, title 1); 7 incomplete | 40 tabs, 22 generic stops | 37 visible; 0 <24, 8 <44 |
| `/finance/recurrentes` — Cuadrícula anual expanded | 3 / 38 (10, 27, 1) | — | — |
| `/finance/loans/<id>` (Hipoteca) | 3 / 17 (2, 14, 1); 2 incomplete | 40 tabs, 4 generic stops | 18 visible; 0 <24, 10 <44 |
| `/finance/stores` | 2 / 6 (contrast 5, title 1) | 40 tabs, 4 generic stops | 17 visible; 0 <24, 9 <44 |
| `/finance/categories` | 2 / 8 (contrast 7, title 1) | 40 tabs, 10 generic stops | 32 visible; 0 <24, 9 <44 |

\* budget target measurement taken in Planificación state.

## Perceivable

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|---|---|---|---|---|
| P1 | Low text contrast across theme tokens | 1.4.3 Contrast (Minimum) | Serious | axe `color-contrast` on every screen (5–93 nodes/screen): chip labels 4.25 (`#7a6f65` on `#f2efe6`, 16px); body/meta text 4.37 (`#7a6f65` on `#f5f2eb`, 10–13px); 4.11 (`#7a6f65` on `#efebe0`, 11px); positive amounts 3.29 (`#6b8e6b`, 15–18px bold); muted amounts 2.51 (`#a89880`, 13–22px bold) | All screens; stat labels, chips, grid text, nav labels |
| P2 | Annual budget grid has no table/grid semantics and cell names omit the category | 1.3.1 Info and Relationships | Serious | No `table`/`[role=table]`/`[role=grid]` (count 0); header-row container has 0 role elements; 108 cell buttons 72×42 named `Presupuesto de  en 2026-01: 194,95 €. Pulsa Enter para editar.` — the category slot is empty in all 108 names; month headers are plain 13px divs | `/finance/budget` Planificación |
| P3 | Recurring annual/previsión grids have no table semantics | 1.3.1 Info and Relationships | Serious | No `table`/`[role=table]`/`[role=grid]`; month cells plain `div` 31×30 (`div[aria-label="1"]`, no role, no tabindex); `focusableInGrid=0`; values as loose text | `/finance/recurrentes` (Previsión anual, Cuadrícula anual) |
| P4 | No headings, landmarks, or skip link | 1.3.1 / 2.4.1 Bypass Blocks | Moderate | `document.querySelectorAll('main,[role=main]')=0`, `nav/[role=navigation]=0`, `header/[role=banner]=0`, `h1,h2,[role=heading]=0`, `a[href^="#"]=0`; axe `bypass` incomplete on accounts and loan | All screens |
| P5 | 200% zoom: annual grids clip columns with no horizontal scroll; recurring cells cannot be reached | 1.4.4 Resize Text / 1.4.10 Reflow | Moderate | Budget: after CSS zoom 2, cells right edge 1390–2110 > viewport 1280, `documentElement.scrollWidth == clientWidth == 1280`. Recurring: months 09–12 at left 1302–1746, `focusableInGrid=0` (static text). CSS-zoom proxy caveat | `/finance/budget` Planificación; `/finance/recurrentes` Cuadrícula |
| P6 | Selection conveyed by color only | 1.4.1 Use of Color | Moderate | View modes: selected button background `rgb(168,152,128)` vs `rgba(0,0,0,0)` for the rest; recurring filter pills same; no other visual marker | Budget view modes; recurrentes filters (Todos/Recurrentes/Préstamos) |

## Operable

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|---|---|---|---|---|
| O1 | Missing document title on every screen | 2.4.2 Page Titled | Serious | axe `document-title`: "Document does not have a non-empty `<title>` element" (`html`), on all scans | Every screen |
| O2 | Inert inner tabs block access to Movimientos (finance) and Configuración (wealth) | 2.1.1 Keyboard | Serious | `role=tab` divs receive click/focus but: `aria-selected=null` on both, no `[role=tabpanel]`, `body.innerText` identical before/after (len 1061 finance, 856 wealth), scrollY unchanged; ArrowRight/Enter/Space no effect | `/finance` Resumen/Movimientos; `/finance/wealth` Resumen/Configuración |
| O3 | Visible "Activar" button not keyboard reachable | 2.1.1 Keyboard | Serious | `button[aria-label="Activar"]` 24×24 at top 340/left 881 with `tabindex="-1"`; present in unreached-visible list after 40-tab walk | `/finance/budget` Presupuesto |
| O4 | Off-screen focus in the overflow chip row at narrow viewport; chevron unnamed | 2.4.7 Focus Visible / 2.1.1 | Serious | At 390×844: Recurrentes chip `left 320, right 421`, Cuentas `left 429, right 506`; Tab focuses Recurrentes but it stays off-screen and the row `scrollLeft` stays 0; the "›" chevron is a 7×26 `div` (cursor pointer) inside a `tabindex=0` parent with no role/name/expanded state; a mouse click scrolls the strip (all 5 chips remain named buttons in the a11y tree) | Finance chip row (`/finance` at 390px) |
| O5 | Target sizes below 24×24 and below 44×44 | 2.5.5/2.5.8 (advisory; no target-size SC in WCAG 2.1 AA) | Moderate | Month nav buttons 24×22 (`Año anterior`, `Mes anterior`, `Mes siguiente`, `Año siguiente`); budget Planificación 127 of 146 targets <44 (view modes 36×34, year nav 32×30, "Añadir presupuesto" 28×28, 108 cells 72×42); chips 38 high; back link 30×30; "Ir al inicio" 26 high | Finance month nav; budget controls; global chrome |
| O6 | 108-cell grid creates a tab-stop wall with no grid arrow-key navigation | 2.4.3 Focus Order | Moderate | 153 focusable elements in Planificación; after 40 Tabs still in row 2 with 25+ visible focusables unreached; no `[role=grid]`/`[role=gridcell]` so no arrow-key model | `/finance/budget` Planificación |
| O7 | Account title elements look interactive but are not focusable | 2.1.1 Keyboard | Moderate | `div[aria-label="Inversiones"]` / `"Ahorros"` etc. have `cursor: pointer` but `tabindex=null`, `tabIndex=-1`; axe `aria-prohibited-attr` incomplete (5 nodes) | `/finance/accounts`, `/finance/configuration` |

Positive result (no issue): every focused element in every 40-tab walk showed a visible indicator (`outline: auto 1px rgb(150, 87, 55)`), no focus traps detected, and no no-indicator cases.

## Understandable

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|---|---|---|---|---|
| U1 | Page language is `en` while the UI is Spanish | 3.1.1 Language of Page | Serious | `document.documentElement.lang="en"`; body text is Spanish ("Resumen", "Presupuesto", "Gasto", …) | Every screen |
| U2 | Raw i18n keys exposed as accessible names | 2.4.6 Headings and Labels / 4.1.2 | Moderate | Focused/announced names literally: `finance.previous_year`, `finance.next_year` (budget year nav), `common.collapse`, `common.expand` (recurrentes accordions) | `/finance/budget`, `/finance/recurrentes` |

## Robust

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|---|---|---|---|---|
| R1 | `aria-label` on role-less `div`s (systemic) | 4.1.2 Name, Role, Value | Serious | axe `aria-prohibited-attr`: /finance 5, accounts 14, configuration 14, budget 6–10, wealth 3, recurrentes 10, loan 2 nodes; incomplete 1–17 more. Examples: `div[aria-label="Editar"]`, `Compartir cuenta`, `Reparar ciclo`, `Sincronizar presupuesto`, `Ver cuentas`, `Ver préstamos`, `Ver planificación`, stat cards, chart segments | All finance screens |
| R2 | Progressbars without accessible name | 4.1.2 Name, Role, Value | Serious | axe `aria-progressbar-name`: 2 nodes on wealth (`div[role=progressbar]`, `div[aria-valuemax="1"]`), 2 on recurrentes — no `aria-label`/`labelledby`/`title` | `/finance/wealth`, `/finance/recurrentes` |
| R3 | Selection/current state not exposed programmatically; ARIA tab pattern incomplete | 4.1.2 Name, Role, Value | Serious | View modes and filter pills: `aria-pressed`/`aria-selected`/`aria-current` all `null`; inner tabs: `role=tab` with `aria-selected=null`, both `tabindex=0`, no `[role=tabpanel]` anywhere | Budget view modes; recurring filters; /finance and /wealth tabs |
| R4 | Unnamed focusable `div` in the header on every screen | 4.1.2 Name, Role, Value | Serious | Tab stop #3/#4 in every walk: `div` 48×40 next to `Abrir social`, `role=generic`, empty accessible name (also first stop on sub-screens `/finance/accounts`, loans, stores) | Global chrome |
| R5 | Navigation action crashes the app to a blank page | Robust (closest 4.1.2; content loss) | Critical | Console: `Error: Maximum update depth exceeded...`; `body.innerText=""` while URL stayed `/finance/accounts` after clicking the Cuentas chip; recovered via `page.goto('/finance')`. Direct `goto('/finance/configuration')` did not crash, so the crash is specific to in-app navigation from accounts | `/finance/accounts` → Cuentas chip |

## Leads: verified or refuted

- **Icon-only edit/share/refresh/reorder buttons: accessible name present?** **PARTIALLY VERIFIED.** Names are present via `aria-label`: `Editar`, `Compartir cuenta`/`Compartir categoría`/`Compartir tienda`/`Compartir presupuesto`, `Reparar ciclo`, `Sincronizar presupuesto`, `Añadir` (44×44). However they render as `div[tabindex=0]` with no role (axe `aria-prohibited-attr`, role announced as generic, not button). Keyboard activation was directly tested on `div[aria-label="Ver cuentas"]`: Enter navigated to `/finance/accounts`, so activation works despite the missing role. No reorder button exists at all (see next lead).
- **View-mode switcher (bubble/list/table/funding): selected state exposed or color-only?** **REFUTED (not exposed).** All four buttons have `aria-pressed=null`, `aria-selected=null`, `aria-current=null`; the active one differs only by `background-color: rgb(168,152,128)` vs transparent. Same for the recurring filter pills (Todos/Recurrentes/Préstamos). Same for inner tabs (`aria-selected=null`).
- **Annual budget table + recurring grid: survive 200% zoom? cells keyboard-reachable?** **SPLIT.** Budget annual grid: cells are real `<button>`s; at 200% zoom (CSS proxy) cells overflow to right 1390–2110 with `documentElement.scrollWidth == clientWidth == 1280` (no horizontal scrollbar), but keyboard focus on an off-screen cell scrolls it into view (`2026-12`: left 1984 → 953, visible). Recurring grid: cells are static text, `focusableInGrid=0`; at 200% zoom months 09–12 sit at left 1302–1746 and cannot be focused or scrolled to. Neither grid reflows into a stacked layout at this proxy.
- **Drag-to-reorder rows (savings goals, recurring items): non-drag alternative?** **REFUTED / not present.** No drag affordance is exposed anywhere queried: 0 elements with `cursor: grab|grabbing|move`, `draggable=true`, or labels matching arrastr/reorden/mover/drag on `/finance/wealth` and `/finance/recurrentes`. Goal rows expose only `Aportar`; recurring rows only `Editar`; the distribution-priority list is plain text with `cursor:auto`, no role/tabindex. No keyboard equivalent exists because no reorder control is exposed at all.
- **Budget bubble chart: any text/table equivalent, or data only visual?** **TEXT EQUIVALENT PRESENT, NO SEMANTIC GROUPING.** The three SVG bubbles each contain `<text>` (e.g. `Ingresos`, `P: 3550,00 €`, `R: 3550,00 €`), and each bubble is a focusable `div[tabindex=0]` with `aria-label="Ingresos: P 3550,00 €, R 3550,00 €"` (Calderon, Qoyllor). No `role=img`/`figure`/table; the segment divs are role-less (axe `aria-prohibited-attr`); axe `color-contrast` is incomplete on the SVG text.
- **Overflow chevron "›" on the finance pill-tab row: are hidden tabs reachable by keyboard/SR?** **REACHABLE, BUT FOCUS GOES OFF-SCREEN.** At 390×844 the Recurrentes/Cuentas chips are fully outside the viewport but keep `tabindex=0` and appear in the accessibility tree as named buttons; Tab focuses Recurrentes while it stays off-screen (`left 320, right 421`, row `scrollLeft 0`). The chevron that reveals them is a role-less unnamed focusable `div` (no aria-expanded); a mouse click scrolls the strip so Cuentas becomes visible.

## Tally

| Severity | Count |
|---|---|
| Critical | 1 |
| Serious | 12 |
| Moderate | 7 |
| Minor | 0 |
| **Total** | **20** |

| POUR | Count |
|---|---|
| Perceivable | 6 |
| Operable | 7 |
| Understandable | 2 |
| Robust | 5 |

Systemic pattern candidates:

- **RN-web Pressables without roles:** every custom control (`Editar`, `Compartir`, sort, filters, chart bubbles, stat cards) is a `div[tabindex=0]` with `aria-label` but no role → `aria-prohibited-attr` on every screen (R1) and generic-role stops in all keyboard walks.
- **Muted-theme contrast tokens:** the same `#7a6f65` on `#f5f2eb` (4.37), `#f2efe6` (4.25), `#efebe0` (4.11) plus `#6b8e6b` (3.29) and `#a89880` (2.51) recur in every scan (P1) — a theme-token fix would clear all screens.
- **State conveyed only by color and never programmatically:** view modes, filter pills, and inner tabs all lack `aria-pressed/selected/current`; tabs also have no `aria-selected`/tabpanel (R3/P6).
- **Div-built data grids:** annual budget, previsión, and recurring grids have zero table/grid roles and no header associations; budget cell names even omit the category (P2/P3).
- **Untranslated i18n keys leaking into names:** `finance.previous_year`, `finance.next_year`, `common.expand`, `common.collapse` (U2).
- **Global chrome gaps:** no `<title>`, `lang="en"` on Spanish UI, no landmarks or skip link, and one unnamed focusable header `div` on every screen (O1/U1/P4/R4).

## Limitations

- **OAuth-only login:** sign-in cannot be scripted; the session auto-recovered once at the start via the shared profile's GitHub session. Storage was never cleared and no separate browser was launched.
- **Web target only:** findings reflect Expo web / react-native-web DOM; native iOS/Android accessibility was not exercised.
- **CSS-zoom proxy:** the 200% tests used `document.body.style.zoom='2'`, not real browser zoom; 320px-wide reflow was not tested. This may over- or under-state real zoom behavior.
- **Crashes/errors hit:** one crash (`Maximum update depth exceeded`, blank body) on `/finance/accounts` → Cuentas chip navigation. The warned `/finance/categories` crash did **not** reproduce on this run (page rendered with 0 console errors).
- **Unreachable states:** `/finance` Movimientos, `/finance/wealth` Configuración, and the wealth inner tabs could not be switched (inert tabs); the budget inner tabs use a horizontal pager where both pages stay in the DOM, so axe covered them but per-state keyboard walks were not repeated for the configuration page.
- **No screen reader used:** the accessibility tree was inspected via Playwright snapshots/ariaSnapshot only; real AT behavior (announcements, virtual cursor) was not verified.
- **Incomplete axe results:** `color-contrast` could not determine contrast for SVG chart text and some overlay elements; `bypass` incomplete on 2 screens.
- **Not exercised:** modal/dialog flows (transaction editor, add forms), form fields, and toasts were not audited; drag gestures could not be performed because no drag affordance is exposed in the DOM.

## Remediation status (Batch 3, 2026-09-10)

- **R5 — fixed in Batch 3** (`fa2b5082`, branch `a11y/batch-1-tab-semantics`). Root cause: `FinanceShell` unmounted its expo-router `<Slot>` when switching between a secondary route (`/finance/accounts`) and a persistent tab, so the router rewrote the URL to the parent `/finance` and could loop with `Maximum update depth exceeded`. The Slot now stays mounted and is hidden on persistent tabs. Re-verified from `/finance/accounts` to Cuentas/Presupuesto/Patrimonio and from `/finance/recurrentes` to Categorías: single navigation, 0 console errors, Back returns to the source entry.
- **R3 (finance URL/tab half) — fixed in Batch 3** (`a0d13c25`). Inner tabs and budget view modes are URL query state (`?tab=summary|movements`, `?tab=bubbles|templates`, `?tab=summary|settings`, `?view=bubble|list|table|funding`) with one push per change; invalid slugs fall back to the default; `aria-selected`/`tabpanel` wiring came from Batch 1.
- Re-scan note: the bubble/list budget canvas still shows `color-contrast` nodes once live data renders (hardcoded bubble palette, theming §3 pain point 5) — out of Batch 3 scope.
