# Accessibility Audit — Hogar & Social (`/hogar`, `/social`)

- **Date:** 2026-09-10
- **Commit:** `51ca1d42`
- **Environment:** Expo web at `http://localhost:8081`, live authenticated session (OAuth-only, Convex-backed) in the Playwright MCP Chrome profile; viewport 1280×800; axe-core 4.13.0 (tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`).
- **Method:** live in-page navigation (no storage resets, no independent browser); axe scan per state; keyboard Tab walks (30 stops on `/hogar`, 30+10 Shift+Tab on `/social`, 8-stop client-nav walk, 5-stop deterministic toast-host micro-test); Playwright `ariaSnapshot()` of the body; `getBoundingClientRect()` inventory of visible interactive elements; 200% CSS zoom proxy (`document.body.style.zoom='2'`); live-region query (`[role="alert"],[role="status"],[aria-live]`); computed contrast/language/name checks.
- **Scope:** 2 routes, 4 live axe scans (`/hogar` loaded, `/hogar` loading, `/social` error initial, `/social` error after retry) + 1 keyboard walk per state + 4 target inventories + 2 zoom checks. `/social` functional hub could not be reached: `social/friendships:listFriends` fails with "ran multiple paginated queries" (Convex) on every entry and after reload, so only its loading/error UI was audited. Raw results: `/tmp/opencode/a11y-hs/results/live_*.json` (+ screenshots).
- **Severity:** axe impact maps directly. Manual findings mapped to closest impact. WCAG 2.1 AA defines no target-size SC; sizes <44×44 / <24×24 CSS px are recorded as advisory (2.5.5 AAA; 2.5.8 is WCAG 2.2 and not applicable to 2.1 AA).

## Perceivable

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|-------|--------------------|----------|------------------------------------------|------------------|
| P1 | Text contrast 4.37:1 (< 4.5:1 required) on the recurring muted-text token | 1.4.3 Contrast (Minimum) | Serious | axe `color-contrast` ×5 on `/hogar`: `.items-center > .css-text-146c3p1[dir="auto"]:nth-child(2)` ("Mascotas, Quehaceres, Despensa", 13 px) and the 11 px labels of `button[aria-label="Inicio"\|"Finanzas"\|"Entreno"\|"Salud"] > … .r-maxWidth-dnmrzs`; all `#7a6f65` on `#f5f2eb` = **4.37** (expected 4.5). Same pair on the loading text "Descargando tus datos…" 12 px (`[role="progressbar"] > .css-text-146c3p1`) in the `/social` and `/hogar` loading scans. axe `color-contrast` incomplete ×2 (`/social` initial), ×3 (`/social` after retry), ×1 (`/hogar` loading) for states axe could not resolve (animated/duplicated hidden screens) | `/hogar` placeholder subtext + bottom tab bar labels; loading indicator on both routes |

## Operable

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|-------|--------------------|----------|------------------------------------------|------------------|
| O1 | Invisible 0×0 container is a repeated keyboard Tab stop with no focus indicator | 2.4.7 Focus Visible (also 2.4.3) | Serious | Deterministic micro-test on `/social`: Tab#1 and Tab#2 both focus `div#error-toast` — `rect [0,800,0,0]`, `position:absolute`, no `tabindex` attribute (`tabIndex` property −1), computed `outline: rgb(0,0,0) none 3px`, `matches(':focus')=true`, then Tab#3 = `body`. Reproduced in every walk (`live_social_full.json`, earlier `social_final_keyboard.json` Tab#1/#2 `vis=false`); still present after the toast visually dismisses (`.ACiIqa_toast` count 0, `#error-toast` host remains) | `/social` — dismissed error-toast host |
| O2 | No bypass mechanism, landmarks, or headings | 2.4.1 Bypass Blocks | Serious | axe `bypass` incomplete (serious) ×1 on `/social`; `headings: []` and `landmarks: []` on `/hogar` (query of `h1–h6,[role=heading]` and `main,nav,header,footer,[role=main/navigation/banner/contentinfo/region/search]`); keyboard users Tab through 4 bottom tabs + body before reaching header controls on `/hogar` | Both routes |
| O3 | Document has no title | 2.4.2 Page Titled | Serious | axe `document-title` (serious) on every scan (`<html lang="en">`, no `<title>`); `document.title === ""` on `/hogar` and `/social` | Both routes |
| O4 | Header touch/click targets below 44×44 px (advisory in WCAG 2.1) | 2.5.5 (AAA) / 2.5.8 (WCAG 2.2, n/a for 2.1 AA) | Minor | `getBoundingClientRect()` at 1280×800: `a[aria-label="recuerdos, back"]` **30×30**, `button[aria-label="Ir al inicio"]` **96.1×26**, `button[aria-label="Abrir social"]` **48×40**, avatar `div[tabindex="0"]` **48×40**. No visible target measured <24×24 | `/hogar`, `/social` header; bottom tabs are 256×56 |
| O5 | Focus is left on `body` after the `/social` route error replaces the screen | 2.4.3 Focus Order | Moderate | After activating `button[aria-label="Abrir social"]`, `document.activeElement` = `body` (rect `0,0,1280,800`); focus is not moved to the error heading, and the next Tabs land on the invisible `#error-toast` host before any readable control | `/social` — error transition |

## Understandable

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|-------|--------------------|----------|------------------------------------------|------------------|
| U1 | Page language is `en` while all content is Spanish | 3.1.1 Language of Page | Serious | `document.documentElement.lang === "en"`, `xml:lang` absent; all UI text Spanish ("Algo salió mal en Social", "Próximamente", "Descargando tus datos…", "Inicio/Finanzas/Entreno/Salud/Hogar"). axe does not flag because `en` is a valid tag | Both routes |

## Robust

| # | Issue | WCAG 2.1 criterion | Severity | Evidence (selector/measurement/axe rule) | Screen / control |
|---|-------|--------------------|----------|------------------------------------------|------------------|
| R1 | Error-toast dismiss control has no accessible name | 4.1.2 Name, Role, Value | Critical | axe `button-name` critical: target `#error-toast .ACiIqa_dismissButton`, html `<button class="ACiIqa_dismissButton"><div class="ACiIqa_dismissContent"><svg …>` — no text, no `aria-label`/`aria-labelledby` | `/social` — error toast |
| R2 | Interactive control nested inside a `role="button"` toast | 4.1.2 Name, Role, Value | Serious | axe `nested-interactive` serious: `#error-toast .ACiIqa_toast` = `<div class="ACiIqa_toast" role="button" tabindex="0">` contains the focusable dismiss button; AX tree shows `button "! [CONVEX …" > button > img` | `/social` — error toast |
| R3 | Header avatar control is an unnamed, roleless focusable `div` | 4.1.2 Name, Role, Value | Serious | `div[tabindex="0"]` 48×40 at (1232,12), `aria-label` null, no role; absent from `body.ariaSnapshot()` (only buttons/progressbar exposed); keyboard walks stop on an unnamed `div` (Tab#8 on `/hogar`, Tab#6 on `/social`) | Both routes — header avatar (→ `/settings/user`) |
| R4 | Loading `progressbar` elements have no accessible name | 4.1.2 Name, Role, Value | Serious | axe `aria-progressbar-name` serious ×2 per scan: `.css-view-g5y9jx > .css-view-g5y9jx[role="progressbar"]` and `div[aria-valuemax="1"]` have no `aria-label`/`aria-labelledby`; AX tree exposes `progressbar: progressbar: img; text "Descargando tus datos…"` | Loading indicators on both routes |
| R5 | Async failure is not announced; no live region/alert semantics | 4.1.3 Status Messages | Moderate | Query for `[role="alert"],[role="status"],[aria-live]` returns `[]` on `/social` right after the failure, after retry, and on `/hogar`; the error exists only as plain `div.css-text-146c3p1` text (`Algo salió mal en Social` + raw Convex stack trace). No retry/announce control exists | `/social` — error state |

## Leads: verified or refuted

- **Icon-only header 👥: accessible name present? Unlabeled header avatar?** — **👥 verified named; avatar verified unlabeled.** `ariaSnapshot()` exposes `button "Abrir social": 👥` (`aria-label="Abrir social"`, 48×40). The avatar is `div[tabindex="0"]` 48×40 with no `role`, no name, and is absent from the accessibility tree; keyboard walks land on an unnamed `div`.
- **Is there a keyboard-reachable way out of `/social` with the bottom bar hidden?** — **Verified, yes, in both entry modes.** With client-side history: `a[aria-label="recuerdos, back"][href="/hogar"]` (30×30) is reached at Tab#4 (after the two invisible `#error-toast` stops and `body`) and clicking it lands on `/hogar`. After a reload (no history): no back anchor exists, but header `button "Ir al inicio"` is Tab#4 and navigates home. The exit is reachable, but preceded by invisible focus stops (O1).
- **Error/empty states: announced via `role="alert"`/live region, or only visible? Is the placeholder informative?** — **Error: refuted (not announced).** Live-region scans are `[]` for the error and retry states; the failure is visible text only, including a raw Convex stack trace. **Placeholder: informative and present in the AX tree** as text `Próximamente / Mascotas, Quehaceres, Despensa` (present at load, so no live announcement required), but it has no heading/landmark.
- **Contrast of error text and placeholder text.** — **Error text passes:** `rgb(0,0,0)` on effective ancestor background `rgb(237,232,220)` (`#EDE8DC`) ≈ 17:1 (heading and stack-trace body). **Placeholder subtext fails:** "Mascotas, Quehaceres, Despensa" `#7a6f65` on `#f5f2eb` = 4.37 (axe), and the loading text "Descargando tus datos…" fails identically; the "Próximamente" line itself (20 px bold, `rgb(74,63,53)`) is not flagged. axe `color-contrast` remains incomplete on 2–3 nodes in `/social` scans (animated/hidden duplicate screens).

## Tally

**By severity (12 findings):**

| Severity | Count |
|----------|-------|
| Critical | 1 |
| Serious | 8 |
| Moderate | 2 |
| Minor | 1 |

**By POUR:**

| Principle | Count |
|-----------|-------|
| Perceivable | 1 |
| Operable | 5 |
| Understandable | 1 |
| Robust | 5 |

**Systemic pattern candidates**

- Shared shell gaps on both routes: empty `document.title`, `html lang="en"` over Spanish content, no headings/landmarks/skip link, and the 4.37:1 `#7a6f65` on `#f5f2eb` token recurring in placeholder, loading, and bottom-tab text.
- Unnamed roleless focusable controls recur in shared chrome (`div[tabindex="0"]` avatar, 48×40) and in loaders (`[role="progressbar"]` ×2 with no name), so state/identity is not exposed to AT.
- The error/toast layer is the weakest subsystem: `role="button"` toast with a nested unnamed dismiss button (axe `button-name` + `nested-interactive`), an invisible 0×0 focusable host left in the tab order, no live-region announcement, focus left on `body`, and no retry control.
- Advisory small header targets (30×30 back link, 96×26 "Ir al inicio", 48×40 "Abrir social"/avatar) are consistent across routes.

## Limitations

- Sign-in is OAuth-only; testing was limited to the pre-authenticated MCP Chrome profile. No storage was cleared and no independent browser/session was launched.
- `/social` functional content (friends/invites) was unreachable: Convex `social/friendships:listFriends` errored on first entry with "ran multiple paginated queries", and one reload retry produced the same error with a new request ID. Only the loading and error UI could be audited; unreachable content is not itself a finding. No in-app retry control exists, so recovery was tested via page reload.
- The error toast auto-dismisses within seconds; its live rendered box (e.g., dismiss-button size) could not be measured, and its semantics are evidenced from the axe node snapshots (`ACiIqa_toast`, `ACiIqa_dismissButton`).
- Web target only; React Native native accessibility (iOS/Android APIs) was not assessed.
- 200% zoom was approximated with `document.body.style.zoom='2'` (CSS zoom proxy), not browser page/text-only zoom or OS magnification: `scrollWidth === clientWidth` (1280/1280) and no overflowing elements on either route, but real reflow may differ.
- axe + DOM/AX-tree inspection cannot confirm actual screen-reader output (NVDA/JAWS/VoiceOver); findings rely on computed names/roles/states.
- Expo Router keeps previously visited screens mounted under `aria-hidden="true"` (3 duplicate "Abrir social" buttons, 17 zero-size `[tabindex]` nodes); they were excluded from findings because they are hidden from AT and not keyboard-reachable.
