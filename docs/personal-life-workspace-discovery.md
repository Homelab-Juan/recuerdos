# Personal-life workspace discovery — long-term product architecture (M10.2)

- **Status:** *Discovery only.* No implementation, migration, endpoint,
  screen, or dependency is created or authorized by this document.
  Evidence labels follow [PRODUCT.md](../PRODUCT.md): *Implemented*,
  *PoC-tested*, *Proposed*, *Unresolved* (owner decision, §11).
- **Baseline:** branch `2.0` @ `6ce3e8e83c4ccd9b7631879eb01c6d7aa4c1bbb9`
  (clean tree, matched `origin/2.0` at kickoff). Date: 2026-12-13.
- **Method:** five parallel read-only research agents (product/UX,
  kitchen/integrations, training, AI architecture, independent
  architecture review) reconciled by the lead, plus lead-verified
  primary sources for Cookidoo/Grocy/Mealie (§6, §13). Where an agent
  claim could be checked locally it was checked (router absence,
  SPA fallback, stale-summary pattern, `AiInsight` model, U-register).
- **Precedence:** Accepted ADRs win over older discovery text and over
  this document. In particular [ADR 0012](decisions/0012-canonical-training-domain-and-provider-neutral-architecture.md)
  (Training), [ADR 0013](decisions/0013-canonical-health-domain-and-body-composition-architecture.md)
  and [ADR 0014](decisions/0014-health-schema-freeze-resolution.md)
  (Health freeze: canonical event schema + API contract **FROZEN**,
  metric registry **CONDITIONAL**, database representation + native
  iOS payload **NOT FROZEN**) are unchanged by M10.2. Anything below
  that needs them changed is recorded as a *proposed amendment* (§7,
  §12), never silently applied.
- **M10.2.1 scope alignment (2026-12-13, supersedes the near-term
  Kitchen direction below):** The owner's clarified near-term
  priorities are **Finance**, **Health** (initially weight tracking/
  body composition) and **Training** (workouts, exercise knowledge
  and planning), kept as distinct domains. **Kitchen, Grocy, Mealie
  and Cookidoo are deferred future exploration** — not near-term
  scope, and not a permanent exclusion. Accordingly, Kitchen items
  in this document (§§2–6, §8 kitchen tools/scopes, §§10–12 Kitchen
  steps/ADR) are retained **as historical/future-reference research
  only**: they propose no near-term navigation destination, milestone,
  AI tool, permission scope, integration or adapter, and the M10.2
  "proposed 0015" Kitchen ADR label reserves nothing. The body below
  is otherwise unedited M10.2 research; where it says Kitchen is
  proposed/recommended next, read it subject to this alignment and
  to [PRODUCT.md](../PRODUCT.md) §1/§4, [ROADMAP.md](../ROADMAP.md)
  "Deferred", and [SPECIFICATION_REVIEW.md](SPECIFICATION_REVIEW.md)
  §3k. Training/Health research and the ADR 0012–0014 precedence
  above are unaffected.

## 0. Executive summary

Recuerdos is becoming one personal-life workspace for a two-person
household: **Finance** (native, implemented), **Health** (native,
architecture accepted, implementation gated), **Training** (native,
architecture accepted, transport conditional, implementation gated),
and **Kitchen** (proposed; Grocy/Mealie/Cookidoo stay authoritative
for what they already own — §6). One PWA, one Go modular monolith,
one SQLite database. "Workspace" means exactly three things: one
navigation shell linking independent domains, a small number of
read-only cross-domain composition screens, and one AI entry point
over per-domain deterministic tools. It explicitly does **not** mean
a plugin system, a universal sync/search/calendar/profile layer, a
shared AI context, or duplicated Grocy/Mealie functionality (§1.2,
§12). The recommended order is: finish the already-gated Training v1
and Health v1 tracks (§10), inspect Kitchen on the owner's real
instances and record a Kitchen ADR before any adapter, run the AI
foundation finance-first, defer the Cookidoo adapter to a bounded
read-only pilot, and treat the training planner as a post-v1
amendment to ADR 0012 — not as Training v1 scope.

## 1. Product vision and non-goals

### 1.1 Vision

Recuerdos is the single coherent interface to the owner's structured
life data — conceptually "all my life in well-organized spreadsheets,"
backed by a properly structured relational database, presented through
one beautiful, flexible application, with AI as a unified, subordinate
way to query across it. It is a personal tool for one household, not a
SaaS product: engineering quality and honest boundaries matter;
speculative enterprise architecture does not. The product optimizes
for this household's real workflows, not hypothetical customers.

Long-term domains (evidence status in parentheses):

- **Finance** — native Recuerdos domain (*Implemented* M6–M9;
  [PRODUCT.md](../PRODUCT.md) §3, ADR 0009–0011 remain authoritative).
- **Health** — native Recuerdos domain owning permanent
  body-composition history; the existing native iOS app is
  acquisition-only (*Proposed*, ADR 0013/0014; no code).
- **Training** — native Recuerdos domain for canonical history,
  exercise knowledge, routines, schedules, and planned-vs-actual
  analysis (*Proposed*; ADR 0012 D1–D4/D6–D8 accepted, D5 transport
  conditional; no code).
- **Kitchen** — first-class product area over Grocy (stock), Mealie
  (recipes/meal planning), and Cookidoo (Thermomix recipes) without
  rebuilding any of them (*Proposed/Unresolved*, §6; owner adoption
  decision W-1/U-59).

AI is a layer over all domains, never a replacement for structured
screens, tables, and forms. Every journey in §4 works deterministically
without AI; ML-free usability is a release property, not a fallback
("AI-disable test", [ROADMAP](../ROADMAP.md) Milestone 9).

### 1.2 What "workspace" does not mean (non-goals)

Each item below is fenced explicitly so silence is never read as
permission (reviewer finding F-29):

- No plugin marketplace/framework, provider registry, or runtime
  domain discovery (ADR 0012 D2; ADR 0013 Alternatives).
- No universal sync engine, event bus/message broker, or generic
  planner/scheduler entity. The four domains have provably different
  sync semantics (§5.2); finance outbox ≠ training windows ≠ health
  push ≠ kitchen snapshots.
- No microservices or separate ingestion/kitchen/health services
  (AGENTS §2.2, ADR 0012 Alternatives Option C, ADR 0013 D5).
- No giant generic entity-attribute-value model. Per-domain entities
  and comparability buckets stay (ADR 0012 D2/T-8, ADR 0013 H-8).
- No universal search, unified notifications, shared calendar, or
  cross-domain Person/Profile entity (SECURITY §3: every surface is
  an authorized path; ADR 0013 D7: no Recuerdos profile entity).
- No rebuilding Grocy stock ledger, Mealie recipe editing, or
  Cookidoo catalogue inside Recuerdos (§6.3 matrix).
- No SaaS/multi-tenancy/public registration (unchanged
  [PRODUCT.md](../PRODUCT.md) §6). No bank-money movement, no
  Bluetooth in the PWA, no embeddings/RAG/vector DB in initial AI
  ([AI_ARCHITECTURE.md](../AI_ARCHITECTURE.md) §7).

Success remains what [PRODUCT.md](../PRODUCT.md) §7 defines —
correctness, inter-member privacy, offline honesty, export, proven
backup/restore — not domain count. M10.2's own exit is inspected
evidence + proposed ADRs + an explicit deferral register (§10–§12).

## 2. Domain map and ownership boundaries

Field-level authority (ADR 0012 D1 pattern) decides every boundary:
"canonical" is claimed field class by field class, never as a blanket
assertion over facts Recuerdos cannot observe.

| Domain | Authoritative for | Recuerdos copy | Visibility (v1) |
|---|---|---|---|
| Finance | Accounts, transactions, transfers, taxonomy, balances/reports (server-computed) | Canonical records; browser collections are scoped working set only | Shared/private per account (ADR 0009/0010) |
| Health | Permanent body-composition events/values/snapshots after ingestion; composition values are frozen *client-calculated* outputs, never server-recalculated (ADR 0013 D1, audited M10.1.1) | Canonical events; PWA reads only, no PWA writes v1 | Owner-private; subject-confirmed device binding (ADR 0013 D3) |
| Training (actuals) | Normalized sessions/exercises/sets after ingestion; reported fields immutable, derivations versioned (ADR 0012 D1/D7) | Canonical history; usable with any provider down | Owner-private, no shared scope v1 (ADR 0012 D2/D3) |
| Training (plans/knowledge) | *Proposed:* Recuerdos-authored routines, planned sessions, curated exercise knowledge (§7) | Canonical plans (owner-authored classes) | Owner-private under v1 rule; sharing = new ADR |
| Kitchen — catalogue recipes | Cookidoo/Vorwerk (subscription content) | Reference + on-demand detail; **no bulk mirror** (TOS, §6.4) | Per Cookidoo account/household mapping |
| Kitchen — household recipes | Source system per origin (Mealie/Grocy/Cookidoo-Created) — *proposed default* (§6.3) | Reference + labelled projection (title, ingredients as reported, provenance); never a second editable master in v1 | Household-shared *proposed* (W-1) |
| Kitchen — stock | Grocy stock ledger if deployed | Stale-labelled projection snapshot; no second ledger | Household-shared *proposed* |
| Kitchen — shopping list | *Proposed:* Recuerdos unified list (W-3/U-61 decision) | Canonical list; explicit push to providers as user action | Household-shared *proposed* |
| Kitchen — meal plan | *Proposed:* Recuerdos unified week plan of references (W-2/U-60 decision) | Canonical plan entries (`origin_system` + external id + servings) | Household-shared *proposed* |

Two invariants span the table. First, **no domain's "canonical"
widens any principal's rights** (ADR 0012 D1, ADR 0013 D1): household
membership and operator custody grant no access to another member's
private finance, training, or health data. Second, **previously
imported history stays fully usable with its source down** — true by
construction for finance/training/health (Recuerdos-owned copies) and
by degradation labelling for kitchen (§5.2, §8.3).

## 3. Proposed application information architecture

### 3.1 Navigation: seven destinations, one model, two densities

Global navigation has exactly seven destinations; each domain owns
its sub-navigation inside its pages. The global tree never grows per
feature.

| Nav label | Routes (proposed) | Contents |
|---|---|---|
| Home | `/` | Today strip + fixed domain cards (§3.3) |
| Finance | `/finance`, `/finance/transactions`, `/finance/accounts`, `/finance/reports` | M7 panel split into routes |
| Training | `/training`, `/training/routines`, `/training/schedule`, `/training/sessions/:id`, `/training/history` | "Training" (canonical name, [PRODUCT.md](../PRODUCT.md) §4); routines/schedule gated per §7/§10 |
| Health | `/health`, `/health/trends` | Owner-private trends; no manual entry in PWA v1 |
| Kitchen | `/kitchen` → `/kitchen/week`, `/kitchen/recipes`, `/kitchen/recipes/:id`, `/kitchen/stock`, `/kitchen/shopping` | §4 journeys (a)/(b)/(f) |
| Assistant | `/assistant` (+ contextual "Ask about this") | Single AI surface (§8); "AI not configured" lives here only |
| Settings | `/settings`, `/settings/household`, `/settings/integrations`, `/settings/account` | HouseholdPanel moves here; integrations show provider *status* only — no secrets in browser |

Desktop (≥ Mantine `sm`): persistent collapsible `AppShell.Navbar`,
Settings pinned at footer. Mobile: same Navbar off-canvas via header
`Burger`; **no separate bottom bar in v1** (two competing navs). Primary
actions ("+ Transaction", "Log session") are bottom-reachable *within*
domain pages ([DESIGN.md](../DESIGN.md) §2). Page width varies by route:
forms/lists `size="sm"` (today's container), week grid/reports `size="xl"`.
This corrects [DESIGN.md](../DESIGN.md) §2's finance-centric IA
(Transactions/Accounts/Reports as global nav; "Workouts · Health · AI")
which the companion update in M10.2 supersedes.

### 3.2 Shell structure and domain registration

```text
AppShell (header=56, navbar, main)
├─ Header: Burger(mobile) │ Recuerdos · <domain> │ SyncStatusPill │ Assistant │ User menu
│     SyncStatusPill: connectivity · Σ queued (ALL outboxes) · conflicts · last-sync/domain
├─ Navbar: Home │ Finance · Training · Health · Kitchen │ Assistant │ Settings(footer)
│     NavEntry = { domainId, label, icon, route } — badges carry counts only, never payloads
├─ Main (Outlet):
│     ├─ GlobalBanner slot: blocking offline-storage-unavailable state
│     ├─ SourceBanner per widget: source · as-of · current/stale/unavailable/partial (§3.4)
│     └─ Page (domain-owned TanStack collections; remount all on principal change)
└─ Shell-owned modals: logout-with-pending (generalised over all providers)
```

Registration is **static and build-time** — no plugin system:

```text
web/src/shell/{AppShell.tsx, nav-registry.ts, SyncStatus.tsx, pending.ts}
web/src/finance/{nav.ts, pages/*}   web/src/training/{nav.ts, ...}  web/src/kitchen/{nav.ts, ...}
```

- A nav entry is registered **only when its slice ships** — no
  disabled placeholders ([PRODUCT.md](../PRODUCT.md) §4,
  AGENTS §10). Entry *existence* may reflect server capabilities;
  content absence is never rendered as a teaser, count, or lock icon
  ([DESIGN.md](../DESIGN.md) §4).
- The shell imports only `nav.ts` + a `PendingProvider` per domain
  (`{ domainId, count(), kinds(), discardAll() }`), never domain
  outbox/store internals. Today logout-with-pending knows only finance
  (`web/src/App.tsx` holds a `FinanceRuntime` ref) — generalising it is
  **prerequisite work before domain #2 ships**, because a second
  offline domain would otherwise silently lose queued writes at logout.
- Verified lead facts shaping adoption: no router package is installed
  (`web/package.json` checked 2026-12-13: Mantine 9.9.1 + TanStack DB
  RC set only); the Go static handler already SPA-falls-back to
  `index.html` for non-`/api/` paths (`handleStatic` in
  `server/internal/api/server.go`), so deep links will serve once a
  client router exists. Adopting TanStack Router (proposed in
  [ARCHITECTURE.md](../ARCHITECTURE.md) §3, never adopted) is therefore
  a breaking shell migration, not a drop-in: preserve `/invite/:token`
  handling, offline-restore hints, principal-key remount, and the SW
  precache contract (split chunks previously broke offline start — see
  `App.tsx` comment). Recommendation: one dedicated shell/router slice
  before the first new-domain UI (W-8/U-66), static page imports first.

### 3.3 Home

Fixed curated slots, static order, one per domain — no configurable
dashboard, no widget marketplace:

1. **Finance snapshot** — shared total always; "including your private
   accounts" label only for the owner ([DESIGN.md](../DESIGN.md) §4).
2. **Training today/next** — next planned session (once §7 exists) or
   last session summary.
3. **Kitchen today** — today's planned meal + missing-ingredients count.
4. **Health latest** — own latest trend summary only.
5. **Attention** — conflicts, queued counts, source-down counts only.

Each widget deep-links into its owning domain and carries its own
source/as-of stamp. Whether Home is the daily entry point or domains
are peer destinations is owner decision W-9/U-67; the shell supports
either (PWA launch → `/`).

### 3.4 Cross-domain composition rules

| Type | Screens | Write target |
|---|---|---|
| Read-only composites (server-aggregated, principal-scoped DTOs; browser never joins broad collections) | Home widgets, training×health panel (§8), recipe availability, finance recap, Assistant answers | — |
| Workflows (cross-domain screen produces a draft/proposal; owning domain validates + persists) | Confirm meal proposal → Kitchen plan; add-missing → shopping; "record grocery expense" deep-link → prefilled Finance form confirmed **in Finance**; complete workout → Training | Owning domain only |

Freshness vocabulary extends [DESIGN.md](../DESIGN.md) §5 (currently
local-write sync states only) with per-source states for externally
sourced cards: *source · as-of/synced-at · current / stale (labelled) /
unavailable (last-known greyed with as-of, or honest empty if never
synced) / partial*. One source down never blocks Home or another
domain; finance core works with GMVoice/Grocy/Mealie all down. No
live-update promises (SSE proposed, not implemented); refresh on
foreground/visibility.

## 4. Key cross-domain user journeys

Six journeys were specified and cross-checked against the guardrails.
All work without AI; AI variants are enhancements.

**(a) Week view — plan + stock + shopping.** `/kitchen/week` (mobile
day stack; desktop 7-column grid). Tap a day → pick recipe → confirm
writes the Kitchen plan. Week header shows server-computed stock
coverage ("3 meals coverable · 2 missing items", text + icon, never
colour alone). "Generate shopping list" → preview de-duplicated against
stock and existing list → confirm writes shopping. Checking off
"bought" does not auto-decrement Grocy stock unless a Grocy write
contract is separately agreed (§6.5).

**(b) Recipe availability check.** `/kitchen/recipes/:id` → source
badge (Mealie/Cookidoo + synced-at) → per-ingredient lines:
*available / low / missing / unknown-mapping*. Deterministic server
computation, no AI. Ingredient matching uses the confirmed mapping
table (§6.3); unmapped ⇒ "unknown", never fuzzy-guessed. Grocy down ⇒
every line reads "stock unavailable as of HH:MM", never assumed
missing. Action: "Add missing to shopping" → preview → writes shopping
only.

**(c) Workout: design → schedule → execute → planned-vs-actual.**
`/training/routines` (Recuerdos-owned routine, §7) → `/training/schedule`
(recorded IANA timezone) → today: choose execution intent per session
(Speediance machine / manual-local / free). "Speediance" means the
workout is later performed on the machine and the completed record
imported — Recuerdos never dispatches to the machine (§7.4). Provider
unavailable mid-session ⇒ fall back to manual, labelled manual; a later
import de-dupes by natural key, advisory duplicate handling per
DOMAIN_MODEL §5.1.7. Completion shows deterministic planned-vs-actual
variance (§7.2). This journey is **post-Training-v1** (§10).

**(d) Training + health combined question (read-only).** Assistant:
"training load vs weight, last 8 weeks?" Server pre-fetches deterministic
tools (`list_workouts`/`exercise_progression`, `health_trend` —
§8) scoped to the requesting principal only. Answer = fact cards with
provenance chips (domains, range, snapshot time, freshness) + chart
built from tool data. The same composite must exist as a deterministic
screen (separate panels, U-54) — never chat-only, never a merged
metric, never causal narration. Partial data ⇒ labelled partial.

**(e) Finance month overview without leakage.** `/finance` month
picker → server summary DTO. Partner sees shared figures only — no
private card, count, placeholder, or lock icon; owner sees
scope-labelled totals including private. Cross-scope transfer legs
render single-leg-safe for the partner. Stale cached summary labelled
with last-sync ("may be stale", queued changes excluded) — the M9
pattern already shipped in `FinancePanel.tsx`, generalised by §3.4.

**(f) AI suggest-meals (proposal → confirm).** `/kitchen/week` →
"Suggest meals" → deterministic tools gather recipes/stock/constraints
→ model proposes a slate with per-meal reasons + source refs → rendered
as a **proposal diff against the current plan; nothing applied**. User
edits/removes, confirms → single write through the normal Kitchen path
(offline semantics per the future Kitchen ADR, §8.4). Reject discards.
The non-AI path is journey (b) manual picking with identical outcome.
AI never writes Grocy/Mealie/Cookidoo directly and never executes SQL.

## 5. Integration and provider strategy

### 5.1 Principles (unchanged, now spanning four integrations)

From [INTEGRATIONS.md](../INTEGRATIONS.md) §§1–6 and ADR 0012/0013:
versioned/documented API only (never an external database, shared file,
or private storage format when a supported API exists); independent
deployability (Recuerdos fully usable with any source down);
field-level authority with provenance on every ingested record;
subject-confirmed mapping with credential-bound attribution and
reject-at-ingestion for unmapped data (no quarantine copy of a third
party's data); server-side credentials only, never in browser storage
or logs; fail-closed on unknown contract major; generic error taxonomy
(raw upstream strings never reach storage/UI beyond their class);
small statically-wired typed adapters with explicit mappings — one
internal port per domain (ADR 0012 D2), concrete implementations only.

### 5.2 Per-domain sync semantics differ — by design

| Domain | Mechanism | Identity / change detection |
|---|---|---|
| Finance | Browser offline outbox + idempotent replay (ADR 0011) | Client mutation keys, expected revision/ETag |
| Training | Pull: covered windows + rolling tail, per-session atomicity (ADR 0012 D4) | Scoped natural key `(household, source_account, origin_system, external_id)` TEXT verbatim; list/detail payload hashes; `via` never identity |
| Health | Push: single-event ingest, client-minted UUID (ADR 0013 D4/D5) | Event UUID + payload fingerprint; absence is never deletion |
| Kitchen | *Proposed:* live read-through or snapshot-with-staleness per entity (§6.3); on-demand fetch for Cookidoo detail | `(origin_system, external_id)` references; recipe/stock snapshot hashes + `fetched_at` (§8.3) |

No shared cursor engine, no shared outbox code, no event bus (§1.2).
Shared discipline is vocabulary only: provenance dimensions
(`origin_system`, `acquired_via`, reported/derived/calculated classes),
truthful states, and two-principal (or household-scope) privacy tests
as release blockers per domain.

### 5.3 Provider replacement

Because identity is `(origin_system, external_id)` scoped per source
account and `via` is provenance only, swapping transports (GMVoice
Option A ↔ direct Speediance Option B; Grocy ↔ replacement stock
system; Mealie ↔ replacement recipe system) re-imports as a
field-identical no-op, never duplicates. Dropping an adapter mid-flight
must leave Recuerdos-owned history/plans/lists intact and merely mark
projections stale/unavailable. Mapping tables (ingredients, exercises)
are Recuerdos-owned and re-pointable without touching domain records.

## 6. Kitchen: Grocy, Mealie, Cookidoo

Research date 2026-12-13. Confidence: **High** = official docs/code/
fetched source; **Med** = unofficial code inspected; **Low** = README
claim only. No live authenticated request was made; no credentials
were handled. Full URLs in [REFERENCES.md](../REFERENCES.md) §5 (new
section added by M10.2 companion update).

### 6.1 Grocy — stock authority candidate (documented API)

Self-hosted PHP household ERP (MIT, actively released; 4.7.1 current
at research). OpenAPI 3.1 spec in-repo (`grocy.openapi.json`), Swagger
at `/api`; the web frontend uses the same API. Auth: per-user
`GROCY-API-KEY` header, revocable/expiring keys (schema carries
`expires`/`last_used`). No `/v1` prefix; spec version is a placeholder —
pin by `GET /system/info` version, fail closed on unknown shape.
Verified surface (High, enumerated from fetched spec): generic
`objects/{entity}` CRUD (`products`, `product_barcodes`, `locations`,
`quantity_units(_conversions)`, shopping lists, recipes, `meal_plan`),
stock endpoints (`GET /stock`, add/consume/transfer/inventory/open,
by-barcode variants, booking undo), shopping-list helpers
(`add-product`, `add-missing-products`, `clear`, `copy`), recipe
fulfillment (`need_fulfilled`, `missing_products_count`). Grocy
"products" are purchasable SKUs with purchase/stock units — **not**
normalized recipe ingredients — so an explicit Recuerdos mapping is
unavoidable. Grocy already computes recipe fulfillment against its own
stock; Recuerdos may use it as a derived check, never as authority
transfer.

### 6.2 Mealie — recipe authority candidate (documented API)

Self-hosted recipe manager + meal planner + shopping (AGPL-3.0 —
protocol-level client use is fine; **do not copy Mealie code**).
OpenAPI 3.1 at `<instance>/docs`; long-lived API tokens created in UI
(`/user/profile/api-tokens`), inheriting the creating user's
permissions (High). Verified surface (High, from demo OpenAPI): recipe
CRUD + URL/HTML-JSON/ZIP import + duplicate, foods/units masters with
merge, household mealplans (`/today`, `/random`, `/reorder` with 409 on
stale buckets, rules, iCal), household shopping lists/items +
add-recipe-ingredients, per-recipe `nutrition` schema, free-form
`extras` key/value (documented hook for external IDs). Mealie has
**no stock/inventory concept** — stock is Grocy-only in this trio.
Neither Grocy nor Mealie versions its API (`xxx`/`nightly`); both
adapters must pin instance version and contract-test, exactly like
future GMVoice/Speediance adapters.

### 6.3 Ownership matrix (reconciled recommendation)

Reconciliation note: the kitchen research proposed Recuerdos-canonical
household recipes; the independent review argued the minimal default
is zero native kitchen entities. The recommendation below threads
both: **external systems own their masters; Recuerdos owns only thin
cross-system composition artifacts** (week plan entries and unified
shopping list) that no single external can coherently own, because
the core workflows compose recipes from *multiple* sources against
*one* stock system. Each composition artifact has exactly one writer
(the reviewer F14/F15 requirement). If the owner prefers Mealie-native
planning/shopping instead (alternatives in §11, W-2/W-3), the Recuerdos
week view becomes a read-only composite and the matrix flips those two
rows — the ADR records whichever is chosen before code.

| Entity | Authoritative | Recuerdos copy | Sync | Source down |
|---|---|---|---|---|
| Catalogue recipes (Cookidoo) | Cookidoo/Vorwerk | Reference + minimal projection (id, title, times, deep link); detail **on demand only** | Pull, on-demand | Titles/links still display; guided cooking needs Cookidoo anyway |
| Household recipes | Source per origin (Mealie/Grocy/Cookidoo-Created) | Reference + labelled projection (ingredients as reported, provenance, hash); no co-editing v1 | Pull-import; no push-back v1 | Projection labelled stale with `fetched_at` |
| Ingredient/product masters | Grocy products, Mealie foods/units, Cookidoo free text | **Mapping table** (Recuerdos ingredient ↔ provider id/text + unit conversion), human-confirmed; never auto-fuzzy-merge | Pull suggestions → manual confirm | Mappings persist; matches show "unknown" |
| Stock quantities | Grocy ledger (amount/location/best-before/open) | Projection snapshot per mapped product+location, stale-labelled; **no second ledger** | Pull periodic + on-demand; writes deferred (idempotency unevidenced) | Last snapshot labelled STALE with age, then "unavailable" |
| Shopping lists | **Recuerdos unified list** (proposed, W-3) | Canonical list + items (ingredient ref, qty, note, checked) | Explicit user push to Grocy/Mealie/Cookidoo; provider lists theirs alone | Recuerdos list unaffected; failed pushes visible + retryable |
| Meal plans | **Recuerdos week plan** (proposed, W-2) | Canonical entries (date, slot, `origin+id`, servings) | Explicit user push (Cookidoo My Week is what makes TM guided cooking pick it up; Mealie mealplans likewise) | Recuerdos plan always visible; device sync lags, labelled |
| Nutrition | Publisher-reported per recipe (Cookidoo nutrition groups, Mealie `Nutrition`; Grocy: none found, Med) | As-reported values with basis/provenance; scaled derivations labelled derived + `derivation_version` | Pull with recipe | Last reported snapshot; missing ⇒ "fetch to view", never invented totals (§8.2) |

Visibility: kitchen is *proposed household-shared* (stock and meal
planning are household operations; a shared Grocy/Mealie deployment is
one household store) — unlike owner-private training/health. This is a
new consent/visibility decision, not a copy of either existing pattern
(reviewer F9). Personal sub-scopes (private cookbooks, preference
notes) get finance-private-style treatment if inspection proves the
external supports them; AI egress scopes K1/K2/K3 in §8.2.

Minimal v1 adapters (after Kitchen ADR, §10): Grocy read-only
(`system/info`, `stock`, products/barcodes/locations/units, shopping
read) behind a dedicated service-user API key held server-side;
Mealie read-only + mapping (recipes, foods, units, mealplan/shopping
read) behind a server-side long-lived token whose owner is chosen
deliberately (token = that user's permissions). Writes deferred until
idempotency/confirmation semantics are inspected per instance.

### 6.4 Cookidoo — verified facts vs claims

**Official surface: there is no public API (High).** Cookidoo is a
subscription product (30-day trial; en-US page shows $65/yr — Spain
price/terms *not verified*). The official *Created Recipes* feature
lets members import a Cookidoo or Recipe Community recipe into their
own editable copy with structured Thermomix settings — a UI feature;
no developer API is published. Registration requires country matching
the domain/actual location; Spain exists at `cookidoo.es`
(`/foundation/es-ES`, "Mi semana", "Lista de la compra", High).

**Unofficial ecosystem (High/Med).** Three codebases, very different
maturity:

| Project | Stars | Last push | License | Scope | Confidence |
|---|---|---|---|---|---|
| [miaucl/cookidoo-api](https://github.com/miaucl/cookidoo-api) | 196 | 2026-11-25, rel. 0.19.0 | MIT | Full client; powers official Home Assistant integration (~1,800 installs) | High (code inspected) |
| [DouweM/cookidoo](https://github.com/DouweM/cookidoo) | 4 | 2026-07-26 (7 commits) | MIT | Mobile-gateway SDK claim + HA + CLI | Low (README) |
| [recode-software/cookidoo-api](https://github.com/recode-software/cookidoo-api) | 5 | 2026-07-13 (5 commits) | MIT | Custom recipes only (TS, web-cookie) | Med |

Verified operations in miaucl code (High): recipe read (ingredient
groups, step groups as HTML, nutrition groups, servings/time),
search with filters, shopping CRUD (catalogue + custom recipes,
additional items, tick-off, clear), planner week add/remove (catalogue
+ custom), collections/custom lists, custom recipes list/get/create
(stub→PATCH→reload)/update/copy-from-public/delete/image, account/
subscription/devices reads. Catalogue recipes are never editable in
place — only copies as Created Recipes. DouweM-only claims (ratings,
notes, For-You, copilot, mobile host `<market>.tmmobile…`) are **Low**;
remote-cooking monitoring via self-registered FCM push exists in
miaucl too (Med-High mechanism) but is **out of scope** (§6.5).

**Auth fragility is proven, not hypothetical (High).** Current
miaucl: OAuth2 authorization-code + PKCE as public client
(`mobile-android`), bearer + rotating refresh, endpoints discovered
via `.well-known/home` HAL, cookie jar still required for the login
chain; headless login needs email+password. History: 0.17.1
(2026-05) replaced the password grant after Vorwerk **disabled** it;
0.18.0 (2026-09) switched to public-client OAuth2 with no hardcoded
fallback. Two surfaces coexist (web-cookie vs mobile-bearer);
per-market hosts/paths must be re-verified at build time via discovery
(Med). A browser-OAuth variant exists so a client need not collect the
password — if Cookidoo is ever pursued, prefer it; any password/
refresh-token storage would be server-side only, subject-confirmed,
never browser-held, with park-on-auth-failure (no silent re-login).

**Terms risk (High for en-US TOS text; Med for ES applicability —
ES TOS not fetched).** Content rights are non-transferable and
device/subscription-bound; "downloading Content by other technical
means than those provided on Cookidoo®" and transfer to third parties
are prohibited unauthorized use; after termination subscribed content
becomes unavailable; household use rides on the account holder;
multiple accounts prohibited. Practical reading: on-demand display for
the account holder is the defensible end; bulk-mirroring catalogue
recipe text/photos into Recuerdos' database is the risk area. No
circumvention of subscription, paywall, or access controls is proposed
or acceptable — premium content only via the owner's own valid
subscription, free-tier limits respected.

**Recommendation: defer the Cookidoo adapter.** It is the only one of
the three with no documented API, a demonstrated 2026 breakage, and
the strictest credential sensitivity (full account incl. devices vs
scoped API tokens). Ship Recuerdos kitchen + Grocy/Mealie adapters
first. If pursued later, the minimal valuable slice is read-only and
on-demand: planned week (catalogue + custom ids), shopping items,
recipe detail *for ids already in the household's plan/list*,
custom-recipe list — deep-linking out to `cookidoo.es` for guided
cooking — implemented as a fresh minimal Go client (discovery via
`.well-known/home`, recorded fixtures, fail-closed, generic errors),
**not** by embedding Python/TS code or cookie-scraping. At most one
write later ("push plan to My Week" as explicit user action). Never:
bulk catalogue mirror, extra accounts, remote monitoring/FCM,
ratings/notes/copilot/For-You, TTS annotation authoring in Recuerdos.

Explicitly not built for any kitchen system: generic sync engine,
bidirectional sync, fuzzy ingredient auto-matching, second stock
ledger, Thermomix device control/monitoring.

## 7. Training planner and exercise knowledge

### 7.1 What ADR 0012 already decides vs defers

| Requirement | ADR 0012 status |
|---|---|
| Actuals progression (top-load/volume trends, Recuerdos PRs labelled apart from device PR flags) | **Covered in v1** (ROADMAP M8; D8 tools) |
| Per-session execution provenance (`via`) | **Covered** as vocabulary (D2); per-session *choice UX* deferred |
| Exercise catalogue entity, muscle distribution | **Deferred** — concept defined (D7), entity waits on U-37/V8; v1 panel states "unavailable — catalogue incomplete" |
| Routines/templates, scheduling, workout generation | **Explicitly deferred / excluded from v1** (ROADMAP M8 deferred list; discovery §§9/12; INTEGRATIONS §8) |
| Manual/local actual creation UX | **Excluded from v1** (D6); model supports Recuerdos-manual records conceptually (DOMAIN_MODEL §5.1.7) |
| Planned-vs-actual | **Not covered** (new derived concept) |
| Instructions/media/variants knowledge | **Not covered**; Speediance API supplies none (§7.3) |

### 7.2 Proposed planning layer (conceptual — no schema)

A Recuerdos-authored layer *beside* imported actuals, requiring a
formal ADR 0012 amendment (§7.5) but no change to D1–D4 principles.
The D1 field matrix gains three classes: **Planned** (user-authored
intent; owner wins; sync never writes), **Knowledge-curated**
(labelled curated, never provider-reported), **Linkage**
(derived suggestion + owner confirmation).

- **Routine** — versioned, owner-private prescription (kind-gated
  sets/reps/duration/level/rest/target load with comparability-bucket
  labelling). Lines reference the Recuerdos exercise concept (§7.3),
  never a provider group id as identity.
- **PlannedSession** — pins a routine *version snapshot* (later edits
  never rewrite what was planned); own lifecycle
  (planned→fulfilled/skipped/rescheduled/cancelled), distinct from D4
  deletion kinds; scheduled time is Recuerdos-local with recorded IANA
  timezone (household fallback only; U-8 open). Never reuse Speediance
  feed type numbering (history vs calendar feeds differ).
- **ProviderExecution link** — advisory linkage PlannedSession ↔
  actual WorkoutSession(s), owner-confirmed where ambiguous; mutates
  neither side (D7). Intended provider (`speediance | manual | other |
  undecided`) is *intent*; `acquired_via` is known only after execution
  — separate provenance dimensions, never conflated.
- **PlanVsActual** — read-time *calculated* derivation (recomputed,
  `derivation_version`-ed, completeness metadata per D8): compares only
  within kind/bucket; `unreadable` actual = trained-day fulfilled,
  exercise comparison *unknown*; planned-not-observed ≠ 0. Adherence
  language makes no medical/fitness claims (discovery §11 un-citable
  list).

### 7.3 Exercise knowledge: hybrid (recommended, U-37 decides)

Speediance can supply (discovery §4.6): stable group id, name, body
part, main/auxiliary muscle *name strings*, `isUseDevice`, device
types, `recommendedWeight` (**kg even on lb accounts**) +
`recommendedLevel`. It supplies **no instructions, cues, images, or
video** — negative evidence from the field inventory. Catalogue is
version-gated with silent omission (absence ≠ deletion).

- *Snapshot-only:* authoritative for provider names/muscles for the
  owner's exercises; inherits gating incompleteness; useless for
  manual/other exercises; no instructions.
- *Curated-only:* supplies instructions/variants/equipment-agnostic
  muscles and a stable prescription target; ~1,000-exercise editorial
  bootstrap burden; mislabelling risk if unlabelled.
- *Hybrid (recommended):* (i) provider **snapshot** layer
  (verbatim reported facts, pinned `snapshot_id`/version/fetched-at);
  (ii) Recuerdos **knowledge** layer (curated instructions, variant
  grouping, canonical muscle mapping, manual/other exercises) linked
  by explicit `(origin_system, origin_group_key)` mappings — never by
  name string (D7 forbids fuzzy reattach). Muscle distribution then
  labels provider-attributed vs curated-attributed calculations
  separately; the D7 "unavailable" gate lifts per-exercise only when an
  accepted attribution source exists. Instructions source/licensing is
  owner decision W-6/U-64 (no licensed external source is evidenced
  today).

### 7.4 Option A vs direct Speediance adapter — re-examined

Planning does **not** change the transport calculus: routine authoring
is Recuerdos-native under either option, and "execution provider =
Speediance" means *performed on the machine, record imported later* —
never dispatched by Recuerdos. GMVoice templates/Coach/WS control stay
excluded (INTEGRATIONS §8, D5). The only added pressure is knowledge
at authoring time (catalogue fetch before any workout exists), which
slightly widens both options symmetrically and flips neither.
**D5 stands unchanged:** Option A conditional on (1) GMVoice
maintainer approval as its own milestone, (2) V2 confirming (re)login
does not displace the official app (bike-slot fix), (3) additive/
versioned contract failing closed on unknown major; Option B
pre-designed fallback; Speediance authentication unvalidated; no live
call made. Flip evidence toward B: GMVoice refusal, V2 displacement
without fix, refusal to widen parser / issue per-mapping credentials
(U-30/V11) / version the contract. Toward A: V2 pass + bounded
maintainer-approved change + V4–V6 fixtures. Publishing routines *to*
the machine for execution would be a separate write/live-control
programme needing its own ADR (W-7/U-65) — conflating machine control
with history transport is exactly what D5 forbids.

### 7.5 Proposed ADR 0012 amendment register (not applied)

(i) D5 unchanged. (ii) New planning decisions: D1 matrix gains
Planned/Knowledge-curated/Linkage classes; D6 staged offline extension
(§7.6); D7 catalogue split into snapshot vs knowledge layers (hybrid,
§7.3). (iii) ROADMAP M8 deferred list amended (routines/scheduling move
to a gated post-v1 milestone). (iv) INTEGRATIONS §8 unchanged unless
machine publishing is explicitly requested. Triggers: Training v1
gate-green; U-29 closed; V8 (catalogue); U-32/U-34/U-36/U-37
dispositions. Existing U-29…U-37/V1–V12 all remain binding; planning
adds register items for routine versioning, exercise-identity
governance, knowledge provenance/licensing, plan-vs-actual matching
definitions, execution-provider vocabulary (static, never a registry —
D2), staged offline manual logging, and plan privacy (§11).

### 7.6 Offline posture for planning (staged, needs D6 amendment)

D6 v1 stands (feedback online-only; manual creation excluded; no
training outbox). Proposed stages: **P0** routine/planned-session CRUD
online-only, offline reads stale-labelled. **P1a** online-only manual
actual creation (advisory `possible_duplicate` handling, owner-resolved,
no auto-merge). **P1b** offline manual logging (durable client UUID
trees in a training outbox with its own stable names/registry/
idempotency, logout counting both queues, full AGENTS §8 offline test
list). The three "manuals" (Recuerdos-manual / Speediance type-10 /
GMVoice off-machine) are never blurred — stats/PR double-counting is
the failure mode. iPhone runbook remains NOT RUN; no claim exceeds it.

## 8. Cross-domain AI architecture

Status unchanged: *Proposed*, no AI code/provider/dependency exists
([AI_ARCHITECTURE.md](../AI_ARCHITECTURE.md) header), gated on
Roadmap 9 / U-20. M10.2 extends the tool/consent model to kitchen and
composites; it selects no provider and builds nothing.

### 8.1 One assistant shell, per-domain tools, per-scope consent

One "Assistant" entry point (§3.1) — one consent surface, one egress
accounting point — with deterministic per-domain panels beside it
("Ask about this" seeds a *question*; the server re-derives context
from current rights at send time; panel data is never pre-sent).
Every turn shows provider class/identity, the exact scopes that will
be included with per-domain snapshot times, and excluded scopes
(e.g. "Feedback notes ✗ · H3 profile ✗"). Shared-scope external egress
needs **both** members; private scope needs only its owner; default is
no egress (AI_ARCHITECTURE §4). Conversations are per-principal,
ephemeral until explicitly saved; scope is **re-derived fresh per
turn** — revocation mid-conversation drops prior broader tool results,
never redacts-and-carries. Saved-insight visibility = intersection of
rights over all cited sources (DOMAIN_MODEL §5.3). AI disabled ⇒ entry
point and Ask actions disappear, no adapter is called, every
deterministic feature works (Roadmap 9 exit test).

### 8.2 Tool roadmap (all Proposed; principal is never a tool argument)

Existing finance/training/health sets stand as specified
(AI_ARCHITECTURE §5; ADR 0012 D8; ADR 0013 D8) with mandatory
completeness metadata on every training/health output. Kitchen adds
(egress scopes K1 stock/shopping aggregates, K2 recipe/meal-plan
detail, K3 preferences/free-text — K3 excluded from external egress by
default, H3-class):

| Tool | Owner | Completeness metadata (mandatory) |
|---|---|---|
| `stock_snapshot` | Kitchen (Grocy-projected) | source + contract version, `fetched_at`, `source_up` + `last_success_at`, qty/unit as reported |
| `find_recipes_with_stock` | Kitchen recipes × stock | recipe snapshot/hash per match, match-rule version, matched/missing counts, corpus searched, stock freshness |
| `get_recipe` | Kitchen recipes | recipe version/hash, fetched_at, per-ingredient completeness flags |
| `meal_suggestions_from_stock` | Kitchen | deterministic ranking rule + version (model narrates, never silently ranks), stock snapshot time, per-suggestion reasons |
| `shopping_gap` | Kitchen | required-vs-on-hand with units as reported, conversion version, `unknown_unit` preserved |

Composites present **side-by-side panels only** (U-54 accepted
principle): `finance_month_summary` (per-component scopes labelled;
unconsented components omitted-and-labelled, never filled from the
other member) and `training_vs_health_period_compare` (own rows only;
both domains' metadata shown; timezone-basis misalignment labelled;
`insufficient_data` per domain). No merged cross-domain metric, no
household training/health aggregate, no causal narration — ever.

**Refusals (source data cannot support):** medical diagnosis,
healthy-range verdicts, metabolic-age/BMR prescriptions, weight
targets, injury prediction, exact 1RM as measurement; precise
kcal/protein/micronutrient totals unless *every* ingredient has
quantity + known unit + source nutrition (qualitative "uses the
chicken already in stock" is the ceiling otherwise); allergen safety
verdicts (restate labelled source data only); causation ("training
caused weight change"); any finance figure requiring the other
member's private leg. All arithmetic is server-side; the model formats
given numbers only.

### 8.3 Provenance and freshness generalization (proposed)

DOMAIN_MODEL §5.3 today mandates derivation/sync snapshots only for
training-citing insights — underspecified for health, kitchen, and
composites. *Proposed* (recorded in AI_ARCHITECTURE §5 by M10.2
companion; DOMAIN_MODEL text itself unchanged until its own gate):
generalise `scope_digest` over per-domain `source_snapshots[]`
{domain, tool, scope label, as-of, derivation/normalization version,
contract version, snapshot ref (sync window | ingestion snapshot |
recipe/stock fetched_at+hash), covered range, bucket}. Kitchen
analogues of `derivation_version`: `recipe_match_rule_version`,
`unit_conversion_version`, `stock_snapshot_id`, `recipe_version_hash`.
Invalidation is per-domain independent (re-sync, re-ingest, membership
change, stock re-fetch, recipe edit, rule bump). Kitchen freshness
differs fundamentally: stock is *external-authoritative and
continuously changing*, so outputs carry `source_up`/`fetched_at`/
`last_success_at` and must refuse (`source_unavailable`) or degrade to
explicitly STALE snapshots with age shown — never present cached stock
as current. Unknown quantity ≠ 0 on hand. Raw payload archives (where
a future contract has them) are excluded from AI tools by construction
(training `SourcePayload` precedent).

### 8.4 Write proposals (read-first; confirm in the owning domain)

Model drafts → server validates (schema) → deterministic preview card
(full diff, target scope, cited refs, snapshot hashes; chat send is
never confirmation) → user confirms/edits in the **normal domain UI**,
re-authorizing at confirm time (rights, revisions, snapshot freshness;
stale preview re-renders or refuses) → normal write path:
finance via existing outbox (`source='ai'` + insight ref);
meal-plan via kitchen provider API through a server-side credential
*after* Recuerdos confirmation (offline/idempotency semantics depend
on the inspected contract — Kitchen ADR must state them honestly);
routine proposals **blocked** until the planning layer exists (§7).
Audit is payload-free (actor, entity, tool/scope, outcome; insight→
record link); prompts/contexts with private data are never logged.

### 8.5 Privacy specifics

Finance tools execute the SECURITY §4 transfer projection *inside* the
tool (single-leg results byte-shaped as plain income/expense, no
counterpart fields); viewer-scoped aggregates; differential-oracle
tests mirrored for AI outputs before any finance AI tool ships.
Kitchen scopes: K1/K2 household-shared (both-member consent for
external egress), K3 private-to-author (dietary/allergy notes can
reveal health conditions — H3 treatment: excluded from external egress
by default, own explicit opt-in). Notes are never converted to
measurements and never used to infer conditions for other tools
(training/health precedent generalised). No RAG/embeddings over
recipes, notes, or health text; no model access to raw payloads,
credentials, or external refs; no web browsing beyond authorized
kitchen systems without a new ADR.

## 9. Security, privacy, licensing, and operational risks

**Security/privacy.** Every new surface (kitchen lists/plans/AI tools,
planner, Home composites) is a new authorized path requiring its own
two-principal/household-scope tests before enabling — "unimplemented"
must never be reported as "proven secure" (SECURITY §8 pattern). Key
risks: cross-scope leakage via compositions (mitigated: server-side
principal-scoped DTOs, absence-in-data = absence-in-UI); credential
concentration (Cookidoo password/refresh ≫ scoped Grocy/Mealie tokens
≫ per-mapping GMVoice token — hence deferral order in §6.4/§10);
ingredient/exercise fuzzy matching silently misattributing (mitigated:
human-confirmed mappings only); stale stock presented as current
(mitigated: §8.3 labelling); AI context widening (mitigated: §8.1
re-derivation, principal-never-an-argument). Existing release blockers
stand: shared↔private transfer privacy test; two-principal suites per
domain; training/health privacy gates.

**Licensing.** Grocy MIT, miaucl/recote/DouweM Cookidoo clients MIT,
Mealie AGPL-3.0 (use the API; never copy code into Recuerdos).
Cookidoo recipe *content* is subscription-licensed Vorwerk content —
reference + on-demand display, no bulk mirroring (§6.4). Exercise
instructions/media have no evidenced licensed source (W-6).
Preferred-dependency policy (AGENTS §3) applies to any future client
library: verify maintenance/license before adoption; current
recommendation for Cookidoo is a fresh minimal Go client, not an
embedded dependency.

**Operational.** Each external system is a deployable the owner
backups/upgrades (simplicity budget, PRODUCT §5.6). Grocy/Mealie APIs
are unversioned in practice — pin + contract-test. Cookidoo surfaces
broke in 2026 and will again; adapters fail closed and degrade to
stale/unavailable labels, never to silent wrong data. Kitchen v1 must
pass "Recuerdos works fully with every external down" (composition
artifacts are Recuerdos-owned; projections degrade honestly).

## 10. Recommended milestone sequence

Numbers preserve existing ROADMAP history (1–11); kitchen is new.

| Order | Milestone | Gate / exit |
|---|---|---|
| 0 | **M10.2 discovery (this document)** | Companion reconciliations committed; `make docs-check` green |
| ∥1 | **Training v1 implementation** (ROADMAP 8) | U-29 + V1/V2/V11 (+parser-scope V-items); real-GM2 fixtures; two-principal release blocker; works-with-source-down |
| ∥1 | **Health v1 implementation** (ROADMAP 10) | ADR 0014 promotion gates (U-38 owner checks + formatter/golden vectors; U-48 picks); native prerequisites (persistence fix first); two-principal release blocker |
| 2 | **Shell/router generalisation slice** (prerequisite for any new-domain UI) | §3.2: router adoption, static registry, generalised logout-pending; invite/offline/SW regressions green. May ride with the first new-domain UI milestone |
| 3 | **Kitchen inspection** (docs + owner instances, INTEGRATIONS §8 checklist) → **Kitchen ADR (proposed 0015)** | Field-authority matrix, visibility, mapping/credentials, sync model, single-writer choices (W-1…W-3). No adapter before ADR Accepted |
| 4 | **Kitchen v1** (new ROADMAP 12) | Grocy read + Mealie read adapters; Recuerdos composition plan/shopping per ADR; household-scope privacy suites; works-with-all-externals-down |
| 5 | **AI foundation** (ROADMAP 9, finance-first, U-20) | Provider adapter + consent machinery + finance tools; AI-disable test. Training/health tools only after ∥1 domains exist; kitchen tools only after step 4 |
| 6 | **Cookidoo read-only pilot** (bounded, §6.4) | ES TOS reading; auth-stability watch; recorded fixtures; fail-closed Go client. Deferrable indefinitely without harming steps 3–5 |
| 7 | **Training planner + catalogue** (post-v1 ADR 0012 amendment, §7.5) | Training v1 gate-green; U-37/V8; staged offline (P0→P1). Machine publishing only via separate ADR (W-7) |

Health gates are independent of training/kitchen/AI sequencing and
must neither be serialized behind them nor shortcut (native
persistence-fix-first stands). Production hardening (ROADMAP 11) is
unchanged and still opens last among infrastructure milestones.

## 11. Unresolved decisions requiring owner input

Registered in [SPECIFICATION_REVIEW.md](SPECIFICATION_REVIEW.md) §3j
as U-59…U-68 by the M10.2 companion update. Until decided, the
*proposed* defaults in this document are recommendations, not scope.

| ID | Decision | Proposed default | Blocks |
|---|---|---|---|
| U-59 (W-1) | Adopt Kitchen as a Recuerdos domain? Which instances does the owner actually run (Grocy/Mealie)? Household-shared visibility? | Adopt; shared K1/K2, private K3 | Kitchen ADR |
| U-60 (W-2) | Meal-plan authority: Recuerdos composition plan vs Mealie-native | Recuerdos plan of references + explicit push | Kitchen ADR/v1, journey (a) |
| U-61 (W-3) | Shopping-list authority: Recuerdos unified vs Grocy-native | Recuerdos unified + explicit push | Kitchen ADR/v1 |
| U-62 (W-4) | Cookidoo: confirm deferral? Owner ES-TOS review? | Defer adapter; read-only pilot later (§6.4) | Step 6 |
| U-63 (W-5) | Training planner priority: confirm post-Training-v1 + ADR 0012 amendment (§7.5)? | Yes; history first | Step 7 |
| U-64 (W-6) | Exercise knowledge: hybrid snapshot+curated? Instructions source/licensing? | Hybrid (§7.3); curated instructions need a licensed/authored source | U-37/Step 7 |
| U-65 (W-7) | Machine publishing of routines (GMVoice write path): in or out? | Out, unless separately decided with own ADR | §7.4 write scope |
| U-66 (W-8) | Adopt TanStack Router as the shell prerequisite slice? | Yes, as dedicated slice before new-domain UI | Step 2 |
| U-67 (W-9) | Home as daily entry point vs peer destinations? | Home = today strip; domains peer (§3.3) | Shell slice |
| U-68 (W-10) | AI provider (U-20) + kitchen-AI gating confirmation | U-20 unchanged; kitchen tools after Kitchen v1 | Step 5 |

Carried open (unchanged): U-29/U-30/U-31/U-32/U-34/U-36/U-37 + V1–V12
(training transport/schema/catalogue); U-38/U-39/U-40/U-48 + promotion
gates (health freeze layers 2/4/5); U-20 (AI provider); U-54
(separate-panels principle constrains §8 composites); U-58
(nutrition-as-health-kind admission — kitchen nutrition does **not**
inherit ADR 0013's registry, §2/§6.3).

## 12. Explicitly deferred decisions

No amendment is proposed yet for: generic plugin/provider framework;
universal sync/search/calendar/notifications/profile; event bus or
cross-domain event choreography; nutrition as a health-domain kind
(U-58); shared household visibility for training/health; bulk Cookidoo
catalogue mirroring or Thermomix remote monitoring; GMVoice machine
dispatch/template publishing (absent W-7); embeddings/RAG/fine-tuning;
bidirectional kitchen sync; Grocy stock writes (until idempotency is
inspected); Recuerdos recipe co-editing (until/unless a future ADR
replaces the §6.3 projection default). Revisit triggers are measured
need documented per AGENTS §2.9 — a second evidenced transport, sync
lag causing data loss under per-domain adapters, owner-operated load
evidence — never "the workspace feels unified".

Proposed ADR amendments awaiting evidence (full register §7.5, §8.3,
§10): ADR 0012 planning amendment; Kitchen ADR (proposed 0015);
ADR 0013/0014 promotion path only (layers 2/4/5 gates); AI_ARCHITECTURE
§7 domain sequence + §5.3 generalisation (companion-recorded as
Proposed, DOMAIN_MODEL text untouched). Frozen layers (ADR 0014
Layers 1/3) change only via superseding ADR with contradictory
evidence.

## 13. Verification record and contradictions resolved

**Verified locally by the lead (2026-12-13):** baseline
`6ce3e8e8` == `origin/2.0`, clean tree; no router in `web/package.json`;
Go `handleStatic` SPA fallback serves deep links; M9 stale-summary
pattern in `FinancePanel.tsx`; DOMAIN_MODEL §5.3 mandates snapshots
for training-citing insights only; U-54 separate-panels principle;
highest U-number U-58 (new items start U-59). **Verified externally:**
Cookidoo/grocy/mealie sources in §6/[REFERENCES.md](../REFERENCES.md);
no live account accessed. **Not verified / not run:** owner Grocy/
Mealie instances, supported-API behaviour on them, ES Cookidoo
price/TOS, DouweM extension claims (Low), Grocy write idempotency,
any application test (documentation milestone — see companion report).

**Contradictions found and disposition (companion updates apply
these; ADRs untouched):**

1. [DESIGN.md](../DESIGN.md) header claims only slice-1/PoC UI exists
   while M7/M9 finance shipped (PRODUCT §3, DESIGN §5) → header + IA
   corrected (7 destinations, Training naming, freshness extension).
2. [PRODUCT.md](../PRODUCT.md) §4 names only workouts/health as future
   domains; kitchen absent → kitchen added as *Proposed/Unresolved*
   with W-1 gate; §6 non-goals unchanged.
3. [AI_ARCHITECTURE.md](../AI_ARCHITECTURE.md) §7 sequence omits
   kitchen; §5.3 generalisation missing → Proposed extensions recorded
   (§8), DOMAIN_MODEL untouched, kitchen tools gated.
4. [INTEGRATIONS.md](../INTEGRATIONS.md) has no kitchen section →
   §10 added (Grocy/Mealie proposed adapters, Cookidoo deferred),
   §§1–9 unchanged in substance.
5. [ROADMAP.md](../ROADMAP.md) has no kitchen milestone; M8 deferred
   list vs planner ambition → Milestone 12 added (gated on Kitchen
   ADR); planner recorded as post-v1 amendment path (§7.5), M8 exit
   criteria unchanged.
6. [ARCHITECTURE.md](../ARCHITECTURE.md) §3 proposes TanStack Router
   as if adopted; §5 module list lacks kitchen → **not edited in
   M10.2**; router adoption is U-66/Step 2, kitchen module opens with
   its milestone (both recorded here to avoid speculative edits).

Nothing in M10.2 changes ADR 0012 D5 conditions, ADR 0014 freeze
verdicts, or any SECURITY §10 invariant.
