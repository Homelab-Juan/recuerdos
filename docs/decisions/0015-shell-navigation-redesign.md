# ADR 0015 — Shell and domain-navigation redesign

## Status

Accepted — owner-approved redesign (2026-12-13). Normative detail for
the implementation lives in [docs/redesign/SPEC.md](../redesign/SPEC.md)
as amended by [docs/redesign/DECISIONS.md](../redesign/DECISIONS.md)
(D1–D10) and [docs/redesign/ADDENDUM-1.md](../redesign/ADDENDUM-1.md)
(A5–A9); execution order and status in
[docs/redesign/PROGRESS.md](../redesign/PROGRESS.md). Implementation
is in progress on branch `redesign/shell-2.0` (tasks 00–20); this ADR
records the decisions, not completion. This ADR supersedes the
shell/navigation mechanics of DESIGN.md §2 (M10.2/M10.2.1) and
confirms DESIGN.md §3's font direction. DESIGN.md §4 (shared/private
visual language), §5 (truthful states) and §6 (forms/entry) are
unchanged and remain binding.

## Context

- M10.2/M10.2.1 reconciled a six-destination IA (*Home · Finance ·
  Training · Health · Assistant · Settings*), `AppShell.Navbar` +
  header `Burger` navigation, explicitly no bottom bar in v1, and
  deferred client-router adoption as prerequisite slice U-66.
- What shipped instead (M7/M9/M10.9, still current at the split):
  no client router; view-state navigation in `web/src/App.tsx`
  (Finance|Health segmented control, header gear, mixed Settings
  stack); single-scroll Finance and Health panels with inline forms.
- The owner approved a shell/navigation redesign (SPEC +
  DECISIONS D1–D9, amended A5–A9/D10) that conflicts with those
  mechanics. Per AGENTS.md §1, the conflict is recorded here before
  code changes, and DESIGN.md §2/§3 are amended in the same change.

## Decision

### D1. Shell IA: topbar domains, per-domain navbar, global Settings separate

One always-visible 56px topbar holds the wordmark and the domain
links (active domain highlighted, 8px accent dot per domain), a
truthful API status pill, and a user menu (initial avatar, username;
Settings + Log out). The standalone gear and Log out header buttons
are removed. Each domain owns a 48px navbar under the topbar with
its sections (icon + label, active tab full-contrast with a 2px
accent underline and `aria-current="page"`); the last tab is that
domain's Settings, right-aligned, holding only that domain's
configuration. Global Settings (`/settings`: Household, Appearance,
This device, Account) is a separate page, never mixed into a domain.

### D2. Mobile shell: kebab panel, bottom tab bar, primary action

Below Mantine's `sm` breakpoint (48em/768px): the topbar shows the
wordmark, the current domain (dot + name) and a 44px kebab opening a
scrim panel (DOMAINS with active check; ACCOUNT with signed-in user,
API status, Global settings, Log out; 52px rows). The domain navbar
becomes a fixed bottom tab bar (68px + safe-area inset, four
registry items, icon above 11px label, active in the domain accent).
A 56px round primary-action button (Finance: Add transaction) sits
above the tab bar where the page registers one. Native apps, when
they exist, use native header/tabs fed by the same registry.

### D3. One typed registry drives routes and navigation

A single typed registry (domain key, label, accent token, ordered
sections with label, icon and route) is the only enumeration of
routes; topbar, navbar, tab bar and kebab all render from it. Routes
are param-free: `/finance/summary|transactions|accounts|settings`,
`/health/summary|trends|measurements|settings`, `/settings`.
`/finance` and `/health` redirect to their summary; `/` redirects to
the last-used domain summary (offline last-mode hints, non-secret),
else the Finance summary; unknown paths redirect to the default
summary. `/invite/:token` is matched before the registry and is not
a registry route; login and the dev-only PoC panel are not routes
either. Detail views (a measurement, an account, a transaction edit)
open as sheets, not routes. The router is hand-rolled on the History
API (`useRoute()`/`navigate()`/`AppLink`, popstate + scroll reset +
focus to the page `<h1 tabindex={-1}>` with an aria-live
announcement) — no new dependency; react-router is revisited only if
a future route needs params. A future domain is one registry entry;
unshipped domains are never placeholder destinations. Kitchen
remains a deferred future exploration (unchanged).

### D4. Forms live in sheets

Create/edit forms open in sheets (Mantine Drawer: right, 440px, on
desktop; bottom on mobile; scrim; Esc closes; focus trapped and
returned to the trigger; labelled dialog) and are never inline on
overview pages. Route navigation uses real anchors, never Mantine
Tabs panel semantics. Spec-silent finance features are preserved by
placement, not dropped: transfers are a third segment of the Add
sheet (Expense | Income | Transfer) with ADR 0010's projection
semantics intact, and categories/groups/stores CRUD moves to
Finance Settings.

### D5. Tokens through the Mantine theme; system font stack

SPEC tokens map onto the Mantine theme (`createTheme` + CSS
variables; no hardcoded hex in components): dark values verbatim
(bg/topbar/surface/surface-2/border, text roles, per-domain accents
Finance `#5FD4B8` / Health `#F29B8B`, neutral global primary,
status/chip/danger palettes, radii card 14 / control 10 / chip
pill, page padding 32/16, gaps 16/24, touch targets ≥44px), light
theme derived role-by-role at ≥4.5:1 text contrast, Auto kept. The
active accent switches via `data-domain` on the shell root.
Typography is the system font stack behind one `--font-sans` token
(DESIGN.md §3 confirmed; the spec's Inter is superseded, with a
one-line swap path to self-hosted Inter later). Tabular numerals
for all money and metrics (formatters unchanged). Motion respects
`prefers-reduced-motion` (component-library defaults only).

### D6. Unchanged invariants

UI-only: no data-schema, sync, API-contract or auth changes. The
server remains authoritative; TanStack DB collections remain the
client data layer (behavior-preserving provider lifts precede page
splits); private/shared markers stay textual and leak-free
(DESIGN.md §4, ADR 0007/0010); truthful states incl. offline queue
states and the logout-with-pending gate are preserved (ADR 0011);
locales stay formatter-based with copy behind the typed `t()`
dictionary seam (no i18n framework — recorded deviation in
docs/redesign/FINDINGS.md). E2E stays green at every commit;
real-iPhone validation of the new shell is recorded pending the
owner's run (docs/redesign/owner-iphone-checklist.md, task 09).

## Alternatives considered

- **Keep the M10.2 shape** (AppShell.Navbar + Burger, six
  destinations, no bottom bar): rejected — the shipped state-based
  shell already diverged from it, and the owner-approved spec
  decides topbar + domain navbar + mobile tab bar; unbuilt
  destinations (Home/Training/Assistant) would be placeholder
  navigation, which both IA generations forbid.
- **Add react-router**: rejected for now — routes are static and
  param-free, the server already serves the SPA shell for client
  routes, and AGENTS.md §3 prefers existing/platform capabilities
  over a new dependency for a nine-route table. Revisit if a route
  ever needs params.
- **Mantine Tabs for section navigation**: rejected — Tabs carry
  panel/tablist semantics; route links need anchors with
  `aria-current="page"`.
- **Self-hosted Inter now**: rejected — DESIGN.md §3's system-stack
  rule stands; `--font-sans` keeps the swap one line away.
- **Detail routes** (`/health/measurements/:id` etc.): rejected —
  details are sheets (D4), keeping routes param-free and deep-link
  surface minimal.

## Consequences

- DESIGN.md §2 and §3 are amended in the same commit as this ADR
  (this task); §1/§4/§5/§6 unchanged except the status preamble's
  IA pointer. The root DECISIONS.md index gains this row.
- U-66 (router prerequisite) is answered by D3; the shell migration
  ships through the docs/redesign task sequence (00–20) on
  `redesign/shell-2.0`, with e2e updated task-by-task and full
  gates at tasks 03/11/15/19/20.
- Superseded shipped UI (segmented switcher, header gear, mixed
  Settings stack, inline overview forms, Finance-stays-mounted
  workaround) is removed by those tasks; the offline hints and
  login/invite/PoC coexistence rules are pinned in
  docs/redesign/FINDINGS.md §6.
- If a future domain needs param routes or a webfont, those are new
  decisions (amend this ADR); they are not implied by this one.
