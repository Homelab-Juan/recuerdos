# Design — UX and UI principles

- **Status:** principles *Accepted*; screens are **not** designed yet
  ("do not prematurely design every screen"). The implemented UI today is
  the slice-1 shell (Mantine `AppShell` + health card in `web/src/App.tsx`)
  plus the slice-2 PoC panel — neither is a product screen design.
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
- Navigation (proposed IA; M7 shipped a single-scroll finance panel —
  dedicated routes remain a UX refinement):
  primary destinations *Overview · Transactions · Accounts · Reports ·
  (future) Workouts · Health · AI · Settings*; shared/household sections
  visually distinct from the member's private sections (§4).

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
- Transfer-creation UX warns the creator: "The other household member
  will see this shared-account movement (amount/date) but not the private
  destination. Avoid identifying details in the shared description."
  (SECURITY §4.1 residual disclosure.)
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
| Offline pending (M9 implemented) | Rows queued offline carry a text "Pending sync" badge (never colour alone); header shows queued count + connectivity; totals are labelled with their last-sync time and "may be stale"; queued changes are explicitly *not* included in totals until synchronized |
| Conflict (M9 implemented) | Red conflict card showing your intended values vs the current server version (fetched via the authorized endpoint), with Discard / Re-apply-on-latest-revision actions; never a silent overwrite |
| Logout with pending (M9 implemented) | Online: sync-now/stay modal (logout blocked). Offline: discard modal listing count + operation types with two-step confirmation. No "leave queued" option |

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
