# Product specification

- **Status:** Authoritative specification, M4 (2026-12-12); workspace
  direction reconciled M10.2 (2026-12-13, discovery only — committed
  scope unchanged); near-term scope aligned M10.2.1 (2026-12-13):
  Finance, Health (weight tracking/body composition first) and
  Training are the near-term priorities; Kitchen is deferred future
  exploration (see §1, §4). Normative language:
  **must / must not** = invariant; **will** = committed scope of the named
  release; **proposed** = recommendation awaiting the owner decision named in
  [docs/SPECIFICATION_REVIEW.md](docs/SPECIFICATION_REVIEW.md).
- **Evidence labels used in every document:** *Implemented* (in code today),
  *PoC-tested* (proven by a slice-2/3 demonstrator, not product code),
  *Proposed* (specified here, not implemented), *Unresolved* (needs owner
  input; see SPECIFICATION_REVIEW).

## 1. What Recuerdos is

Recuerdos is **one responsive PWA** (installable web app) for mobile and
desktop plus a **first-class native iOS client** (ADR 0033, owner-directed
2026-01-01: `ios/Recuerdos/`, same Go API and server authority), all
homelab-hosted, for a **two-person household**. It is a personal,
multi-domain life record whose **first major domain is household finance**.
The near-term product direction (owner clarification, M10.2.1,
2026-12-13) explicitly prioritizes, in order:

1. **Finance** — the native household ledger (implemented core, §3).
2. **Health** — initially weight tracking and body composition
   (native domain, ADR 0013/0014; §4).
3. **Training** — workouts, exercise knowledge and planning
   (native domain, ADR 0012; §4).

Health and Training remain **distinct domains** with their existing
ownership and data semantics (Health: owner-private body-composition
events; Training: owner-private canonical workout history/plans).
**Kitchen is not near-term scope.** Kitchen, Grocy, Mealie and
Cookidoo are classified as *deferred future exploration*: a possible
future expansion, explicitly **not** a decision to permanently
exclude Kitchen. The M10.2 kitchen/Cookidoo research is retained as
historical/future-reference material (discovery:
[docs/personal-life-workspace-discovery.md](docs/personal-life-workspace-discovery.md)
§6, [INTEGRATIONS.md](INTEGRATIONS.md) §10) and creates no active
milestone, navigation destination, AI tool, permission scope or
adapter. Any future reopening requires a fresh owner decision, an
instance inspection and a Kitchen ADR — none of which M10.2/M10.2.1 opens.
AI-assisted analysis and interaction is a layer over those domains,
never a replacement for deterministic record-keeping.

Design constraints, in priority order:

1. **Simplicity and long-term maintainability** over feature breadth.
2. **Mainstream, actively maintained technology** (see [REFERENCES.md](REFERENCES.md)).
3. **Homelab-first deployment:** one application instance, one SQLite
   database, no managed cloud dependency required to run.
4. **Privacy between household members:** shared *and* private financial
   data coexist, with server-enforced boundaries
   ([SECURITY_AND_PRIVACY.md](SECURITY_AND_PRIVACY.md)).
5. **Offline tolerance** for creating and editing records, within the
   verified limits of the browser stack ([OFFLINE_AND_SYNC.md](OFFLINE_AND_SYNC.md)).

## 2. Users

| User | Description |
|---|---|
| Household member A and B | The two initial users. Each has an individual login, a private financial area, and access to shared household finance. There is **no public self-registration** ([AUTHENTICATION_AND_SESSIONS.md](AUTHENTICATION_AND_SESSIONS.md)). |
| Owner/operator | The household member who provisions the first administrator and operates the homelab instance. Same person in practice at this scale; the roles are documented separately because provisioning is a one-time privileged act. |

There is no concept of tenants, organisations, or staff/support access in the
initial product. Any future multi-household support would be a new product
decision, not an extension implied by this document.

## 3. First release (finance core)

The first release is a usable household finance ledger. Scope below is
**confirmed first-release scope** unless marked future. **M7 status:**
accounts/transactions/transfers/categories/payees/balances/summaries are
implemented (online-only; ADR 0009); splits, tags, budgets, attachments,
offline editing and export remain future items below.

**Included:**

- Individual logins for the two household members; no public registration.
- Accounts (bank, cash, savings, card, …) in a single currency each, with
  **shared** or **private** visibility.
- Transactions: income, expense, transfers between own accounts (including
  shared↔private transfers with the privacy projection in
  [SECURITY_AND_PRIVACY.md](SECURITY_AND_PRIVACY.md)), and split transactions.
- Categories/category groups, payees, tags — each with shared/private scope
  consistent with the records that reference them.
- Balances and simple reports (spending by category/period, income vs
  expense) computed deterministically by the server.
- Attachments metadata/attachments on transactions (binary storage design is
  *Unresolved*, U-9 in SPECIFICATION_REVIEW).
- Offline creation/editing of transactions with an ordered outbox,
  idempotent delivery, and explicit conflict surfacing — bounded working set,
  desktop-Chrome-proven, iOS gate pending (Milestone 3 in [ROADMAP.md](ROADMAP.md)).
- Export of the requesting user's authorized data (format *Proposed*:
  CSV/JSON; see DATA_GOVERNANCE).
- Responsive PWA usable on phone and desktop browsers
  ([DESIGN.md](DESIGN.md)).

**Confirmed as designed but deferred beyond the finance core** (data model
defined in [DOMAIN_MODEL.md](DOMAIN_MODEL.md), implementation sequenced in
[ROADMAP.md](ROADMAP.md)):

- Budgets and allocations (Milestone 5 includes the domain only if the owner
  confirms them in scope — see U-3).
- Recurring/scheduled transactions, multi-currency accounts and FX,
  loans/wealth tracking. The pre-rebuild codebase had such features; they
  are **not** automatically first-release scope in this clean rebuild
  (AGENTS.md §2.1). Nothing is migrated from it.

## 4. Future capabilities (explicitly not first release)

- Training domain (near-term priority — workouts, exercise knowledge
  and planning; distinct from Health): a native Recuerdos Training
  domain owns permanent training history; external systems are
  replaceable acquisition providers — **GMVoice** is the preferred
  conditional Speediance Gym Monster 2 adapter over a versioned API,
  not a dependency for reading imported history
  ([INTEGRATIONS.md](INTEGRATIONS.md),
  [ADR 0012](docs/decisions/0012-canonical-training-domain-and-provider-neutral-architecture.md)).
  Routine planning/scheduling, exercise knowledge beyond v1 history,
  manual/local execution logging, and planned-vs-actual analysis are
  a *Proposed* post-v1 amendment to ADR 0012 (discovery §7) —
  Recuerdos-authored plans only; Recuerdos never dispatches workouts
  to the machine. The Option A/B transport calculus is unchanged by
  planning (discovery §7.4).

  **M13 implementation status (ADR 0021):** M13 implements an owner-private
  Speediance cloud account link,
  bounded history synchronization, normalized workout history/details,
  online-only annotations/preferences, Recuerdos-owned plan revisions,
  and separately confirmed create-only publication of future templates.
  The owner-authorized self-test deployment is live, but it has not been
  validated against a live Speediance/Gym Monster 2 account by the implementation
  agent; V2′ session non-displacement and the other owner-supervised
  compatibility checks remain open. The implementation does
  not communicate with a physical machine, edit/delete existing cloud
  templates, or provide a live AI assistant.
- Health domain (near-term priority, initially weight tracking and
  body composition; distinct from Training; private by default): a
  native Recuerdos Health domain owns permanent body-composition
  history; the native iOS Recuerdos client (ADR 0033) reads HealthKit
  activity, sleep, workouts and body mass locally-first and ingests via
  the versioned health contract extension (ADR 0035), while the
  independent OkOkScale app remains an acquisition-only Bluetooth scale
  companion over the same ingestion contract (composition values are
  calculated by the phone app, audited M10.1.1) — the PWA provides
  history/visualization and never performs Bluetooth
  ([ADR 0013](docs/decisions/0013-canonical-health-domain-and-body-composition-architecture.md);
  architecture established M10.1, reconciled M10.1.1, schema freeze
  resolved M10.1.2 ([ADR 0014](docs/decisions/0014-health-schema-freeze-resolution.md):
  canonical schema + API FROZEN, registry CONDITIONAL, DB/iOS payload
  NOT FROZEN), no implementation yet).
- Kitchen / Grocy / Mealie / Cookidoo (*Deferred future exploration*,
  M10.2.1 — not near-term scope, not permanently excluded): recipes,
  stock, shopping and meal planning over those external systems are
  **deferred**. The M10.2 research (Grocy as stock candidate, Mealie
  as recipe candidate, Cookidoo reference-only with no public API;
  discovery §6, [INTEGRATIONS.md](INTEGRATIONS.md) §10,
  [REFERENCES.md](REFERENCES.md) §5) is retained as historical/
  future-reference material only. It authorizes no domain, milestone,
  navigation destination, AI tool, permission scope, adapter or code,
  and the former U-59/U-60/U-61 adoption/authority proposals no longer
  block or sequence any active milestone (SPECIFICATION_REVIEW §3k).
  Reopening Kitchen would require a fresh owner decision, an
  inspection of the owner's real instances and a Kitchen ADR.
- AI-assisted analysis/interaction over finance, then workouts/health
  (Kitchen AI tools/scopes are deferred together with Kitchen itself;
  discovery §8 retained as historical research only)
  ([AI_ARCHITECTURE.md](AI_ARCHITECTURE.md)); local-browser, local-homelab and
  external providers behind one adapter contract.
- WebAuthn/passkeys as a login enhancement (see AUTHENTICATION_AND_SESSIONS).
- Production Kubernetes deployment hardening (Milestone 11); the local
  Litestream/SQLite PoC is not a production deployment claim.

Future capabilities must not be turned into scaffolding now: no empty
modules, placeholder logic, new databases, or speculative services
(AGENTS.md §10).

## 5. Product principles

1. **The server is authoritative.** Every client holds only a scoped,
   cached working set and (where supported) a pending-mutation outbox —
   the browser PWA and the native iOS client alike; neither local store
   is truth.
2. **Privacy is a server property.** Hiding UI elements is never
   authorization. Every query path — list, detail, search, aggregate,
   export, event stream, attachment, AI tool — is authorized server-side.
3. **Money is exact.** Integer minor units + ISO currency; never floats
   (DOMAIN_MODEL).
4. **Offline is honest.** UI states distinguish *saved locally (durable
   outbox)*, *pending sync*, *synchronized*, *conflict*, *failed*, and
   *storage unavailable*. A write is never claimed durable before the
   outbox acknowledges persistence (PoC-proven behaviour).
5. **AI is optional and subordinate.** Deterministic server tools compute;
   models narrate with provenance. No model executes SQL or widens access.
6. **Simplicity is a feature.** One Go binary (embedded PWA), one SQLite
   database, one instance. Distributed infrastructure requires a measured
   need that does not currently exist.

## 6. Non-goals (initial product)

- Public registration, multi-tenancy, or more than one household per instance.
- A generic "workspace platform" — plugin frameworks, universal
  search/sync/calendar/profile layers, event buses, or one merged AI
  context across domains (M10.2 discovery §1.2/§12). Domains compose
  through navigation, read-only screens, and per-domain tools only.
- Public internet exposure as the default deployment assumption (reverse-proxy
  HTTPS on the homelab LAN/VPN is the baseline; see AUTHENTICATION_AND_SESSIONS).
- Sharing a database or internal packages with GMVoice or any other app.
- Real-time collaborative editing, double-entry accounting, tax filing,
  bank-feed/PSD2 aggregation, or payment execution. Recuerdos records and
  analyses; it does not move bank money.
- A native Android or desktop replacement for the PWA. The PWA remains
  the browser/desktop product client and stays fully functional. The
  native **iOS** client is a first-class product client instead
  (ADR 0033), built on the same Go API and server authority; the
  independent OkOkScale iOS app remains an acquisition-only Bluetooth
  companion (ADR 0013 D5).
- Fine-tuning, embeddings, or vector databases for AI in the initial
  implementation.

## 7. Success definition for the first release

A household of two can, on phone and desktop, record accounts and
transactions (including offline), keep private accounts genuinely private
from the other member (including across shared↔private transfers), see
correct balances/reports, and export their authorized data — operated by one
person on a homelab with backup/restore proven. Unresolved decisions listed
in SPECIFICATION_REVIEW must be closed before the milestones that depend on
them.
