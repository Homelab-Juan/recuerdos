# M8 attack-surface inventory (Roadmap Milestone 6)

- **Baseline verified:** branch `2.0`, HEAD
  `386f5d4131a09ff1202073a9625f606031e6b743` (M7 close), clean tree.
  `master` is the legacy application and was not used.
- **Method:** every registered route in `server/internal/api/server.go`,
  `server/internal/identity/http.go`, `server/internal/finance/http.go`
  and `server/internal/pocnotes/http.go` was enumerated and compared
  with `server/internal/api/openapi.yaml`; every SQL query in
  `server/internal/finance/store.go`, the transfer projections in
  `server/internal/finance/service.go`, audit writes, the request
  logger, and the frontend finance client/collections/panel were
  inspected. Attacker model: an authenticated household member with
  raw HTTP access (SECURITY_AND_PRIVACY §§2–4).
- **Status:** complete (M8). Findings F-1…F-9 below were fixed in
  the M8 slices following this inventory; the resolution record is
  [ADR 0010](decisions/0010-transfer-projection-and-household-integrity.md)
  and [SECURITY_AND_PRIVACY.md](../SECURITY_AND_PRIVACY.md) §11.

## 1. Route inventory

Auth column: `public` = no session; `session` = valid server session
(`PrincipalFromRequest`: user active + membership active, checked per
request); `+owner` additionally requires household-owner role;
mutations additionally require Origin + CSRF (finance/identity) as
listed in OpenAPI. Finance scope column uses the SQL predicate
`household = principal.household AND (shared OR owner = principal)`
unless stated otherwise.

| Route | Auth | Scope / projection | Derived data | Existence hiding |
|---|---|---|---|---|
| `GET /api/v1/healthz`, `/readyz`, `/openapi.yaml` | public | none (status/spec only) | none | n/a |
| `POST /auth/login` | public (+Origin) | generic `invalid_credentials`; rate-limited | session only | unknown login ≡ wrong password |
| `POST /auth/logout` | session+CSRF | revokes own session | none | n/a |
| `GET /auth/session`, `GET /me` | session (401+`authenticated:false` if none) | caller's own user/household DTO | none | n/a |
| `GET /auth/csrf` | session | rotates own CSRF token | none | n/a |
| `POST /auth/password` | session+CSRF | own password; revokes other sessions | none | generic credential error |
| `POST /auth/recovery/redeem` | public (+Origin, token in body) | generic invalid-token error | session only | single generic code |
| `GET /household`, `GET /household/members` | session | household members (login names, roles, states) — household-internal identity data, no finance payloads | none | n/a |
| `POST|GET /household/invitations`, `DELETE /household/invitations/{id}` | session+owner (+CSRF on mutations) | household invitations, no token material in list | none | missing/consumed: generic codes in OpenAPI |
| `DELETE /household/members/{id}`, `POST /household/members/{id}/recovery` | session+owner (+CSRF) | membership lifecycle; revoke kills target sessions | none | generic not-found/conflict |
| `POST /invitations/accept` | public or session (+Origin) | generic invalid-invitation error | session only | generic code |
| `GET|POST /finance/accounts`, `GET|PATCH /finance/accounts/{id}`, `POST …/{id}/archive` | session (+CSRF/Origin on writes, Idempotency-Key on create) | visible accounts only; `ownerUserId` serialized only for caller's own private accounts; derived balance per account | balance subquery per visible account | invisible ≡ missing (`404 not_found`) |
| `GET|POST /finance/transactions`, `GET|PATCH|DELETE /finance/transactions/{id}` | session (+CSRF/Origin on writes) | transactions joined through visible account; counterpart fields only for both-legs viewers (F-1) | cursor page over visible set | invisible ≡ missing; filters on invisible IDs yield empty page |
| `POST /finance/transfers`, `GET /finance/transfers/{id}` | session (+CSRF/Origin, Idempotency-Key on create) | creation needs write rights over **both** accounts (visible-set lookup, invisible destination ≡ missing); detail only for both-legs viewers | two-leg atomic create | single-leg/cross-household ≡ missing (`404`) |
| `GET|POST|PATCH /finance/category-groups`, `/finance/categories` | session (+CSRF/Origin on writes) | household-shared vocabulary (all members); no usage metadata in DTOs | none (usage only via viewer-scoped summary) | cross-household ≡ missing |
| `GET|POST|PATCH /finance/payees` (+PATCH scope) | session (+CSRF/Origin on writes) | shared payees + caller's own private payees (`ownerUserId` only on own private) | none | invisible private payee ≡ missing |
| `GET /finance/summary` | session | balances/flows/by-category/recent over visible set only | balances, income/expense, by-category, recent (all viewer-scoped SQL) | n/a (no IDs) |
| `GET|POST /api/v1/poc/notes` | `POC_DEV_MODE=1` + non-production only; startup refused in production | demonstrator principal header, grants no finance identity | n/a | absent in production |
| `GET /*` (static SPA) | public | embedded shell only; unknown `/api/` → `404 not_found` | none | n/a |

OpenAPI matches this registration exactly (22 finance operations,
15 identity operations, health/openapi/poc as documented).

## 2. Confirmed absences (no placeholder infrastructure added in M8)

Router registration, OpenAPI, frontend client and source grep agree:
**no export, SSE (`/events`), attachment, AI-tool, budget, split/tag
or GMVoice endpoint is registered.** Future implementations are gated
on dedicated privacy tests and must reuse the server-authorized
projections (ROADMAP Milestone 6 exit criteria; SECURITY §8/§11).

> **Addendum (2026-12-30, M1a):** since this inventory the harness
> run-event SSE (`GET /api/v1/ai/runs/{id}/events`, ADR 0027) is
> registered — a distinct contract from §4.1's `/api/v1/events`:
> session-authenticated, owner-scoped (hidden ≡ missing), CSRF n/a
> (GET), durable-event replay via `Last-Event-ID`. The §4.1 app
> invalidation stream, exports, attachments, budgets and split/tag
> endpoints remain absent; the AI-tool absence now covers the harness
> read-only catalog (15 tools, ADR 0027 D6) but still no write tools
> until M1c.

> **Addendum (2026-12-30, M1c):** the harness catalog spans 20 tools:
> the five proposal-gated training writes (`create_plan`,
> `update_plan`, `replace_exercise`, `set_preference`,
> `annotate_session`) joined it through the ADR 0026 S5b seam. Write-
> tool calls are captured into ONE proposal per run with N changes and
> never mutate in-run; the decision surface (`GET .../proposals`
> session-only read, `POST /api/v1/ai/proposals/{id}/resolve` with
> Origin+CSRF+Idempotency-Key) is owner-scoped (hidden ≡ missing) and
> audited payload-free (`ai.proposal.resolve`).

> **Addendum (2026-12-30, M2):** the harness catalog spans 21 tools —
> `find_similar_exercises` joined the read-only set (ADR 0027 M2): a
> deterministic attribute-driven ranking over the embedded Speediance
> catalogue (no model judgment, no embeddings; no remote writes — ADR
> 0021 unchanged). Candidates are the global library; the
> `logged_by_owner`/`last_performed` marks are owner-scoped (bounded
> scan; `truncated` rides the citation labels).

## 3. Findings to fix in M8

- **F-1 (transfer-kind disclosure).** `projectTransaction()` scrubbed
  `TransferID` for single-leg viewers but retained
  `type = transfer_leg`, which the list `type` filter could also
  select on, and single-leg void returned a distinct
  `invalid_transfer` error. `transfer_leg` + absent counterpart
  identifies a cross-visibility transfer and thus reveals that the
  unseen counterpart is not shared-visible. SECURITY §4.2 requires a
  plain inflow/outflow wire shape. *Fix (slice 2):* single-leg wire
  type is `income`/`expense` by sign; `type` filtering is
  viewer-aware; single-leg edit/void fail with the generic
  `invalid_state`. See ADR 0010.
- **F-2 (fail-open malformed transfers).** `projectTransaction()`
  scrubbed only when a counterpart account lookup failed; a transfer
  with ≠2 legs (or the viewed leg as the only leg) kept
  `TransferID`/`type`. `buildTransferProjection()` validated neither
  leg signs, equal magnitude, date/currency nor distinct accounts.
  *Fix (slice 2):* fail-closed validation; malformed transfers are
  never disclosed as linked and `GET /transfers/{id}` 404s.
- **F-3 (unscoped internal transfer loads).** `transferByID` /
  `transferLegs` in `store.go` loaded by transfer ID alone (no
  household predicate), relying on callers to authorize afterwards
  (all current call sites are the service projection/mutation
  boundary — audited, none reachable from handlers — but the design
  invites misuse). *Fix (slice 2):* household-scoped internal loads.
- **F-4 (taxonomy joins by ID only).** `txnVisibleJoin` and the
  transfer-leg join matched payees/categories by ID alone and
  selected raw `t.payee_id`/`t.category_id`, so a corrupted or
  mis-migrated row could surface a private payee name/ID on a shared
  transaction or another household's category/payee metadata.
  Account join also did not tie `t.household_id` to the account.
  *Fix (slice 3):* household- and scope-checked joins; IDs/names are
  projected only from an authorized join match; balance subqueries
  tie transactions to the account's household.
- **F-5 (household referential integrity).** Migration 00003 FKs
  validated globally-unique IDs only: cross-household
  account/payee/category/transfer references, and private owners who
  are not household members, were passable at the DB layer.
  *Fix (slice 3):* forward-only migration 00004 — composite
  `(household_id, …)` FKs, membership FKs for private owners, a
  `transfer_leg`⇔`transfer_id` CHECK, and payee-scope triggers;
  M7 rows preserved and proven by migration tests.
- **F-6 (audit gaps, no audit leak).** Finance audit details contain
  only `entityId`+`scope` (no amounts/names/notes) and no endpoint
  exposes audit history — verified good. But category-group
  create/update, category update and payee update wrote no audit
  event. *Fix (slice 5):* payload-free audit events on those
  mutations; regression tests assert no payload content and no
  audit-browsing route.
- **F-7 (request logging).** `securityHeaders` logged raw
  `r.URL.Path` at debug: finance/identity resource IDs appear in
  paths. *Fix (slice 5):* log the matched route pattern
  (`r.Pattern`) + status + duration; never raw paths/query/headers.
- **F-8 (frontend residual disclosure).** No `console.*` output in
  `web/src`; single-scroll panel, no finance IDs in URLs; transfer
  warning copy already present — verified good. The panel badged
  single-leg rows "Transfer" from the leaked `transfer_leg` type
  (F-1) and offered edit on them. *Fix (slice 6):* after the wire
  fix, single-leg rows render as ordinary inflow/outflow (edit
  attempts surface the server's generic `invalid_state`); bump the
  persisted finance `schemaVersion` so stale pre-M8 rows reset;
  extend Playwright e2e with raw network-response assertions.
- **F-9 (revocation coverage).** All finance routes resolve the
  principal per request via `PrincipalFromRequest` (session revoked /
  user disabled / membership revoked ⇒ 401) — code-verified, but no
  finance-level revocation tests existed. *Fix (slice 4):* HTTP-level
  tests for logout, membership revocation, password change and
  user disablement against finance routes.

Accepted residuals (documented, not findings): the shared leg's
amount/date/description are visible to the shared-account viewer by
design (SECURITY §4.1); household members see each other's login
names/user IDs via `/household/members` and `createdBy` provenance
(identity data, not finance data); a client-ID collision returns
`409 id_conflict` for an ID the caller already knows (128-bit random
IDs make guessing infeasible; no content is revealed); persisted
browser rows of a revoked user are outside server control
(OFFLINE_AND_SYNC §8).
