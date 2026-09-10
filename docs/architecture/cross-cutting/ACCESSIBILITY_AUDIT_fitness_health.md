# Accessibility Audit — Fitness & Health (`/workouts`, `/health`)

- **Date:** 2026-09-10
- **Commit:** `51ca1d42`
- **Environment:** Expo web at `http://localhost:8081`, live authenticated session (OAuth-only, Convex-backed) in the Playwright MCP Chrome profile; viewport 1280×800; axe-core 4.13.0 (tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`).
- **Method:** live in-page navigation (no storage resets); axe scan per pane; keyboard Tab walks (40–60 stops, focus ring captured via computed `outline`); Playwright `ariaSnapshot()` of the body; `getBoundingClientRect()` inventory of visible interactive elements; 200% CSS zoom proxy (`document.body.style.zoom='2'`); click/Enter/Space activation tests.
- **Scope:** 6 axe scans — `/workouts` Entreno, `/workouts` Rutinas, Rutinas exercise-editor modal, `/health` Resumen, Historial, Configuración. 5 keyboard walks. 56 focusable nodes in `/workouts` DOM; 31–32 visible targets per `/health` pane. Raw results: `/tmp/opencode/a11y-fh/results/*.json`.
- **Severity:** axe impact maps directly. Manual findings mapped to closest impact. WCAG 2.1 AA defines no target-size SC; sizes <44×44 / <24×24 CSS px are recorded as advisory (2.5.5 AAA; 2.5.8 is WCAG 2.2 and not applicable to 2.1 AA).

## Perceivable

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|-------|--------------------|----------|------------------------------------------|------------------|
| P1 | Text contrast below 4.5:1 (multiple recurring pairs) | 1.4.3 Contrast (Minimum) | Serious | axe `color-contrast` node counts: 39 Entreno / 9 Rutinas / 17 Resumen / 11 Historial / 10 Configuración. Ratios: **2.27** `#a9a198` on `#f5f2eb` (calendar day numbers 12 px, workout-row labels 16 px bold); **3.29** `#6b8e6b` on `#f5f2eb` ("3.0kg" trend, 13 px); **4.25** `#7a6f65` on `#f2efe6` (inactive tab labels 16 px); **4.37** `#7a6f65` on `#f5f2eb` (13/17 px labels, 11 px bottom-nav text) | All screens |
| P2 | Weight-trend chart has no programmatic alternative; chart graphic unnamed | 1.1.1 Non-text Content | Serious | SVG 1091×120: parent `role=null`, no `aria-label`, no `<title>`, no `aria-hidden`; AX tree shows a bare `img` node with no name; only axis values ("98 kg … 94 kg", "28/04 21/07 22/07") are loose text. The same point data exists as text in the measurement list ("Jul 22, 2026 … PESO 94 kg"), but no table/summary equivalent for the chart itself | `/health` Resumen — "Tendencia de peso" |

## Operable

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|-------|--------------------|----------|------------------------------------------|------------------|
| O1 | State-only inner tabs: inactive panes stay in the tab order and can be focused while invisible; visible pane and tab state desynchronize | 2.4.3 Focus Order (also 4.1.2) | Serious | All three `/health` panes tabbable: 30-stop walk on Historial entered Resumen controls (`Editar`, `Todo`, `Último mes`, rows) and Configuración controls (inputs, chips). `/workouts` 2560 px pager row: after focus walk, tab styling = Rutinas selected but scroller `scrollLeft=0` (Entreno pane visible); clicking Entreno→Rutinas restores `scrollLeft=1280` | `/workouts` Entreno/Rutinas; `/health` all tabs |
| O2 | Editor modal does not restore focus to its trigger; unnamed focusable elements inside | 2.4.3 Focus Order | Moderate | Escape closes `role=dialog`; `document.activeElement` becomes `BODY` instead of the "Editar" trigger. Focus cycle includes an unnamed roleless div (859,180) and a 0×0 roleless div at (0,0) | `/workouts` Rutinas — exercise editor |
| O3 | No bypass mechanism, landmarks, or headings | 2.4.1 Bypass Blocks | Serious | axe `bypass` incomplete on every scan; `headings: []`, `landmarks: []`; keyboard users must Tab through full app chrome (back link, search, social, avatar, tabs) before content | All screens |
| O4 | Document has no title | 2.4.2 Page Titled | Serious | axe `document-title` on all 6 scans; `document.title === ""` | All screens |
| O5 | Interactive controls nested inside buttons | 2.4.3 Focus Order | Moderate | 5 `button[aria-label^="Jul"/"Apr"]` measurement rows each contain 2 focusable roleless divs (`Editar`, `Eliminar`) → 10 extra tab stops inside 1197×104 buttons | `/health` Resumen/Historial — measurement rows |
| O6 | Touch/click targets below 44×44 px (advisory in WCAG 2.1) | 2.5.5 (AAA) / 2.5.8 (WCAG 2.2, n/a for 2.1 AA) | Minor | `getBoundingClientRect()`: month prev/next **28×20**, switch **40×20**, back link **30×30**, "Ir al inicio" **96×26**, avatar **48×40**, "Abrir social" **48×40**, medication/tracker chips **38 px tall**, workout title row **1087×22** | Workouts calendar, workouts form, health config, app header |

## Understandable

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|-------|--------------------|----------|------------------------------------------|------------------|
| U1 | Page language is `en` while all content is Spanish | 3.1.1 Language of Page | Serious | `document.documentElement.lang === "en"`; all UI text in Spanish (e.g., "Objetivo diario del mes", "Registrar izq. y der. por separado"); axe does not flag because the value is a valid language tag | All screens |
| U2 | Form controls without labels | 3.3.2 Labels or Instructions (also 1.3.1) | Critical | axe `label` critical: `input[value="3"]` (Series), `input[value="10"]` (Reps), `input.r-appearance-30o5oe` (switch) — on the add-exercise form and again inside the editor modal (6 nodes there); AX tree shows `textbox: "3"`, `textbox: "10"` and `switch` with no name | `/workouts` Entreno form; Rutinas editor |
| U3 | Settings inputs named only by placeholder sample values, not by their visible labels | 3.3.2 Labels or Instructions | Serious | `Peso actual (kg)` → `textbox "88": "94"`; `Objetivo diario de calorías` → `textbox "2000": "2400"`; `Objetivo (kg)` → `textbox "50": "80"`; `0.5` input. `ariaLabel=null`, `labels.length=0`; visible labels are sibling text only; AX name = placeholder | `/health` Configuración |

## Robust

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|-------|--------------------|----------|------------------------------------------|------------------|
| R1 | `aria-label` on roleless `div` (prohibited; name ignored) | 4.1.2 Name, Role, Value | Serious | axe `aria-prohibited-attr` serious: 4 nodes `/workouts` (`[aria-label="Editar"]`, `[aria-label="Eliminar"]` ×2 cards), 1 node `/health` (`.r-borderRadius-a1yn9n`, weight-card Editar); "aria-label attribute cannot be used on a div with no valid role attribute"; Editar/Eliminar are absent from the AX tree | `/workouts`; `/health` all panes |
| R2 | Icon-only controls with no accessible name and no role | 4.1.2 Name, Role, Value | Serious | Workout-card edit/delete icons (teal/pink, 46×44, parent text "Prueba") have no `aria-label`/`role`; avatar (48×40, tabindex 0), month prev/next (28×20), goal "Editar" icon (44×44), exercise-card collapse chevron — all unnamed roleless divs, absent from AX tree | `/workouts`; `/health` Resumen (avatar, goal edit) |
| R3 | Tab and choice-chip state is visual-only | 4.1.2 Name, Role, Value | Serious | All 5 `[role="tab"]`: `aria-selected=null`, `aria-controls=null`, `tabindex="0"` (no roving); `[role="tabpanel"]` count = 0; tablists unlabeled. Medication/tracker chips are roleless `div tabindex=0` with no `aria-checked/selected/pressed`; selected state only via background/border (`#e0f2f1` vs `#f5f2eb`); AX tree exposes chips as plain text | `/workouts` Entreno/Rutinas; `/health` tabs and Configuración chips |
| R4 | Dialog has no accessible name and background stays in the AX tree | 4.1.2 Name, Role, Value | Moderate | `role=dialog` with `aria-label=null`, `aria-labelledby=null`; "Editar" heading is unrelated text; body `ariaSnapshot()` while open still contains the full background page tree (no `aria-hidden` on background) | `/workouts` Rutinas — exercise editor |

## Leads: verified or refuted

- **Icon-only edit/share/refresh/reorder buttons: accessible name present?** — **Partially.** Named: "Ir al inicio", "Abrir social", "Acciones rápidas" (text). `Editar`/`Eliminar` carry `aria-label` but on roleless divs, so axe flags `aria-prohibited-attr` and they are **absent from the AX tree** (name not exposed). Several icon-only controls have no name at all: workout-card edit/delete (46×44), avatar (48×40), month prev/next (28×20), goal edit (44×44), collapse chevron. No share/refresh icon was found beyond the named "Abrir social".
- **Weight-trend chart: text/table/summary equivalent, or data only visual? Is the SVG exposed?** — **No programmatic chart alternative.** SVG 1091×120 has no `role="img"`, `aria-label`, or `<title>`; it appears as an unnamed `img` node. Axis labels are loose text; the underlying point values are available only as the separate measurement list (buttons), not as a chart description or table.
- **Calendar month grid and health history: cells keyboard-reachable? 200% zoom survival?** — **Calendar cells reachable but not semantically exposed:** 21 day cells are `div[tabindex="0"]` in the tab order, yet have no role, no name, and no selected/date state (AX tree merges them into one text run "jue 27 vie 28 …"). Health history rows are real `button`s with names ("Jul 22, 2026 … PESO 94 kg"). **200% zoom: survived on both.** `scrollWidth === clientWidth` (1280/1280) on every screen; no clipped calendar cells (96×80), history rows, inputs, or chips.
- **Drag-to-reorder exercise/routine rows: non-drag alternative?** — **Refuted for web.** No `[draggable="true"]`, no `cursor: grab/grabbing`, no reorder buttons in exercise/routine cards; only edit/delete/collapse controls were found. No drag mechanism and therefore no alternative.
- **State-only tabs: does anything announce the current tab?** — **Refuted.** All 5 tabs have `aria-selected=null` and no `aria-controls`; there are 0 `[role="tabpanel"]`; selection is conveyed only by background/border color (`rgba(237,232,220,0.55)` + border). Inactive panes remain mounted, exposed to AT, and tabbable, and a keyboard walk desynchronized the visual pane from the tab styling on `/workouts`.

## Tally

**By severity (15 findings):**

| Severity | Count |
|----------|-------|
| Critical | 1 |
| Serious | 10 |
| Moderate | 3 |
| Minor | 1 |

**By POUR:**

| Principle | Count |
|-----------|-------|
| Perceivable | 2 |
| Operable | 6 |
| Understandable | 3 |
| Robust | 4 |

**Systemic pattern candidates**

- Roleless `div` used as interactive control (`tabindex=0`) across every screen: `aria-label` is ignored (axe `aria-prohibited-attr`), icon-only controls are missing from the accessibility tree, and tabs/chips cannot expose state.
- State-only tabs/panes: no `aria-selected`/`aria-controls`/`tabpanel`, all panes mounted and tabbable, selection visual-only, focus-order desync with the pager.
- Input accessible names come from placeholder/sample values ("88", "2000", "50", "3", "10") while visible labels stay unassociated; the switch has no name at all.
- Unnamed icon-only controls (avatar, calendar arrows, card edit/delete/collapse, goal edit) recur in the shared app chrome and cards.
- Global shell gaps on every route: empty `document.title`, `html lang="en"` over Spanish content, no landmarks/headings/skip link, and pervasive sub-4.5:1 text colors (advisory targets listed).

## Limitations

- Sign-in is OAuth-only; testing was limited to the pre-authenticated MCP Chrome profile. No storage was cleared and no independent browser/session was launched.
- Web target only; React Native native accessibility (iOS/Android APIs) was not assessed.
- 200% zoom was approximated with `document.body.style.zoom='2'` (CSS zoom proxy), not browser page/text-only zoom or OS magnification, so reflow results may differ from a real 200% browser zoom.
- axe + DOM/AX-tree inspection cannot confirm actual screen-reader output (NVDA/JAWS/VoiceOver); findings rely on computed names/roles/states.
- Both inner panes of the pagers remain mounted, so axe scans the whole document; per-pane violation counts can include content of the currently inactive pane.
- No screen crashed or errored during the audit; console reported 0 errors (13 warnings) throughout.
