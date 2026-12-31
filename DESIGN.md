# Design — UX and UI principles

- **Status:** principles *Accepted*; screens are **not** designed yet
  ("do not prematurely design every screen"). Implemented UI today:
  M6 auth screens + M7/M9 finance panel (single-scroll, no client
  router yet — `web/src/App.tsx`, `web/src/finance/`), M10.9 Health
  dashboard (`web/src/health/`, reached from the authenticated
  Finance|Health sub-navigation; Finance stays mounted underneath),
  plus the dev-only slice-2 PoC panel. Shell/navigation IA is decided
  by [ADR 0015](docs/decisions/0015-shell-navigation-redesign.md)
  (registry-driven topbar + domain navbar + mobile bottom tab bar;
  Finance/Health domains today) and implemented by the task sequence
  in [docs/redesign/](docs/redesign/README.md) — in progress, not yet
  shipped. Kitchen stays a deferred future exploration (§2). The
  client-router prerequisite (U-66) is answered by ADR 0015.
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
- Navigation (decided by
  [ADR 0015](docs/decisions/0015-shell-navigation-redesign.md);
  implementation sequence: [docs/redesign/](docs/redesign/README.md)):
  one always-visible topbar holds the domain links; each domain owns
  a navbar of its sections directly underneath (desktop), and its
  own Settings section holds only that domain's configuration.
  Global Settings is a separate page, never mixed into a domain.
  Below Mantine's `sm` breakpoint the domain navbar becomes a fixed
  bottom tab bar, and domain/account switching moves to the header
  kebab panel. Routes and nav render from one typed domain registry
  (domain key, label, accent token, ordered sections with icon and
  route): a future domain is one registry entry, registered only
  when its slice ships (no placeholder destinations). Client routes
  are param-free; create/edit forms and detail views open in sheets,
  never inline on overview pages. The shell aggregates
  pending/conflict counts across domains without importing domain
  internals. Route navigation uses real anchors with
  `aria-current="page"` (not panel-tab semantics). **Kitchen is not
  a near-term navigation destination** (deferred future exploration,
  not permanently excluded; no placeholder Kitchen destination is
  shown). Shared/household sections remain visually distinct from
  the member's private sections (§4). This supersedes the M10.2/
  M10.2.1 six-destination IA (*Home · Finance · Training · Health ·
  Assistant · Settings*) and the earlier AppShell.Navbar + Burger
  shape; discovery §3
  ([docs/personal-life-workspace-discovery.md](docs/personal-life-workspace-discovery.md))
  is retained as historical research.
- **Accepted platform constraint — iOS momentum scrolling:** iOS
  WebKit suppresses DOM touch/pointer events when a touch
  interrupts native momentum scrolling (deliberate since
  [WebKit bug 174300](https://bugs.webkit.org/show_bug.cgi?id=174300);
  still open as bugs 191218/251513). A first tap on fixed
  navigation during deceleration may therefore only stop the
  scroll; a subsequent tap after scrolling settles activates
  navigation. Recuerdos deliberately preserves native momentum
  scrolling (document scroller, no custom scrolling engine)
  rather than suppressing it, and no event handler can recover
  an interaction event WebKit never dispatches.

## 3. Design tokens and theming

- Tokens come from the Mantine theme (`createTheme` + CSS variables;
  colours, spacing, radii, shadows, font stack). Product tokens are
  limited to semantic roles (bg, topbar/nav, surface, surface-2,
  border, text/muted/soft, per-domain accent, status/chip/danger,
  sync-pending, private/shared markers) — no bespoke palette sprawl
  and no hardcoded hex in components. The active domain accent
  switches via a `data-domain` attribute on the shell root. Dark
  values are the redesign spec's; the light theme derives equivalent
  roles at ≥4.5:1 text contrast. Mantine colour-scheme Light/Dark/
  Auto is the baseline (default follows system).
- Typography: one `--font-sans` token holding the system font stack
  via Mantine defaults (no webfont download dependency; ADR 0015
  confirms this over the redesign spec's Inter, leaving a one-line
  swap if self-hosted Inter is ever adopted). Type scale: h1 28/700
  (24 on mobile), h2 16/600, body 14, label 13 muted. Tabular
  numerals (`font-variant-numeric: tabular-nums`) for all money and
  metrics. Radii: card 14, control 10, chip pill.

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
| Exercise rendering (openGym authority; implemented 2026-12-30) | Mapped exercises render openGym's canonical name with muscles/equipment and a still picture (the vendored Speediance→openGym map + catalogue); unmapped, stale or custom names fall back to the Speediance-verbatim name with an honest "custom" marker, and the Speediance name stays visible as secondary text. Exercise media loads from the openGym origin (`opengym.juancasa.party`), never the PWA's; while the map chunk loads, rows show the verbatim name unmarked — a pending resolve is not a miss |
| Current vs history (implemented 2026-12-31) | The Workouts tab leads with a live Current card — recent Speediance sessions (source · as-of · state), the engine document's planned week, and the templates this account reserved on the machine calendar — above the synced history table. Every section carries its honest empty/error state (not connected, auth expired, nothing recorded); cached history is never presented as current |
| Plans tab legibility (implemented 2026-12-31) | Every surface on the Plans tab states its purpose: a plan is a reusable week you authored (publishing reserves a template; it does not control the machine); routines are the building blocks plans are made of (the engine document owns them); the exercise catalogue is the Speediance library rendered through openGym. The catalogue collapses into a "Browse exercises" drawer so the tab leads with plans and routines; a published plan shows its publish date |
| AI harness run state (Accepted — ADR 0027–0029 + 0032; M1b–M1c implemented 2026-12-30 — proposal cards live; ADR 0032 implementation complete and compaction live eval 6/6 on 2026-12-31; Evidence Coach cross-validation outcome recorded) | Explicit text states: *pending*, *streaming*, *tool running*, *proposal pending*, *cancelled*, *failed*, *invalidated*, *retracted*, *interrupted*. No optimistic fake assistant text; no answer claim before run events commit. Retracted streamed output stays visibly retracted and is never presented as final; stale proposals are labelled stale. A run the previous process left is honestly *interrupted* — its partial streamed content stays visible but never gains a completed answer (ADR 0032 D6); a reload/switch re-attach shows a truthful *reconnecting* state, never a fake "still streaming" claim. Cancel is available while active. No offline chat durability claim or queued/offline badge for chat |
| AI pending memory (Accepted — ADR 0028; M3 + M3b implemented 2026-12-30 — review cards live) | AI-inferred memory shows "AI suggested — pending review" plus inferred label and default-private marker; approval/rejection controls create/resolve a revision; user-declared items are asserted (not confidence-scored); conflicts flagged for review; delete memory vs delete conversation are distinct actions naming their consequences, including the exact Litestream backup-retention disclosure |
| Evidence Coach safety/grounding (Accepted — ADR 0029; M4 + M4b implemented 2026-12-30) | Server-owned hard-stop notice is fixed text and replaces routine coaching when it fires (skills/model cannot override); warnings are visibly server-sourced and block write proposals until acknowledged. Citation/source chips show attribution only; "verified" appears **only** if semantic support passed — citation match alone is never labelled verified. Conflicts/expired constraints surface; no diagnosis; publisher content only as short attributed quotation |

### 5.1 Personal AI Harness chat UI (Accepted — ADR 0027–0029 + 0032; M1b–M1c + M3 + M4 implemented 2026-12-30; ADR 0032 multi-conversation implemented 2026-12-31)

- **Entry and navigation.** A mobile-first chat entry opens from a **left
  chat FAB opposite the existing right `+` FAB** (balanced thumb reach; it
  does not replace domain navigation, the topbar, or Settings). It opens as a
  sheet/full-screen mobile view; desktop may widen to a side panel. No
  placeholder chat destination is registered before M1b ships.
- **Mobile-first chat flow.** User message → *pending* → *streaming* →
  tool-call status ("Checking training data…") → answer. Tool calls show
  name/status and availability; MCP/skill content is rendered as untrusted
  result data, never as instructions. A cancel control is available for an
  active run and reports cancellation truthfully. If a source is deleted,
  superseded or authorization is lost mid-run, the run fails closed: an
  explicit *invalidated* state with reason, already-streamed tokens marked
  **retracted** and never committed, pending proposals marked stale, and
  retry starting a new run against current state. Provider failure/timeout
  shows an honest error without fabricating an answer; the deterministic core
  app remains usable.
- **Answer rendering (2026-12-30).** The assistant's answer — and the
  streamed draft — render the model's markdown; the deployed chat had shown
  raw `**Planning**` and `- ` list markers verbatim. User bubbles stay plain
  text. Retracted dimming, the grounding block, citation chips, the
  invalidated stamp and the tool-status lines are unchanged.
  *Implementation:* `react-markdown` 10.1.0 + `remark-gfm` 4.0.1,
  exact-pinned (peer `react >=18` accepts 19.3.1) — M1b's "no new markdown
  dependency" posture changed by OWNER decision (alternatives:
  `marked`+`dompurify`; a hand-rolled zero-dep renderer). remark-gfm earned
  its place: the seed skill shapes plans as pipe tables (evidence-coach.md
  "Give the plan as a table"). `skipHtml` is explicit (v10's default is
  false) — raw HTML skipped, content kept, no innerHTML. Link URLs pass the
  built-in urlTransform + a `components={{a}}` scheme guard: http(s) →
  new-tab `rel="noopener noreferrer"`, mailto → in-tab, else literal text.
  Typography is ONE approach — `.rz-md` in theme.css (dark-theme-safe
  `var(--rz-*)` tokens; `white-space: pre-line` carries soft breaks, so the
  bubble's pre-wrap moved into the renderer). Streaming degrades safely:
  unclosed syntax renders literally, never crashes, never eats prose.
  Tables scroll horizontally at narrow widths (owner decision
  2026-12-30): each table renders in a `.rz-md-table` wrapper
  (`overflow-x: auto`; the table `width: max-content` + `min-width:
  100%`, cells capped at 16ch) — the deployed coach plan table had
  squished its columns to 2–3 characters at phone width; the wrapper is
  a plain div, no tabIndex/role (the a11y choice is recorded in
  markdown.tsx).
- **Mobile full-screen chat (2026-12-30).** On a phone the chat sheet
  uses the screen: `Sheet` grows a `fill` variant (mobile only) that
  makes the Drawer a flex column (content capped at 92dvh → body
  `flex: 1`), the transcript region becomes `flex: 1` instead of a 48dvh
  cap, and the composer — a sticky footer — lands at the sheet bottom.
  A sticky footer never sticks DOWN, so pixel heights alone left a dead
  band below the composer (the owner's iPhone screenshot is the record);
  the flex chain fills whatever the footer needs. Desktop keeps the side
  panel with its `calc(100dvh - 210px)` transcript height. The e2e pins
  the geometry: sheet ≥ 700px tall at 390×844, composer within 96px of
  the content bottom.
- **No offline chat claims.** Chat history and run events require server
  connectivity; there is **no offline chat outbox/persistence promise** and
  no "saved on this device" or pending-sync badge for chat. Existing offline
  finance/training flows are unaffected. Storage/network failure is shown as
  unavailable, not as queued durability.
- **Write proposals (M1c; implemented 2026-12-30).** Proposals render as reviewable cards (proposed change,
  target, expected revision) using the existing proposal-card pattern
  (ADR 0026 S5b). Approval goes through the normal authorized mutation path
  and can surface a real conflict; rejection is terminal. Models never mutate
  directly. `expectedRevision` conflicts use the existing conflict card
  behavior.
- **Personal Context and pending memory (M3b; implemented 2026-12-30).** Pending AI-inferred items are
  labelled "AI suggested — pending review", with the inferred label and
  default-private marker, and explicit approve/reject controls. Approval
  creates a new *user-declared* revision linked to its source (origin flips
  via a new revision, never mutation); user-declared items are not
  confidence-scored. Conflicting items on one topic are surfaced for review,
  never silently resolved. "Delete memory" (purges item/revisions/text/FTS
  rows, not the conversation) and "Delete conversation" (purges
  messages/run payloads; confirmed memory survives with provenance detached)
  are distinct destructive confirmations naming their consequences,
  including the exact Litestream backup-retention/restore disclosure. Shared
  visibility is server-derived and labelled; no cross-member placeholder.
  *Implementation:* the review cards + asserted rows
  (`web/src/chat/MemoryReviewCard.tsx`) mirror the proposal-card pattern;
  the two confirmations are distinct Mantine modals whose bodies carry the
  exact disclosure text (pinned by copy + e2e); another member's shared
  item renders with the owner's attribution and offers NO actions
  (owner-only mutation — the recorded M3 default).
- **Evidence Coach UI (M4b; implemented 2026-12-30).** A server-owned
  hard-stop notice is fixed text shown before/without routine coaching
  when it fires; no skill or model output can remove it. Warnings are
  visibly server-sourced and require explicit acknowledgment before
  write-proposal controls become available, without blocking read-only
  conversation. Citations/source chips show attribution metadata;
  **"verified" is shown only when the separate semantic-support
  verifier succeeded** — mechanical citation validation is never
  presented as support. Conflicts and expired constraints surface;
  advice is not framed as diagnosis; publisher content is short
  attributed quotation only under redistribution rules. No web-evidence
  UI in the initial scope.
  *Implementation:* the safety notices render FIRST in the transcript —
  hard stops as unremovable fixed-notice alerts (no ack; the person's
  decision surface resolves them), warnings carrying the payload-free
  acknowledgment that gates the run's write proposals; the blocked
  write's tool status line; and the grounding record on messages —
  claim-ID chips (attribution only) and the label discipline
  (Evidence-verified ONLY through the verifier, Cited when support is
  unconfirmed, an honest unverified line on mechanical failure; absence
  for uncited answers). Safety state belongs to the run: a new run
  pre-screens on its own.
- **Persistent multi-conversation (Accepted — ADR 0032; implemented
  2026-12-31).** Conversations are first-class, owner-scoped transcript
  aggregates, and the chat sheet carries a **persistent conversation
  switcher inside the existing sheet — no new route**: on mobile an
  in-sheet list view opened from a door that names the bound
  conversation; on desktop a column beside the transcript. The mobile-first
  geometry is preserved and the e2e still pins it (sheet ≥ 700px tall at
  390×844, composer within 96px of the content bottom — measured with the
  list view closed). The list supports **create** (an explicit empty
  conversation, selected immediately; "New chat" REUSES an empty bound
  conversation instead of littering, and the first send of a fresh
  conversation creates it and stamps the server's deterministic
  first-message excerpt title), **rename** (an explicit title overrides
  the excerpt; an empty name never saves), **archive/restore** (reversible
  metadata) and **delete** (the existing confirmed destructive action with
  its exact Litestream disclosure). The browser stores **only a
  per-principal last-selected hint** — an opaque conversation id keyed by
  the authenticated user id; **no transcript data lives in browser
  storage**, an account switch never replays another user's selection, and
  a lost or stale hint degrades to the newest visible conversation (never
  wedging the bootstrap). An **archived conversation stays readable** —
  transcript AND proposal review/resolution stand — with the composer
  disabled WITH its justification (an archived banner + a restore control
  + the footer hint); archive is a run gate, never a read gate, and it
  never cancels an already accepted run. **Reload/switch bootstrap is one
  consistent snapshot** (conversation + transcript + proposals + active/
  latest run + the SSE resume cursor, from one server read transaction),
  and the stream re-attaches strictly after that cursor — an event
  occurring between snapshot and subscription is neither missed nor
  applied twice. Honest interruption: a run the previous process left is
  *interrupted* with its partial streamed content visible but never
  presented as a completed answer, and a re-attach to a live run shows a
  truthful reconnecting state. Existing constraints hold unchanged: no
  offline chat durability claims, hidden≡missing across principals, the
  two distinct destructive confirmations, and the truthful run-state
  vocabulary of §5.
  *Implementation:* `web/src/chat/conversations.ts` (pure list split,
  selection rule + the localStorage hint store), `useChat.ts` (per-
  conversation keyed state, snapshot bootstrap, strict-after SSE re-attach,
  generation-guarded refreshes), `ChatPanel.tsx` (the switcher, rename
  modal, archived banner) — pinned by vitest (`conversations.test.ts`,
  `useChat.test.tsx`, `runtime.test.ts`, `api.test.ts`) and the hermetic
  stub-provider e2e's ADR 0032 spec (`make chat-e2e`: new → independent
  histories → rename → archive → archived read view → restore → delete
  with disclosure → reload hint reopens the SAME conversation).
- **Accessibility and privacy.** Use Mantine patterns/primitives; announce
  streaming/retraction politely (`aria-live`) without spamming; keyboard and
  390px viewport coverage apply. Render all model/tool/skill/MCP text as
  plain text (never HTML), expose no other principal's data/IDs/placeholders
  (hidden≡missing), and never render credentials/secrets. M1a is backend-only;
  this UI is M1b and does not exist yet.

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
