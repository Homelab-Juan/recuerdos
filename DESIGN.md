# Design — UX and UI principles

- **Status:** principles *Accepted*; screens are **not** designed yet
  ("do not prematurely design every screen"). Implemented UI today:
  M6 auth screens + M7/M9 finance panel (single-scroll, no client
  router yet — `web/src/App.tsx`, `web/src/finance/`), M10.9 Health
  dashboard (`web/src/health/`, reached from the authenticated
  Finance|Health sub-navigation; Finance stays mounted underneath),
  plus the dev-only slice-2 PoC panel. Information architecture reconciled
  M10.2 (2026-12-13) and scope-aligned M10.2.1 (2026-12-13): six
  near-term destinations (§2) — Kitchen removed from the near-term
  navigation (deferred future exploration, §2); router adoption is a
  prerequisite shell slice (U-66), not yet implemented.
- Companions: [PRODUCT.md](PRODUCT.md), [OFFLINE_AND_SYNC.md](OFFLINE_AND_SYNC.md)
  (truthful sync states), [SECURITY_AND_PRIVACY.md](SECURITY_AND_PRIVACY.md)
  (visual markers must not leak).

## 1. Platform and component approach

- **One responsive PWA** for mobile and desktop; installable, Home-Screen
  launchable (iOS behaviour gated by Milestone 3 — never promised before
  validation).
- **Mantine-first:** reuse Mantine components, hooks, theme, and its
  accessibility primitives before any custom control (AGENTS.md §4).
  Custom components need a Mantine-gap justification in the implementing
  PR. Current pins: `@mantine/core`/`@mantine/hooks` 9.9.1
  (`web/package.json`).
- **TanStack DB is the data layer:** screens read/write collections via
  the offline architecture (OFFLINE_AND_SYNC); ad-hoc `fetch` in
  components is limited to endpoint shims feeding collections (as the PoC
  does) — no parallel component-level data fetching patterns.

## 2. Responsive principles

- **Mobile-first interaction** (touch targets ≥ platform guidance,
  single-column flows, bottom-reachable primary actions) **without
  sacrificing desktop efficiency** (dense tables/lists, keyboard flows,
  multi-pane where the viewport genuinely allows).
- Breakpoints: use Mantine's theme breakpoints (do not invent a parallel
  pixel system); layout switches are component-level, content model is
  identical across sizes.
- Navigation (M10.2 IA as scope-aligned by M10.2.1; M7 shipped a
  single-scroll finance panel and dedicated routes do **not** exist
  yet — adopting a client router is a breaking shell migration,
  U-66): exactly six near-term primary destinations
  *Home · Finance · Training · Health · Assistant · Settings*.
  **Kitchen is not a near-term navigation destination** (M10.2.1:
  Kitchen/Grocy/Mealie/Cookidoo are deferred future exploration, not
  permanently excluded; no placeholder Kitchen destination is shown).
  Each domain owning its sub-navigation inside its pages (never an
  expanding global tree). One nav model, two densities: persistent
  `AppShell.Navbar` on desktop, off-canvas via header `Burger` on
  mobile — no separate bottom bar in v1. Domain nav entries are
  registered statically only when their slice ships (no placeholder
  destinations); shell aggregates pending/conflict counts across
  domains without importing domain internals. Shared/household
  sections remain visually distinct from the member's private sections
  (§4). Full IA + shell structure: discovery §3
  ([docs/personal-life-workspace-discovery.md](docs/personal-life-workspace-discovery.md))
  — retained as historical research; its Kitchen destination/routes
  are superseded for the near term by this paragraph (M10.2.1).

## 3. Design tokens and theming

- Tokens come from the Mantine theme (colours, spacing, radii, shadows,
  font stack). Product tokens are limited to semantic roles (surface,
  danger, sync-pending, private/shared markers) — no bespoke palette
  sprawl. Dark mode: Mantine colour-scheme support is the baseline;
  exact default *Unresolved* (follow system is proposed, U-27).
- Typography: system font stack via Mantine defaults (no webfont download
  dependency) unless a future design pass decides otherwise with evidence.

## 4. Shared vs private — visual language without leaks

- The **owner** sees their private accounts/records badged/hued as
  *Private* (explicit label, not colour alone — colour-only fails
  accessibility and greyscale printing).
- The **other member** never sees private names, badges, counts, or
  placeholders: a shared-side cross-visibility transfer leg renders as an
  ordinary shared inflow/outflow (amount/date/description of the shared
  leg only), with **no** "Transfer" badge, "to a private account" text,
  lock icon implying a hidden counterpart, or redacted row
  (SECURITY §4.2, resolved in M8/ADR 0010: the "Transfer" badge with
  counterpart name is shown only to viewers who see both legs).
  Absence in the data must become absence in the UI — the component
  receives only authorized DTOs.
- Transfer-creation UX previously warned the creator about the residual
  disclosure (SECURITY §4.1). That explainer was removed from the final-user
  UI at the product owner's request; the server-side disclosure rules are
  unchanged (shared-leg viewers still see only amount/date of the shared
  leg, never the private counterpart).
- Aggregates label their scope whenever a figure mixes or excludes
  private data for the *owner's* view (e.g. "Shared only", "Including
  your private accounts").

## 5. Truthful states (mandatory patterns)

Every data surface handles, at minimum:

| State | Principle |
|---|---|
| Loading | Skeleton/spinner with reserved layout; never a fake-empty list while a bounded restore/fetch is pending (OFFLINE §4 `initialRender`) |
| Empty | Honest empty state + the primary action (e.g. "Add account"); distinguish "none exist" from "none visible to you" by *not showing private-derived hints* |
| Error | Actionable message with request ID where helpful; retry affordance for transient failures; generic server detail (no leaked payloads) |
| Offline / pending sync | The PoC-derived vocabulary is normative: *saved on this device (queued)* → *syncing* → *synchronized*; conflicts and failures are first-class badges with resolution actions (OFFLINE §§5–6). Pending state is leader-local — tabs must not imply cross-tab pending visibility (OFFLINE_AND_SYNC §2.2) |
| Storage unavailable | Blocking banner + disabled mutations with the PoC wording pattern ("Offline storage unavailable — changes will NOT be saved durably", OFFLINE §5) |
| Session expired/revoked | Calm re-login flow that preserves the work-in-progress form where safe, and re-applies the logout-with-pending policy (OFFLINE §7) — never a silent discard or cross-user replay |
| Offline pending (M9 implemented) | Rows queued offline carry a text "Pending sync" badge (never colour alone); queued count + connectivity are shown in the Settings tab (the household card also lives there; neither is Finance-view chrome, nor is the "saved on this device first" explainer, removed at the owner's request); totals are labelled with their last-sync time and "may be stale"; queued changes are explicitly *not* included in totals until synchronized |
| Conflict (M9 implemented) | Red conflict card showing your intended values vs the current server version (fetched via the authorized endpoint), with Discard / Re-apply-on-latest-revision actions; never a silent overwrite |
| Logout with pending (M9 implemented) | Online: sync-now/stay modal (logout blocked). Offline: discard modal listing count + operation types with two-step confirmation. No "leave queued" option. The gate must aggregate **all** domains' queues — finance-only counting becomes a data-loss bug the moment a second offline domain exists (discovery §3.2) |
| External source stale / unavailable (M10.2 vocabulary, retained generally; applies when training/health external projections land) | Every externally sourced card/widget shows *source · as-of · state*: **current**, **stale** (labelled with as-of + age, greyed), **unavailable** (last-known shown with as-of, or honest empty if never synced), **partial**. One source down never blocks Home or another domain; cached external data is never presented as current; unknown quantity ≠ 0. States in text, never colour alone |
| Planned vs actual (M10.2 vocabulary; post-Training-v1) | Planned, fulfilled, skipped, rescheduled, and *unknown* (e.g. unreadable imported detail) are distinct labelled states; planned-not-observed is never shown as 0 or as failure by implication |

## 6. Forms and transaction entry

- Fast capture is the core loop: account, amount (integer minor units via
  currency-aware input formatting — floats only as display editing, parsed
  to exact minor units), date (defaults to household-today), category/
  payee/tags, description. Splits and transfers are explicit modes, not
  hidden gestures.
- Client-side validation mirrors server rules for responsiveness but the
  server remains authoritative (errors surface through the outbox
  classification OFFLINE §5, and permanent failures become visible
  conflicts, not vanished entries).
- Destructive actions (delete, discard pending, revoke) require explicit
  confirmation naming the consequence; financial deletes explain the
  tombstone visibility effect for shared records.
- Money entry must handle currency exponents (JPY-safe) — input parsing is
  tested per exponent class (TESTING_STRATEGY).

## 7. Accessibility

- Mantine primitives provide focus management, ARIA, and keyboard support;
  product code must not remove them (no `div onClick` controls, visible
  focus, labelled inputs, sufficient contrast in both colour schemes).
- Sync/privacy states are conveyed in text, never colour alone (§4).
- PWA install/offline affordances are announced politely (`aria-live`) —
  pending/sync changes must not spam screen readers; status summaries on
  demand are preferred over chatty live regions.
- Accessibility checks (keyboard walkthrough, contrast) join the E2E suite
  at finance-core (TESTING_STRATEGY); WCAG 2.2 AA is the proposed target
  (U-28 for owner confirmation).

## 8. Out of scope for this document

Screen-by-screen layouts, iconography, illustrations, and brand assets.
Each milestone designs its own screens against these principles in its
implementing PRs; deviations require an ADR or a DESIGN amendment in the
same change.
