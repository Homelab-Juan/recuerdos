# Accessibility Audit — Home domain & app shell (`/`, `/settings/user`, shell headers)

- **Date:** 2026-09-10
- **Commit:** `51ca1d42`
- **Environment:** Expo web at `http://localhost:8081`, live authenticated session (OAuth-only, Convex-backed) in the Playwright MCP Chrome profile; viewport 1280×800; axe-core 4.13.0 (tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`).
- **Method:** live in-page navigation only (no storage resets, no independent browser); 5 live axe scans (Home Cupcake, Home Serene Pulse, Settings General Cupcake, Settings Modelos Cupcake, Settings General Serene Pulse); keyboard-only Tab walks (24 stops on Home, 26 on Settings General) with focused-vs-blurred computed-style capture; keyboard activation of all 4 non-active bottom tabs; Playwright `body.ariaSnapshot()`; visible-interactive inventory via `getBoundingClientRect()`; 200 % CSS zoom proxy (`document.body.style.zoom='2'`); `lang`/landmark/heading/live-region queries. Raw results: `/tmp/opencode/a11y-home/results/*.json` (+ screenshots).
- **Scope:** HOME domain + shared shell: (1) `/` full page (header, Resumen/Mes/Actividad cards, quick actions, bottom bar), (2) `/` global bottom-tab keyboard activation, (3) `/settings/user` General tab (theme picker, secret area, sign-out, debug panel), (4) `/settings/user` Modelos de IA tab, (5) shell header on `/`, `/finance`, `/health` incl. the `recuerdos, back` anchor. Not covered: secondary finance/health/hogar content (other audit docs).
- **Severity:** axe impact maps directly; manual findings mapped to closest impact. WCAG 2.1 AA defines no target-size SC; sizes <44×44 / <24×24 CSS px are recorded as advisory (2.5.5 AAA; 2.5.8 is WCAG 2.2, n/a for 2.1 AA).

## Perceivable

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|-------|--------------------|----------|------------------------------------------|------------------|
| P1 | Contrast failures on the "Cupcake" theme (16 nodes Home, 3 nodes Settings) | 1.4.3 Contrast (Minimum) | Serious | axe `color-contrast`: Home 12× subtext/caption `#7a6f65` on `#f5f2eb` = **4.37** (16 px ×3, 13 px ×8) + 4× bottom-tab labels 11 px = 4.37 (`button[aria-label="Finanzas"\|"Entreno"\|"Salud"\|"Hogar"] > … .r-fontSize-1gkfh8e`) + **2.51** on muted zero value `0,00 €` (CRÉDITO, 20 px bold `#a89880`, needs 3:1). Settings: inactive tab label `div[aria-label="Modelos de IA"] > .r-fontFamily-1up2qyf` = **4.25** (`#7a6f65` on `#f2efe6`), 13 px subtext = 4.37, theme "Activo" badge 13 px/600 `#a89880` = **2.51** | `/` (captions, card subtexts, bottom bar) and `/settings/user` (tabs, subtext, theme badge) |
| P2 | Contrast failures on the "Serene Pulse" theme (17 nodes Home, 3 nodes Settings) — variant applied and reverted live | 1.4.3 Contrast (Minimum) | Serious | axe `color-contrast` after applying Serene Pulse (`--color-primary` `#A89880`→`#7A5834`): Home `#5f7a76` on `#f5f4f1` = **4.21** (16 px ×3, 13 px ×10) and 11 px bottom-tab labels = **4.27**; Settings `#5f7a76` on `#f5f0e8` = **4.08** (14 px) and 4.21 (13 px ×2). All < 4.5:1 | `/` and `/settings/user` under Serene Pulse |
| P3 | Summary info buttons contain an unnamed `<img>` with no `alt`/`aria-hidden` | 1.1.1 Non-text Content | Minor | AX tree per info button: `button "Suma del saldo…" > img` (8 buttons, one `img` child each, name empty). Button itself is named via `aria-label`; the image node is exposed rather than hidden | `/` — Resumen/Mes card info buttons (26×26) |
| P4 | Ingestion secret is a bare text node with no programmatic label or grouping | 1.3.1 Info and Relationships | Minor | Secret renders as `div.css-text-146c3p1` (68 chars, prefix `rcd_`, value redacted); no `aria-label`, no `aria-labelledby`, not associated with the explanatory paragraph or the `Copiar`/`Regenerar` controls. AX tree reads it inline as one long `text:` blob | `/settings/user` — Ingesta Externa de Datos |

## Operable

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|-------|--------------------|----------|------------------------------------------|------------------|
| O1 | No bypass mechanism, no headings, no landmarks | 2.4.1 Bypass Blocks | Serious | axe `bypass` incomplete (serious) on every scan; `h1–h6,[role=heading]` count **0**, landmark count **0** on `/`; keyboard walk starts at `a[aria-label="recuerdos, back"]` with no skip control (24 Tab stops include 4 header controls + 8 info buttons before content actions). No `main`/`nav`/`banner` roles | Shell (`/`, `/settings/user`; shell header on `/finance`, `/health`) |
| O2 | Document has no title | 2.4.2 Page Titled | Serious | axe `document-title` (serious) on all 5 scans; `document.title === ""` on `/` and `/settings/user`; `<html lang="en">` has no `<title>` | All screens |
| O3 | Two Tab stops land on the empty `#error-toast` container (0×0, no focus indicator) | 2.4.7 Focus Visible (also 2.4.3) | Serious | Home walk steps 21–22: `document.activeElement` = `div#error-toast`, `rect [0,800,0,0]`, `tabindex` absent, computed `outline: rgb(0,0,0) none 3px`; step 23 = `BODY`; focus then wraps to the start. Occurs while the transient Convex error toast exists | `/` — dismissed/auto-hidden error-toast host |
| O4 | Focus resets to `body` after bottom-tab navigation (no focus placement) | 2.4.3 Focus Order | Moderate | Activating each visible bottom tab via keyboard (focus + Enter) navigates correctly (`/finance`, `/workouts`, `/health`, `/hogar`) but `document.activeElement` is `BODY` afterwards in all 4 cases; new screen heading/content is not focused or announced | Bottom GlobalTabBar |
| O5 | Controls below 44×44 CSS px (advisory in WCAG 2.1) | 2.5.5 (AAA) / 2.5.8 (WCAG 2.2, n/a) | Minor | Home: `a[aria-label="recuerdos, back"]` **30×30**, `button[aria-label="Ir al inicio"]` **96×26**, `button[aria-label="Abrir social"]` **48×40**, avatar div **48×40**, 8 info buttons **26×26**. Settings: same header sizes + debug filter chips `Solo errores/24 h/7 días/Todo` **38 px high**. No interactive element measured <24×24 on either screen | Header, card info buttons, settings filters |

## Understandable

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|-------|--------------------|----------|------------------------------------------|------------------|
| U1 | Page language is `en` while all content is Spanish | 3.1.1 Language of Page | Serious | `document.documentElement.lang === "en"`, `xml:lang` absent; visible text is Spanish (`RESUMEN`, `ACCIONES RÁPIDAS`, `Añadir transacción`, `Cerrar sesión`, theme copy). axe does not flag a valid-but-wrong tag | All screens |
| U2 | Text input named only by placeholder | 3.3.2 Labels or Instructions | Moderate | `input[placeholder="Pega un ID de ciclo"]` — no `aria-label`, no `id`, no `<label>`, no `aria-labelledby`; AX tree exposes `textbox "Pega un ID de ciclo"` (name disappears once text is typed). Only text input on the screen | `/settings/user` — sync-log "Filtrar por ciclo" |
| U3 | Error toast exposes raw developer error text | 3.3.1 Error Identification (also 3.1.5-adjacent readability) | Minor | Toast text (captured via AX tree/DOM while visible): `Algo salió mal en Social [CONVEX Q(social/friendships:listFriends)] [Request ID: …] Server Error Uncaught Error: This query or mutation function ran multiple paginated queries… at async collectAllPaginated (../../convex/shared/paginate.ts:63:…)`. User-facing summary exists but is followed by a Convex/stack identifier string; the toast auto-dismisses | `/` (and `/hogar`/`/social` per sibling audit) — error toast |
| U4 | Info-button names are whole sentences (up to 141 chars) | 2.4.6 Headings and Labels | Minor | 8 `aria-label`s: shortest ≈40 chars, longest **141** (`button[aria-label="Saldo en cuentas corrientes + saldo en tarjetas de crédito. Muestra el efectivo líquido disponible después de descontar la deuda de tarjetas."]`). Names are unique (no duplicate announcements) and describe the metric, but every stop announces a full sentence with no short label | `/` — card info buttons |
| U5 | Ambiguous duplicate names: activity card and bottom tab share `Entreno`/`Salud` | 2.4.6 Headings and Labels | Minor | AX tree on `/` exposes `button "Entreno"` (activity card, 543×106) and `button "Entreno"` (bottom tab, 256×56); likewise two `button "Salud"`. No region/section context differentiates them | `/` — Actividad cards vs bottom bar |

## Robust

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|-------|--------------------|----------|------------------------------------------|------------------|
| R1 | Header avatar is an unnamed, role-less focusable `div` | 4.1.2 Name, Role, Value | Serious | `div[tabindex="0"]` 48×40 at (1232,12): `role=null`, `aria-label=null`, no text; absent from `body.ariaSnapshot()`; still receives focus in both walks (Home Tab#4, Settings Tab#4) with a visible UA outline. Navigates to `/settings/user` | Shell header on `/`, `/finance`, `/health`, `/settings/user` |
| R2 | Action rows are `div[tabindex="0"]` with no button role | 4.1.2 Name, Role, Value | Serious | Settings General: `Aplicar`, `Copiar`, `Regenerar`, `Exportar base de datos`, `Solo errores`, `24 h`, `7 días`, `Todo`, 3 sync-log rows, `Exportar registros`, `Cerrar sesión` — all `DIV` `tabindex="0"`, `role=null`, no `aria-pressed/selected/expanded`. AX tree shows them only inside a plain `text:` blob (`… Copiar Regenerar … Cerrar sesión`), not as controls. Contrast with the same screen's true `button` header controls | `/settings/user` — theme, secret, export, filters, logs, sign-out |
| R3 | Active bottom tab state is exposed only as `disabled` | 4.1.2 Name, Role, Value | Moderate | Active tab: `button[aria-label="Inicio"][disabled]`, `aria-disabled="true"`, `tabindex="-1"`, `aria-selected=null`, `aria-current=null`; non-active tabs have no state. AX tree: `button "Inicio" [disabled]` (no selected/current). Same pattern after activation on `/finance` (Finanzas), `/workouts` (Entreno), `/health` (Salud), `/hogar` (Hogar). The current tab is also skipped by Tab (`tabindex=-1`) | Bottom GlobalTabBar (all 5 tabs) |
| R4 | In-page tabs are `role=tab` without `aria-selected`, tablist or tabpanel wiring | 4.1.2 Name, Role, Value | Moderate | `div[role="tab"][aria-label="General"]` and `[aria-label="Modelos de IA"]`: `aria-selected=null`, `aria-controls=null`, no explicit `tablist`/`tabpanel`; AX tree synthesizes `tablist: tab "General", tab "Modelos de IA"` with no selected state. Clicking a tab scrolls a horizontal pager (`scrollLeft 0→1280`, `scrollWidth 2560`) rather than exposing a panel relationship | `/settings/user` — General / Modelos de IA |
| R5 | Theme selection is not programmatically exposed and not keyboard-operable | 4.1.2 Name, Role, Value (keyboard aspect also 2.1.1) | Moderate | `Cupcake` / `Serene Pulse` rows are plain `DIV`s (`role=null`, `tabindex=null`, no `aria-pressed/checked/selected`), absent from Tab order in the 26-stop walk; only visible `Activo` text (13 px, 2.51 contrast) plus border/color mark the active option. The commit control `Aplicar` is focusable but the selection cannot be changed by keyboard. Verified live: selecting Serene Pulse + `Aplicar` changes `--color-primary` `#A89880`→`#7A5834`, reverting works | `/settings/user` — Tema |
| R6 | Error-toast dismiss button has no accessible name | 4.1.2 Name, Role, Value | Critical | axe `button-name` (critical): target `#error-toast .ACiIqa_dismissButton`, html `<button class="ACiIqa_dismissButton"><div class="ACiIqa_dismissContent"><svg …>` — no text, no `aria-label`/`aria-labelledby`. Reproduced on Home scan; toast appears/disappears with the `social/friendships:listFriends` error | `/` — error toast |
| R7 | Toast container is `role=button` containing the dismiss button (nested interactive) | 4.1.2 Name, Role, Value | Serious | axe `nested-interactive` (serious): `#error-toast .ACiIqa_toast` has focusable descendants; AX tree shows `button "4 [CONVEX Q(social/friendships:listFriends" > button > img`. The wrapper receives keyboard focus when visible | `/` — error toast |
| R8 | Async error is not announced (no live region / alert semantics) | 4.1.3 Status Messages | Moderate | Query `[role="alert"],[role="status"],[aria-live]` returns **0** on `/` (with and without the toast in the DOM); the toast wrapper has no `aria-live` and `role=button` instead of `status/alert`. The failure is only visible, and auto-dismisses | `/` — error toast |

## Leads: verified or refuted

- **Icon-only/emoji buttons (social 👥, logo, avatar): accessible name present?** — **Social and logo verified named; avatar refuted (unnamed).** AX tree: `button "Abrir social": 👥` (`aria-label="Abrir social"`, 48×40) and `button "Ir al inicio": recuerdos` (96×26). The avatar is `div[tabindex="0"]` 48×40 with no role/name and is absent from the AX tree, yet is a focus stop in every keyboard walk (R1).
- **The active bottom tab is `disabled`: does any assistive tech state announce the current tab?** — **Verified: only `disabled` is exposed; no selected/current state.** Active tab `button[aria-label="Inicio"][disabled]` carries `aria-disabled="true"`, `tabindex="-1"`, `aria-selected=null`, `aria-current=null`; AX tree prints `button "Inicio" [disabled]`. Non-active tabs expose no state at all. Verified after keyboard activation for all four other tabs (R3).
- **Home summary cards: info buttons have very long accessible names; duplicate/verbose announcements and role correctness.** — **Verified: role and names correct, no duplicates, but verbose.** All 8 are real `button`s with unique `aria-label`s of 40–141 chars; each contains an unnamed `img`. Names describe the metric but every focus stop is a full sentence; the visible metric label is not part of the accessible name (P3, U4).
- **Settings theme picker and tablist: is the active theme/tab exposed (`aria-pressed`/`selected`/`current`) or color-only?** — **Refuted: not exposed.** Tabs are `role=tab` with no `aria-selected` (AX tree `tablist` shows no selection). Theme rows are roleless divs with no `aria-pressed/checked/selected`, absent from the Tab order; active state is only the visible `Activo` text + border/color. Selection is pointer-only (R4, R5).
- **Is there any keyboard-visible focus indicator in the shell at all?** — **Verified: yes, a UA-default focus ring exists for Tab focus.** Every Tab-focused control measured `outline: rgb(150, 87, 55) auto 1px` (blurred `rgb(0,0,0) none 3px`): back link, logo, social, avatar, tabs, info buttons, cards, quick actions, bottom tabs, `Aplicar`/`Copiar`/`Regenerar`/`Cerrar sesión`, settings input. No custom style is defined (`boxShadow: none`, border unchanged). Sole exception: the empty `#error-toast` focus stop shows `outline: none` (O3).
- **Theme contrast: Cupcake axe violations; is Serene Pulse one-click applicable/revertible so both can be scanned?** — **Verified: both themes fail and both were scanned live.** Cupcake: Home 16 `color-contrast` nodes (4.37/2.51), Settings 3 (4.25/4.37/2.51). Serene Pulse was applied (select row + `Aplicar`; `--color-primary` `#A89880`→`#7A5834`) and reverted back to Cupcake; Serene scans show Home 17 nodes (`#5f7a76` 4.21/4.27) and Settings 3 (4.08/4.21) (P1, P2). Note the selection itself required pointer clicks (R5).
- **`recuerdos, back` anchor reachable by keyboard on secondary finance routes?** — **Verified reachable.** On `/finance` and `/health` the visible `a[aria-label="recuerdos, back"]` (30×30, `tabindex="0"`) focuses with the same visible outline and navigates (`/finance`→`/`, `/health`→`/finance`). Same anchor also exists on `/` pointing to `/hogar`.

## Tally

**By severity (22 findings):**

| Severity | Count |
|----------|-------|
| Critical | 1 |
| Serious | 9 |
| Moderate | 6 |
| Minor | 6 |

**By POUR:**

| Principle | Count |
|-----------|-------|
| Perceivable | 4 |
| Operable | 5 |
| Understandable | 5 |
| Robust | 8 |

**Systemic pattern candidates:**

- **Theme-token contrast fails in both themes** — `subtext` (`#7a6f65`→4.37 / `#5f7a76`→4.21) and muted/primary (`#a89880`→2.51) fail on Home and Settings; token-level fix would clear most Perceivable findings.
- **Pointer-only, role-less interactive rows** — settings actions (`Aplicar`, `Copiar`, `Regenerar`, exports, filters, sync-log rows, `Cerrar sesión`) are `div[tabindex=0]` with no role, and the theme options are not focusable at all; neither keyboard operability nor button semantics are provided.
- **Navigation state is not programmatic** — bottom bar marks the current tab only with `disabled`/`tabindex=-1`, in-page tabs (`General`/`Modelos`, health/finance tabs) use `role=tab` without `aria-selected`, and the theme picker marks the active option only with text/color.
- **Shell-wide document/identity gaps** — no `<title>`, `lang="en"` over Spanish content, zero headings/landmarks and no skip link on every route.
- **Transient error toast is unusable for AT** — unnamed dismiss button (critical), nested interactive wrapper, no live region, raw Convex stack text.

## Limitations

- OAuth-only login (GitHub/Google via Convex Auth) cannot be scripted; the audit reused the existing Playwright MCP session and never cleared storage.
- Web target only; React Native native accessibility (iOS/Android) was not assessed.
- 200 % zoom used the CSS-zoom proxy (`document.body.style.zoom='2'`), which does not change `devicePixelRatio`/browser breakpoints like native page zoom; no horizontal overflow or control clipping was observed on `/` or `/settings/user` at that proxy.
- The `Modelos de IA` pane rendered empty in the live app (`scrollLeft` 1280, no visible content after 3 s); only its tab semantics could be audited.
- The error toast is transient/auto-dismissing; its findings were captured while visible (axe + AX tree + a screenshot) and may not reproduce on demand.
- Kept-mounted previous screens create duplicate hidden DOM copies of header controls (e.g. `Abrir social` ×4, back link ×3); visibility filters were used for measurements, but counts in raw files may include hidden duplicates.
- The ingestion secret is redacted in this document; the live value was never copied.
- Only the Cupcake/Serene Pulse pair was exercised; other token usages (success/danger/surface) were not individually probed beyond axe output.

## Raw results

- `/tmp/opencode/a11y-home/results/home.json` (axe Home, Cupcake)
- `/tmp/opencode/a11y-home/results/home-serenepulse.json` (axe Home, Serene Pulse)
- `/tmp/opencode/a11y-home/results/settings-general.json` (axe Settings General, Cupcake)
- `/tmp/opencode/a11y-home/results/settings-serenepulse.json` (axe Settings General, Serene Pulse)
- `/tmp/opencode/a11y-home/results/settings-modelos.json` (axe Settings Modelos de IA)
- `/tmp/opencode/a11y-home/results/home-keyboard.json`, `settings-keyboard.json`, `shell.json` (walks, targets, tab activation, theme/zoom experiments)
- Screenshots: `/tmp/opencode/a11y-home/home-zoom200.png`, `/tmp/opencode/a11y-home/settings-zoom200.png`, `/tmp/opencode/a11y-home/settings-modelos.png`
