# Accessibility Summary — Read-Only Audit (WCAG 2.1 AA, Expo web)

- **Date:** 2026-09-10
- **Commit:** `51ca1d42`
- **Scope:** Live Expo web app at `http://localhost:8081` (react-native-web DOM), authenticated dev session, Convex-backed data.
- **Method:** axe-core 4.13.0 (tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`) injected into the live page; Playwright MCP keyboard walks with focus-indicator style captures; accessibility-tree snapshots; touch-target bounding boxes; 200% CSS-zoom proxy. Per-domain audits:
  - [ACCESSIBILITY_AUDIT_finance.md](./ACCESSIBILITY_AUDIT_finance.md)
  - [ACCESSIBILITY_AUDIT_fitness_health.md](./ACCESSIBILITY_AUDIT_fitness_health.md)
  - [ACCESSIBILITY_AUDIT_hogar_social.md](./ACCESSIBILITY_AUDIT_hogar_social.md)
  - [ACCESSIBILITY_AUDIT_home.md](./ACCESSIBILITY_AUDIT_home.md)
- **Navigation evidence:** [NAVIGATION_STRUCTURE_MAP.md](./NAVIGATION_STRUCTURE_MAP.md)
- **Format note:** the canonical skill file `/mnt/skills/plugins/design:accessibility-review/SKILL.md` was untraversable on this machine (mount dir `drw-r--r-- root:root`, no execute bit). All four audits used the requested POUR table format (WCAG criterion + severity) instead. No fixes are proposed here.

## Totals by severity

| Domain group | Critical | Serious | Moderate | Minor | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Finanzas | 1 | 12 | 7 | 0 | **20** |
| Fitness + Health | 1 | 10 | 3 | 1 | **15** |
| Hogar + Social | 1 | 8 | 2 | 1 | **12** |
| Home + shell + Settings | 1 | 9 | 6 | 6 | **22** |
| **Total** | **4** | **39** | **18** | **8** | **69** |

By principle: Perceivable 13, Operable 23, Understandable 11, Robust 22.

Critical findings (one per domain): form controls with no labels on `/workouts` (`label`, 6 nodes); the Convex error-crash on `/finance/accounts` → Cuentas chip ("Maximum update depth exceeded", blank page); the unnamed error-toast dismiss button (axe `button-name`); and the same unnamed dismiss button reproduced from Home. The social error that produces that toast is itself a product bug (`social/friendships:listFriends` "ran multiple paginated queries").

## Systemic issues (3+ domains)

| # | Pattern | Domains | Evidence | Typical criterion / severity |
| --- | --- | --- | --- | --- |
| S1 | **Theme-token contrast fails in every theme and every domain** | Finanzas, Fitness+Health, Hogar+Social, Home | Cupcake: `#7a6f65` on `#f5f2eb` = 4.37, on `#f2efe6` = 4.25, on `#efebe0` = 4.11; positive values `#6b8e6b` = 3.29; muted `#a89880` = 2.51. Serene Pulse: `#5f7a76` on `#f5f4f1` = 4.21/4.27, on `#f5f0e8` = 4.08. Hits card subtext, chip/tab labels, bottom-nav labels, amounts, loading text, theme "Activo" badge | 1.4.3, Serious (highest axe node count of any rule: up to 93 nodes on one screen) |
| S2 | **Interactive `div[tabindex=0]` Pressables without a role** — `aria-label` is ignored, controls announce as generic or vanish from the AX tree | Finanzas (R1, every screen), Fitness+Health (R1/R2), Home/Settings (R2), Hogar+Social (R3 avatar) | axe `aria-prohibited-attr` on every screen (examples: `div[aria-label="Editar"]`, `Ver cuentas`, `Ver préstamos`, `Compartir`, settings `Aplicar`/`Copiar`/`Cerrar sesión`, theme rows); icon-only workout edit/delete, month arrows, goal edit, header avatar have no name at all. Keyboard activation often works (Enter on `Ver cuentas` navigated) but semantics do not | 4.1.2, Serious |
| S3 | **Navigation/selection state is not programmatic** — same root cause as the state-only tabs in the nav map | All 4 groups | Inner tabs: `aria-selected=null`, `aria-controls=null`, zero `[role=tabpanel]`, inactive panes mounted and tabbable (pager desync on `/workouts`); bottom bar's current tab is exposed only as `button[disabled]` + `tabindex=-1`, no `aria-current/selected`; budget view modes, recurring filters, medication chips, theme rows have no `aria-pressed/checked/selected` — selection is fill-color only | 4.1.2 / 1.4.1, Serious-to-Moderate |
| S4 | **Unnamed icon-only controls, incl. the shared header avatar on every route** | All 4 groups | `div[tabindex=0]` 48×40 avatar: no role/name, absent from AX tree, yet a focus stop on `/`, `/finance`, `/health`, `/hogar`, `/social`; workout-card edit/delete (46×44), calendar arrows (28×20), collapse chevron, goal edit also unnamed | 4.1.2 / 1.1.1, Serious |
| S5 | **Shell-wide document identity gaps** — empty `<title>`, `lang="en"` over Spanish UI, no headings, no landmarks, no skip link | All 4 groups | axe `document-title` on every scan; `documentElement.lang="en"`; `h1–h6/[role=heading]` count 0, landmark count 0; axe `bypass` incomplete everywhere | 2.4.2 / 3.1.1 / 2.4.1 / 1.3.1, Serious |
| S6 | **Small touch/click targets** (advisory under WCAG 2.1 AA) | All 4 groups | Month nav 24×22 and 28×20; back link 30×30; logo 96×26; social/avatar 48×40; info buttons 26×26; settings filter chips 38 high. Finance also had 4 targets <24 on `/finance`; 127 of 146 targets <44 in budget Planificación | 2.5.5 (AAA) / 2.5.8 (2.2), Moderate-to-Minor |

Additional multi-domain patterns (2 domains each): **error/toast layer unusable for AT** (unnamed dismiss button, nested interactive `role=button` toast, no live region, focus left on `body`, invisible 0×0 `#error-toast` tab stops — Home + Hogar/Social); **focus not managed on navigation** (activeElement = `body` after bottom-tab or error transition — Home + Hogar/Social; modal does not restore focus — Fitness+Health); **grids/calendars lack table/grid semantics and keyboard cell navigation** (108-cell annual budget grid with empty category names, recurring/previsión grids, workouts calendar — Finanzas + Fitness+Health); **unlabeled form inputs** named only by placeholder/sample value ("88", "2000", "50", "3", "10", switch unnamed — Fitness+Health + Home).

## One-offs / domain-specific (not systemic)

- Finanzas: untranslated i18n keys leak into accessible names (`finance.previous_year`, `common.expand`); inert tabs block Movimientos/Patrimonio Configuración entirely; progressbars without names; the only reproducing navigation crash (accounts → Cuentas chip).
- Fitness+Health: editor dialog has no accessible name and leaves the background in the AX tree; weight-trend SVG has no `role="img"`/name/equivalent.
- Home/Settings: theme picker is pointer-only (keyboard cannot change the theme); verbose 40–141-char info-button names; raw Convex error text shown in the toast.
- Hogar/Social: `/social` functional hub was unreachable (Convex pagination error), so only its loading/error UI was audited.

## Cross-reference: navigation gaps and accessibility gaps sharing a root cause

| Nav-map finding | Accessibility finding | Root cause | Where |
| --- | --- | --- | --- |
| Health, Workouts, Settings and Finance's inner tabs are state-only, no URL, `scrollLeft` pager, state lost on reload/back | S3: no `aria-selected`/`tabpanel`, inactive panes mounted and tabbable, selection color-only, focus order desyncs from the visible pane | Tabs implemented as a scroll pager with local `useState`, not as router state + ARIA tabs | `/finance` inner, `/finance/budget`, `/finance/wealth`, `/workouts`, `/health`, `/settings/user` |
| Bottom tabs/chips use history **replace**; Back does not walk the tab chain; current tab rendered `disabled` | S3: current tab exposed only as `disabled`, skipped by Tab (`tabindex=-1`), no `aria-current`; nav changes leave focus on `body` | Hand-rolled tab bar with no route/selection semantics | GlobalTabBar; Finance chips |
| Overflow chevron `›` scrolls the chip strip; hidden chips stay off-screen focusable | Finance O4: focus moves to an off-screen chip (`left 320`, `scrollLeft 0`), chevron is a role-less unnamed `div` with no `aria-expanded`, so SR users get no indication more tabs exist | Scroll container + decorative chevron with no disclosure semantics | `/finance` at 390px |
| Secondary screens reached via `router.push` (accounts, loan detail); deep links work | Focus resets to `body` after navigation; no `<title>`; no focus placement or announcement of the new screen | No focus management/route announcement layer | `/finance/accounts`, `/finance/loans/<id>`, bottom tabs |
| `/social` errors (Convex `listFriends`); error surfaced as transient toast only | Home R6–R8 + HS R1/R2/R5: toast has no live region, unnamed dismiss button, nested interactive wrapper, raw stack text, focus left on `body` | Error state rendered as a styled toast, not as an announced status/alert | `/`, `/social`, `/hogar` loading |
| Rows that push/drag (loan rows, recurring items, savings goals) are pointer-only `cursor:pointer` elements | No role/name on loan rows; no drag affordance or keyboard reorder alternative found in DOM | Pressable rows without button semantics; no accessible reorder control | Recurrentes, Wealth, Workouts routines |
| Tables/grids are custom `div` layouts | No `table`/`grid` roles, no cell-to-header association (budget cell names even omit the category), 108-cell tab-stop wall, no arrow-key model | Custom visual grids without semantic markup | Budget Planificación, recurrentes grid, workouts calendar |

## Coverage and limitations

- Audited live: `/`, `/finance` (+ budget 4 view modes, wealth, recurrentes incl. annual grid, configuration/accounts, categories, stores, loan detail), `/workouts` (Entreno/Rutinas + editor modal), `/health` (Resumen/Historial/Configuración), `/hogar`, `/social` (loading/error only), `/settings/user` (General/Modelos de IA). Both Cupcake and Serene Pulse themes were scanned live.
- Not audited: native iOS/Android accessibility APIs; real screen-reader output (NVDA/JAWS/VoiceOver); real browser zoom (CSS-zoom proxy used); modal/form flows outside the fitness editor; `/social` functional content (blocked by the Convex error).
- The audit was read-only: no app code, routes, or screens were modified. Only `docs/` files were added, plus `@axe-core/playwright` as a devDependency for tooling (not app code).

## Remediation status (2026-09-10, branch `a11y/batch-1-tab-semantics`)

Live axe WCAG 2.1 A/AA scan after the implemented work: **zero violations** on `/`, `/finance`, `/workouts`, `/health`, `/settings/user`, `/finance/budget`, `/finance/recurrentes`. Systemic findings:

- **S1 contrast** — theme tokens corrected (cupcake subtext/success/primary/danger, modern outline) with a computed-ratio unit test; opacity-blended workout text (`DayCard`, `SetRow`) no longer drops below AA.
- **S2 role-less controls / S4 names** — shared `Button`/`IconButton`/`Chip`/FAB roles; header avatar, finance quick actions, workout/routine/settings icon controls named; progressbars named.
- **S3 programmatic selection** — `SwipeableTabs` exposes `aria-selected` + `tabpanel`/`aria-controls`/`aria-labelledby`, roving tabindex, Arrow/Home/End, and `inert` inactive panes; bottom bar and finance chips expose `aria-current` and are no longer `disabled`; selection controls expose pressed/selected.
- **S5 shell** — `lang="es"`, per-route `<title>`, `main`/`banner`/`navigation` landmarks, skip link, focus placement on route change.
- **C5 error surface** — `RouteErrorBoundary` localized message, `role="alert"` live region, focus, retry; async social errors announced.
- **D2 charts** — bubble graphics and weight-trend bars expose programmatic names/summaries.
- **N4 deep links** — health/workouts/settings tab state is URL query state with push-per-change and Back/Forward restore (Batch 2).
- **N4 finance (Batch 3)** — finance inner tabs (`?tab=`) and budget view modes (`?view=`) are URL state with push-per-change; the finance Slot-unmount crash (audit R5) is fixed; health/workouts/settings share the extracted `shared/navigation/useUrlTab`.

Batch 3 re-scan: same zero-violation result on the URLs above except two pre-existing, out-of-scope states: `/finance/budget` bubble/list once the bubble canvas renders data (hardcoded bubble-palette contrast, theming §3 pain point 5) and `/workouts?tab=routines` (unlabeled routine inputs — the existing critical `label` finding, previously hidden behind the inert inactive pane).

Pending: **S6** target sizes (advisory), **D1** grid/calendar semantics, **D3** drag-reorder keyboard alternative.
