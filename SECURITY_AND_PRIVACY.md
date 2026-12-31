# Security and privacy architecture

This is a **critical** document. It defines the threat model, the
authorization model, and the privacy invariants that every other document
and every implementation must satisfy. Where another document and this one
disagree on access, **this document wins** and the discrepancy is a bug to
fix in the other document (tracked in
[docs/SPECIFICATION_REVIEW.md](docs/SPECIFICATION_REVIEW.md)).

Authorization is enforced **by the server on every request and every query
path**. Frontend visibility filtering is presentation only and is never a
security mechanism. The production server **must not trust the PoC
`X-Poc-Principal` header** — it exists only behind `POC_DEV_MODE=1` in the
demonstrator (`server/internal/pocnotes/http.go`) and must be absent from
production builds/routes (see ADR 0006 and AUTHENTICATION_AND_SESSIONS §9).

## 1. Protected assets

In priority order: (1) private financial records, balances and metadata of
each household member; (2) shared household financial records;
(3) credentials, password hashes, session tokens, invite tokens;
(4) health measurements and workout history; (5) AI prompts/contexts,
conversations, run transcripts/events, tool results, Personal Context
memory, retrieval indexes and insight/evidence provenance; (6) backups and
exports; (7) audit trails.
Availability matters, but a confidentiality failure between household
members is a **release blocker**, not a severity-graded defect
(AGENTS.md §8).

## 2. Threat model

| # | Threat | Mitigation (section) |
|---|---|---|
| T-1 | Household member B reads member A's private accounts/transactions/balances (the defining threat) | Server-side visibility derivation + scoped queries (§3–§4); two-principal tests (§9) |
| T-2 | Shared↔private transfer leaks the private side (IDs, balance, metadata, timing beyond the agreed shared-leg disclosure) | Transfer projection (§4) |
| T-3 | Revoked member retains access (stale session, cached data, SSE) | Per-request membership checks, session revocation (§5) |
| T-4 | Credential theft / session hijack | HttpOnly Secure SameSite opaque sessions, rotation, expiry (§6; AUTH doc) |
| T-5 | CSRF against same-origin mutations | SameSite + token/custom-header requirement (§6) |
| T-6 | XSS exfiltrating browser-local caches/outbox | CSP (already: `script-src 'self' 'wasm-unsafe-eval'`, no `unsafe-eval` — proven necessary by slice 2), no `dangerouslySetInnerHTML` of user data, output encoding |
| T-7 | Online password guessing / credential stuffing | Argon2id hashing, rate limiting + backoff, generic errors (AUTH doc) |
| T-8 | Cross-user replay of a pending offline outbox (shared device) | Principal-scoped namespaces + logout policy (OFFLINE_AND_SYNC §7) |
| T-9 | Backup/export theft reveals full DB incl. private data | Encrypted/access-controlled backup storage, authorized exports only (§8) |
| T-10 | AI provider receives data beyond consent/scope, or model output widens access | Authorized tools only, consent-gated egress, provenance (§7; AI_ARCHITECTURE) |
| T-11 | Sensitive data in logs/metrics/errors | Logging rules (§8) |
| T-12 | Insider at the homelab (host/root compromise) | Out of scope for app-layer design; mitigated operationally (backups encrypted at rest on separate storage, secrets not in repo). A compromised host defeats this single-instance design and is documented as residual risk. |
| T-13 | Misattributed training import — mapping error/inference or payload spoof writes one person's workouts under another's account | Subject-confirmed mapping only, credential-bound attribution, reject-unmapped, scoped upsert key (ADR 0012 D3; §3 below) |
| T-14 | Source-credential theft/misuse — stolen GMVoice per-mapping token (or Option-B Speediance secret) fetches full history bypassing session authZ | Per-mapping read-only tokens, digest-at-rest (Option A), secret storage outside the DB, rotation/revocation on disconnect/revoke (ADR 0012 D3). Speediance remembered credentials only by explicit per-connection opt-in, AES-256-GCM with per-connection HKDF key and AAD binding user/connection, `0600` outside DB, never returned/logged/audited, deleted on forget/disconnect/revoke (ADR 0030) |
| T-15 | Compromised/buggy acquisition source — fabricates records, overshares beyond the mapped user, or embeds third-party PII in trusted payloads | Fail-closed contract versioning, allowlist normalization, mapping-bound requests, generic error classes (ADR 0012 D4/D7) |
| T-16 | Raw-payload over-collection — archived source payloads retain profile/device/health-import PII beyond the normalized model; leaks via backup/export/AI/logs | Purpose-limited archive excluded from every read path by construction; excluded kinds dropped before storage; erasure cascade (ADR 0012 D7, DATA_GOVERNANCE §§4–5) |
| T-17 | Admin mapping abuse — household owner (or hijacked owner session, T-4) maps an attacker's account to a victim's external account | Subject (+ GMVoice-side) confirmation; owner role grants no mapping rights over others (§3.1, ADR 0012 D3) |
| T-18 | Training differential oracles — catalogue, sync-status, counts or aggregates reveal the other member's exercises, frequency or health inferences | Generic-only catalogue sharing, owner-scoped provenance/usage, no household training aggregates, owner-only sync status/trigger (§§3, 9) |
| T-19 | Sync trigger/timing abuse — other member observes or provokes sync timing to infer training times or exhaust upstream throttling | Owner-only status/refresh; pacing is per-mapping system behaviour, never other-member controllable (§9) |
| T-20 | External session-slot displacement — wrong-slot login signs the owner out of the official app; auto-relogin loops credential presentation (Option B / fixed GMVoice login) | Bike-slot discipline; disabled by default; automatic re-auth only when the owner opted into remembered credentials, at most once per 15 minutes per connection, parks with `auth_expired` on failure and never loops; unknown publish outcomes never retry; V2 live-verification gate stays open (ADR 0030, discovery §3.1) |
| T-21 | Misattributed weigh-in — spouse/child/guest steps on the scale while the subject's app is scanning (audited current app: single global profile, no slot/selection — anyone scanned is stored under it), writing one person's body-composition under another's account | Subject-confirmed binding bound to the ingest credential; exact slot-label match where produced, else bound-profile assertion (accepted residual for the current client); reject-ambiguous with no quarantine; no inference (ADR 0013 D3; §3 health bullet); owner tombstone remedy |
| T-22 | Credential/phone misuse — stolen per-mapping ingest credential, or another member using the subject's unlocked phone/app session, uploads or views health data (T-4/T-8/T-14 extension) | Per-device least-privilege digest credential on a separate seam, write-only; rotation revokes old with no grace; no cross-principal replay of queued uploads (ADR 0013 D3) |
| T-23 | Raw-frame/payload over-collection — BLE dumps or archived ingest payloads retain profile structs, device IDs, and other slots' readings; leak via backup/export/AI/logs (T-16 extension) | Raw BLE frames never reach the server; any adapter archive defaults to none and otherwise ADR 0012 D7 purpose limits, excluded from every read path; allowlist extraction before storage; erasure cascade (ADR 0013 D7) |
| T-24 | Health differential oracle — ingest outcomes, last-upload status, counts, or household hints reveal the other member's weigh-in timing/frequency (T-18/T-19 extension) | No household health feed/counts/SSE hints; owner-only status; generic errors naming no candidates; per-mapping scoped identity (no cross-subject collision oracle); two-principal differential tests (§§8, 10.7) |
| T-25 | Profile-snapshot inference — age/sex/height in payloads, logs, or AI egress identifies the subject, matches a weigh-in to a household member, or leaks quasi-identifying inputs | No profile-based attribution ever; snapshot minimization (no DOB/name/email); log/AI-external exclusions; derivation-input handling (ADR 0013 D3/D7) |
| T-26 | Scale history-buffer bulk upload — the app syncs stored multi-user scale history under one credential, depositing spouse/child readings before any per-person check | Per-event slot/binding check before storage; non-matching events dropped pre-storage; no quarantine/archive of unmapped events (ADR 0013 D3/D4) |
| T-27 | Fabricated/replayed measurements — a stolen credential (or the holder) submits invented or stale weigh-ins bypassing the scale entirely | Digest credential + throttle + rotation; idempotency-key replay safety within own scope; server honestly cannot prove BLE genuineness from an app payload absent device attestation (U-38) |
| T-28 | Remembered Speediance credential theft or cross-user decryption — volume/backup leak or swapped ciphertext exposes another user's provider password; status/audit leaks credential state | Opt-in only; AES-256-GCM with master key outside the DB, per-connection HKDF key and AAD binding household/user/connection/external account; `0600` atomic files; no plaintext in DB/logs/audit/API; status exposes booleans only; two-principal and ciphertext-swap tests; key loss degrades to reconnect (ADR 0030) |
| T-28 | Cross-principal harness leakage — conversation, run event, transcript, tool result, context snapshot, retrieval result or app SSE stream exposes another member's private data | Per-principal SQL scope on every path; no household/shared conversation context; per-principal SSE filtering; hidden≡missing; two-principal suites (§7, §8, §10.8) |
| T-29 | Memory/skill/MCP/RAG prompt injection or authority escalation — model or untrusted text alters owner/visibility/consent/origin/confidence, registers tools, or bypasses validation/safety | Server-derived immutable fields; AI proposals pending review; skills/MCP/tool/RAG/model content untrusted data; backend owns tools/consent/validation/safety; no model-supplied principal/visibility (§7, §10.9) |
| T-30 | Deleted/superseded/expired/revoked data persists or resurrects via summaries, FTS, pending proposals, context snapshots, active runs, transcripts or backups | Immediate propagation; reference-only snapshots; redaction/invalidation placeholders; active-run revalidation and fail-closed discard/retract; exact Litestream disclosure (§7, §8, §10.10) |
| T-31 | MCP transport/resumption confusion or allowlist bypass — stdio/OAuth/expose-server, unsupported protocol version, app SSE `Last-Event-ID` assumed for MCP, credential leakage | Pin SDK/protocol; Streamable HTTP only; operator allowlist/static server-side credentials; no stdio/OAuth/server exposure; MCP has no `Last-Event-ID` replay while app SSE does; payload-free logs (§7, §10.11) |
| T-32 | Evidence Coach safety/grounding/copyright failure — red-flag miss on the local model, model/skill overrides hard stop, citation match presented as semantic support, publisher content redistributed | Deterministic server-owned pre-screen before generation; fixed notices; write proposals blocked under hard stop; separate semantic-support verifier fail-closed; no full-text publisher ingestion; per-source redistribution flags; local-model eval gate (§7, §10.12; ADR 0029) |

Non-threats (accepted): the other household member legitimately sees the
shared leg of a cross-visibility transfer — amount, date, description of
*that shared leg* — because it is a shared-account movement. That residual
disclosure is inherent and specified in §4.3.

> **M7 implementation note (2026-12-12):** §§3–4 are implemented for the
> finance core (ADR 0009): repository SQL carries the visibility predicate
> (`visibility='shared' OR owner_user_id=:principal`), single-leg DTOs
> omit counterpart fields entirely, aggregates are viewer-scoped, finance
> mutations write payload-free audit events atomically, and voiding a
> cross-visibility transfer requires rights over both legs. The exhaustive
> attack-oriented hardening pass (exports/SSE/AI paths) remains Roadmap
> Milestone 6.
>
> **M8 (Roadmap Milestone 6):** adversarial hardening of the existing
> finance surface — attack-surface inventory
> ([docs/M8_ATTACK_SURFACE.md](docs/M8_ATTACK_SURFACE.md)), the resolved
> single-leg wire-type contract and household referential integrity
> (ADR 0010, migration 00004), viewer-aware transfer filtering,
> fail-closed malformed-transfer handling, route-pattern logging, and
> two-principal IDOR/differential/revocation test suites. Export, SSE,
> attachment and AI endpoints **remain unimplemented** and are gated on
> their own privacy tests (§8, §11).

## 3. Authorization model

- **Principal** = authenticated user (server session). Every protected
  handler resolves: user → current household membership (non-revoked) →
  resource scope. No membership ⇒ no household data, regardless of IDs
  presented.
- **Visibility is derived server-side** from persisted account/scope
  (DOMAIN_MODEL §3), never from caller-provided fields. A create/update
  payload containing `visibility`, `owner_user_id`, `household_id`,
  `created_by`, `revision` (other than the expected-revision concurrency
  field), or balances is either rejected or ignored-and-overwritten
  server-side — implementation must choose *reject* for visibility/owner
  fields (proposed) and document it in the OpenAPI contract.
- **Scoped queries, not load-and-redact.** Repositories must filter by the
  principal's permitted account/scope set in SQL. Loading broad records
  and redacting afterwards is forbidden (AGENTS.md §6): it leaks via
  counts, aggregates, timing, and error paths even when the final DTO is
  clean.
- **Existence hiding:** requesting an ID the principal cannot see returns
  the same response as a non-existent ID (`404` with the generic error
  shape) — never `403`-vs-`404` oracle distinguishing "exists but private".
- **Aggregates** (balances, totals, reports, search counts) are computed
  over exactly the visible set. A shared total must never include a
  private amount the viewer cannot see; a combined view for the owner
  labels its scope.
- **Every path is authorized:** list, detail, create, update, delete,
  search, aggregates/reports, export, SSE subscription, attachments
  (download and metadata), and AI tool/data routes. SSE events carry only
  authorized-scope hints ([API_CONTRACT.md](API_CONTRACT.md)).
- **Training (ADR 0012 D2/D3):** training rows carry **no visibility
  field** — scope is derived solely from the persisted session
  `owner_user_id`, chained in SQL through exercises/sets/feedback with
  household+owner agreement (ADR 0010 D3 pattern); there is no shared
  training scope in v1 and no household aggregate over training data.
  Create/update payloads bearing foreign `user_id`/`household_id`/
  `external_id`/`via` (or finance-style `visibility`/`owner_user_id`)
  are rejected or overwritten server-side, never honoured. Identity
  mapping is confirmed by the data subject only (§3.1: the household
  owner manages membership/features, never another member's mapping,
  credentials, or training visibility); attribution derives only from
  the mapping bound to the credential — never from payload fields.
  Catalogue generic entries may be household-readable; snapshot
  provenance and every usage join are owner-scoped (§9).
- **Health (ADR 0013 D3):** health rows carry **no visibility
  field** — scope is derived solely from the persisted event
  `owner_user_id`, chained in SQL through metric values, profile
  snapshots and notes with household+owner agreement; there is no
  shared health scope and no household aggregate in v1. Ingestion
  attribution derives only from the subject-confirmed binding bound
  to the per-device credential (exact slot-label match where the
  client produces one, otherwise the bound-profile assertion — the
  audited app has no slots) — never from payload fields
  (`user_id`/`household_id`/`visibility`/`source` etc. are rejected),
  email/name/login similarity, company ID, weight plausibility, or
  profile-field resemblance. Ambiguous events
  store nothing (no quarantine). The device credential resolves on
  a **separate seam** from `PrincipalFromRequest`, is write-only on
  the ingestion route, and gains nothing on session routes. The
  household owner role grants no health read/mapping/credential
  rights (§3.1). Metric-registry generic definitions carry no
  private data; every measurement-derived row is owner-scoped.

### 3.1 Roles

Only two roles exist in v1 (DOMAIN_MODEL §2): household **owner** and
**member**. Their finance rights are identical per visibility; the owner
additionally manages membership/invites and is the bootstrap-provisioned
administrator. There is no support/admin impersonation, no read-everything
operator role in the application layer.

## 4. The shared/private transfer — rigorous specification

Definitions: a transfer has two legs, each a transaction on its own
account (DOMAIN_MODEL §4.4). Leg visibility = its account's visibility.
The server stores the leg link (`transfer_link`) internally. **The link,
both leg IDs as a pair, and the canonical `transfer_group_id` are only
ever disclosed to a principal who can see both legs.** For a principal who
sees exactly one leg, the DTO for that leg contains **no counterpart
fields at all**: no counterpart account ID or name, no counterpart
transaction ID, no `transfer_group_id`, no counterpart balance, currency
(except what the visible leg itself carries), category, description, or
timestamps. Absence — not a redacted placeholder — is the representation.

| Case | Owner of private side sees | Other household member sees |
|---|---|---|
| shared → shared | both legs, linked, full detail | both legs, linked, full detail (both accounts are shared) |
| shared → private | both legs linked; private leg full detail | **shared (source) leg only**, as an ordinary shared outflow, with no counterpart fields. No private account identity, ID, balance, or metadata. |
| private → shared | both legs linked; private leg full detail | **shared (destination) leg only**, as an ordinary shared inflow, with no counterpart fields. |
| private → private | both legs linked (only possible when both accounts belong to the same user; two members' private accounts cannot be transfer endpoints for each other — the creator must own both private accounts) | nothing |

Rules that make this hold:

1. **Creation:** creating a transfer requires write access to *both*
   accounts (shared: member; private: owner). A member cannot create a
   leg into/out of another member's private account; the server rejects
   the whole transfer atomically.
2. **Projection before serialization:** the transfer/link join happens
   server-side; the per-principal projection above is applied before any
   DTO, aggregate, export row, SSE hint, log line, or AI context is built.
   The wire representation for the single-leg viewer is indistinguishable
   in shape from a non-transfer shared income/expense of the same amount
   (**resolved in M8, ADR 0010 D1:** the leg keeps
   `type = transfer_leg` internally and for both-legs viewers on the
   wire; for a single-leg viewer it is presented as a plain
   inflow/outflow — `income` if positive, `expense` if negative — with
   no transfer association fields and no "counterpart is private" flag,
   which would itself be metadata. The generic fact that the movement
   is a transfer leg is *not* disclosed to a single-leg viewer:
   `transfer_leg` + absent counterpart would identify a
   cross-visibility transfer. List type filtering follows the same
   projection (`type=transfer_leg` selects only both-legs-visible
   legs). In the UI a single-leg leg renders as an ordinary shared
   inflow/outflow; the "Transfer" badge appears only for both-legs
   viewers — see DESIGN §4.)
3. **Aggregates:** shared balances/reports for the other member include
   only the shared leg (which genuinely moves shared money). Household
   net-worth figures shown to the other member exclude the private leg
   entirely; figures shown to the owner may include both but must be
   labelled by scope.
4. **Edits/deletes:** editing or deleting one leg of a cross-visibility
   transfer requires rights over that leg; the server prevents leaving a
   dangling single leg in a broken state (editing amount/date of one leg
   of a two-leg transfer updates or rejects per API_CONTRACT rules —
   silent one-sided amount edits are forbidden). Deleting a leg by its
   owner tombstones the transfer as a whole server-side; the other
   member's view of the shared leg disappears at the same revision
   (they see a deletion of a shared record they could see — that is
   legitimate shared-record lifecycle, still with no private metadata).
   *M8 (ADR 0010 D1):* voiding additionally requires rights over
   **both** legs; a single-leg edit/void attempt fails with the
   generic `409 invalid_state` and writes nothing. The refusal itself
   is the accepted residual differential (a plain expense would
   succeed) — it names neither transfers nor private accounts and
   discloses no counterpart identity.
5. **IDs do not leak by construction:** because the counterpart IDs are
   absent (not hashed, not obfuscated), there is no correlation oracle.
   Client-generated leg IDs are random UUIDs, so the shared leg ID
   reveals nothing about the private leg ID.

### 4.1 Residual, agreed disclosure

The shared-leg viewer learns: that shared money left/entered a shared
account, its amount, date, and the shared leg's own description/payee if
the creator put them there. Amount+date therefore also bound the private
leg's amount (same currency, v1) and date. **This is accepted by design**
— it is the meaning of moving shared money — and must be explained in the
transfer-creation UI to the creator. Minimization duties remain: the
creator is warned not to put private-account-identifying text in the
shared leg's description (DESIGN).

## 5. Household membership and revocation

- Revoking a member: server sets `revoked_at`, deletes/revokes **all of
  that user's sessions immediately**, and all subsequent requests fail
  authorization (including SSE reconnects and offline outbox deliveries —
  a queued mutation from a revoked principal is rejected, never applied
  under another session). Browser-local data of the revoked user is
  outside server control (OFFLINE_AND_SYNC §8).
- The revoked user's **private records are not transferred** to the
  remaining member; they become inaccessible to everyone via the API
  (retained server-side pending the deletion governance in
  [DATA_GOVERNANCE.md](DATA_GOVERNANCE.md); U-4 tracks the end-state
  decision: retain-for-owner-return vs purge-after-export).
- Shared records the revoked user created remain household records
  (provenance `created_by` preserved); the remaining member's rights over
  them are unchanged.
- **Training on revocation/disable (ADR 0012 D3):** the same act stops
  that user's sync, disables their mapping, and revokes/deletes the
  source credential at the source (audited) — not only sessions (T-3
  extension). Their training rows become API-inaccessible to everyone
  (U-4 end-state); queued feedback from the revoked principal is
  rejected per request and never replayed under another session (a
  revoked principal can never re-establish the session ADR 0011 D6
  pauses for, so the queue is stranded on-device, never delivered).
  Reactivation does not silently resume sync: a fresh mapping/
  credential confirmation is required. Browser-local persisted training
  rows of the revoked user are not remotely erasable (accepted
  residual, OFFLINE_AND_SYNC §8).
- **Health on revocation/disable (ADR 0013 D3):** the same act stops
  that user's ingestion, disables their health binding, and revokes
  their ingestion credential (audited). Their health rows become
  API-inaccessible to everyone including the household owner
  (retained pending U-4). Queued native-app uploads from the revoked
  principal are rejected per request and never replayed under
  another session or credential; reactivation requires fresh
  binding confirmation and never auto-resumes the stale queue.
  On-device/phone-local and browser-local copies are not remotely
  erasable (accepted residual, OFFLINE_AND_SYNC §8). There are no
  shared health records for the "shared survives" clause to apply to.
  *(M10.1.1: the audited app's single-profile events arrive under a
  bound-profile assertion, not a slot match — the wrong-person
  residual is accepted and tombstone-remedied, T-21.)*
- Invites and bootstrap: AUTHENTICATION_AND_SESSIONS §§5, 7. No public
  registration endpoint exists to abuse.

## 6. Session, CSRF, XSS (summary; AUTHENTICATION_AND_SESSIONS is normative)

- Opaque server-side sessions in SQLite, `Secure; HttpOnly; SameSite`
  cookies, rotation on login/privilege change, absolute + idle expiry,
  server-side revocation on logout/revoke/password change.
  *Implemented (M6):* Argon2id (m=19456 KiB, t=2, p=1), 14 d idle / 30 d
  absolute sessions, `__Host-` cookie in production, session-bound CSRF
  synchronizer tokens + Origin validation, login throttling, generic
  credential errors, digest-only token storage — exact record in
  AUTHENTICATION_AND_SESSIONS §12.
- Mutations require CSRF defense: SameSite cookie alone is **not**
  sufficient design credit — a token (or equivalently strong custom-header
  requirement validated server-side) per AUTH doc §4.
- CSP as implemented today (`default-src 'self'`, `script-src 'self'
  'wasm-unsafe-eval'`, `worker-src 'self' blob:`, `connect-src 'self'`)
  is the baseline; any AI/provider egress via `connect-src` must be an
  explicit, reviewed exception (AI_ARCHITECTURE). React output encoding;
  no HTML injection of user/AI text.

## 7. AI access to private data

AI features consume **only** data the requesting principal may already
see, assembled server-side through authorized typed tools — never raw DB
queries, never another principal's scope, never a "household-wide context"
that bypasses §4 projections. Sending private-scope data (even the
requester's own) to an **external** provider requires that provider to be
operator-configured *and* the user's explicit consent for that scope
([AI_ARCHITECTURE.md](AI_ARCHITECTURE.md)). Insights inherit the
intersection of cited sources' visibility (DOMAIN_MODEL §5.3). A model
response is untrusted input: it is rendered as text, schema-validated,
and never executed as SQL, HTML, or a mutation without the normal
authorized mutation path and user confirmation.

**Personal AI Harness (ADR 0027–0029, Accepted — owner 2026-12-30;
M0 complete, M1a not started):**

- **Conversations, runs, transcripts, SSE (ADR 0027).** The harness lives in
  `server/internal/ai` behind the existing session/CSRF/Origin seam. Every
  conversation, run, run event, tool call/result, context snapshot and app
  SSE stream is authorized per principal in SQL; there is no shared or
  household conversation/context. Revocation/membership change re-scopes the
  next request immediately and affects live/pending runs. Tool results,
  transcripts and SSE payloads never contain another principal's data, and
  resolve exactly as hidden≡missing for nonexistent IDs.
- **Personal Context memory and retrieval (ADR 0028).** Memory is
  user-scoped, non-canonical, server-owned: owner, visibility
  (`private | shared`), origin (`user_declared | ai_inferred`), provenance
  and validity are derived/stamped by the backend; the model/API never
  supplies principal/owner/household/visibility. Inferred items default to
  private and stay pending until explicit user review; AI cannot raise
  confidence, flip origin, change visibility, or supersede/override a
  user-declared item without explicit review (approval creates a new
  `user_declared` revision linked to its source). `memory.search` applies
  authorization and a **SQL prefilter before ranking/limit**, excludes
  pending/rejected/superseded/expired/conflicting/deleted items, rejects
  secrets/credentials and full financial or health payloads, and audits
  payload-free. External egress needs explicit scope labels and consented
  items; **MCP/third-party tools and RAG never receive memory unless
  explicitly selected/permitted**, and there is no automatic memory creation
  from tool/RAG output.
- **Deletion/supersession and active runs (ADR 0028).** Deletion,
  supersession, expiration and authorization loss propagate immediately to
  retrieval/FTS, summaries, derivatives, pending proposals, context-snapshot
  resolution and SSE replay. Context snapshots are reference-only (refs +
  hashes, never memory text) and cannot replay into a later run. Tool
  results/excerpts and transcript content linked to a source are redacted or
  replaced with an invalidation placeholder on source deletion/supersession.
  Every active run revalidates refs before each model call, tool call and
  final commit and **fails closed** on a deleted/superseded/unauthorized
  ref: uncommitted output discarded, streamed tokens marked retracted, not
  committed; pending proposals become stale; no silent mid-flight revision
  switch. Unlinked semantic paraphrases in free text cannot be reliably
  detected — documented as a limitation.
- **MCP, skills and untrusted content (ADR 0027 D4/D5).** MCP client is
  pinned to `github.com/modelcontextprotocol/go-sdk v1.9.1` (minimum Go
  1.26.0; repo keeps its higher declared version), protocol `2026-07-28`,
  **Streamable HTTP only**, operator allowlist, static server-side
  credentials, tools-only, no stdio, no OAuth client flow, and Recuerdos is
  **not exposed as an MCP server** in this scope. Unsupported versions fail
  closed. Tool namespace `mcp__<server>__<tool>`; MCP annotations/results are
  untrusted data. **App chat/run SSE** has durable ordered events with
  `Last-Event-ID` replay/dedup; MCP `2026-07-28` has **no `Last-Event-ID`
  stream resumption** (re-subscribe/re-list after disconnect) — never reuse
  app SSE assumptions for MCP. No vector extensions; `modernc.org/sqlite/vec`
  stays unimported. `agentskills.io` skills are untrusted instructions, not a
  security boundary: no scripts initially, permission metadata advisory only;
  a skill cannot register tools, alter consent, bypass validation, grant
  memory/tool access or override safety. The backend enforces tools,
  authorization, consent, schema validation and deterministic safety.
- **Evidence Coach (ADR 0029).** Server-owned deterministic hard-stop
  pre-screen runs **before model generation**; when it fires it returns a
  fixed server-owned emergency/same-day notice and blocks routine write
  proposals for the run. Skills/model output cannot override or remove a hard
  stop; warnings are trusted server context requiring explicit acknowledgment
  before any write proposal but not blocking read-only conversation. No
  diagnosis; advice stays at the strength evidence supports. Evidence access
  is only through typed authorized tools (`evidence.search`/`evidence.get`) —
  no raw SQL, browser-supplied evidence, or web evidence initially.
  Mechanical citation/provenance validation (claim ID in-run, source metadata,
  quoted span) proves attribution only; a **separate semantic-support
  verifier** checks support at the claimed strength, and on unavailability or
  failure the run repairs (bounded) or refuses — never labelled "verified".
  The KB stores citation metadata, structured claim summaries and short
  attributed quotations only; **never full-text ingestion/redistribution of
  publisher research**; per-source redistribution flags govern allowlist and
  exports. Enablement requires local-model evals on the **actual configured
  Pyroclast model, quantization and shim** with owner-approved thresholds;
  fail closed when telemetry/verification is unavailable; rerun on any model,
  prompt, skill or tool change.

## 8. Exports, backups, logs, audit

- **Export** returns only the requester's authorized scope, through the
  same projections as the API (a shared↔private transfer exports for the
  other member as the single shared leg, with no counterpart fields).
  Exports are generated server-side per request; no export contains
  other principals' private data, password hashes, or session material.
- **Backup confidentiality:** Litestream replicas/backup storage are
  treated as containing the full plaintext DB (private data included):
  separate storage, access-controlled, encrypted where the backend
  supports it (backend choice *Unresolved* U-11; the local file-replica PoC
  proves mechanics, not confidentiality). Restore drills are mandatory
  ([DEPLOYMENT_AND_OPERATIONS.md](DEPLOYMENT_AND_OPERATIONS.md)).
- **Audit trail:** security-relevant events (login success/failure,
  logout, invite create/accept, membership revoke, export, sensitive
  deletions) are logged server-side with principal, timestamp, and
  outcome — **without** record payloads.
- **Logging rules (must):** never log credentials, cookies, invite/reset
  tokens, full financial or health payloads, private account IDs/names in
  shared contexts, or AI prompts containing private data. Log request
  IDs, routes, statuses, durations, and entity IDs only where the
  viewer scope is unambiguous. Errors returned to clients use generic
  messages; detail goes to server logs only if it contains no protected
  data. *Implemented (M8):* the request logger records method, matched
  route pattern (`r.Pattern`), status and duration at debug — raw URL
  paths (which contain resource IDs) and query strings are never
  logged, regression-tested in `server/internal/api/server_test.go`.
- **External-provider credentials (ADR 0016):** OkOK cloud
  email/password pairs are stored only in `0600` server-side secret
  files outside SQLite (never digested — OkOK re-login requires the
  plaintext; MD5 applied at login only), never in the database,
  logs, metrics, audit records, or any API response. Link/sync
  errors are generic; upstream codes, tokens, and other roles'
  identifiers never reach storage or responses. Disconnect deletes
  the secret file.
- **Audit trail (M8 record):** every finance mutation (accounts,
  transactions, transfers, categories, category groups, payees —
  create/update/archive/void) appends a payload-free audit row inside
  the mutation transaction: actor, event type, `entityId`, `scope`
  only — no amounts, names, notes or counterpart leg IDs (tested in
  `server/internal/finance/audit_test.go`). No endpoint exposes audit
  history to household members (verified: no audit route is
  registered). A future audit/export/SSE surface must authorize per
  principal before exposing even entity IDs.
- **Feature gates (M8):** no export, SSE, attachment or AI data
  endpoint is registered today (verified in router registration and
  OpenAPI — [inventory](docs/M8_ATTACK_SURFACE.md)). When implemented
  they must (a) reuse the server-authorized projections including the
  ADR 0010 single-leg wire type, (b) ship two-principal privacy tests
  (detail, list, aggregate, IDOR, differential) before enabling, and
  (c) never widen visibility. Unimplemented features are **deferred,
  not proven secure**.
- **Harness audit/logs and Litestream (ADR 0027–0029, Accepted —
  M0 complete, M1a not started):** harness
  security events (run start/cancel/fail-closed invalidation, memory
  create/review/delete/supersede, retrieval authorization denial, MCP server
  connect/disconnect, hard-stop fire, verifier unavailable) are audited
  **payload-free** — actor, internal IDs, generic outcome/reason only; never
  prompts, conversation text, tool results, memory contents, SSE payloads,
  evidence quotations, credentials or provider responses. General logging
  rules forbid the same payloads, and request logs keep the M8 route-pattern
  rule (never raw paths carrying conversation/memory/run IDs). No audit
  route is exposed to members without per-principal authorization. Backup
  confidentiality covers the full DB including conversations, transcripts,
  memory and FTS indexes; application deletion is immediate in live state
  but **not selective erasure from Litestream backups** (exact limitation in
  DATA_GOVERNANCE §5 / ADR 0028 §6; object-storage retention/versioning can
  extend it; restore within retention may resurrect deleted data).
- **Harness release gate (Accepted; not implemented):** no harness conversation/run/SSE/
  memory/retrieval/skills/MCP/Evidence-Coach endpoint is enabled until its
  slice's gates pass: two-principal authorization on every conversation/run/
  transcript/tool-result/context-snapshot/memory/retrieval/SSE path,
  hidden≡missing and differential checks, deletion/supersession propagation
  plus active-run fail-closed/retraction, payload-free audit/log assertions,
  app-SSE `Last-Event-ID` replay/dedup tested separately from MCP
  re-subscribe/no-resumption, no MCP stdio/OAuth/server-exposure, and
  Evidence Coach local-model evals (actual Pyroclast model/quantization/shim)
  plus hard-stop/semantic-support/copyright gates (ADR 0029;
  TESTING_STRATEGY §2.1–§2.2). M1a is backend-only MCP-less and memory-less;
  unbuilt features remain deferred, not proven secure.
- **Training audit/logs (ADR 0012):** audit payload-free events for
  mapping create/change/unmap, credential issue/rotate/revoke,
  disconnect, re-attribution, sync auth-failure park, and the
  revocation cascade — actor, internal mapping ID, outcome only; never
  external account refs, emails, token material, or record payloads.
  Sync/transport errors reduce to generic classes before storage or
  logs; upstream URLs (trainingIds), credential headers and error
  bodies are never logged (§8 route-pattern rule applies to training
  routes specifically, whose query strings carry exercise names/dates).
  No member-facing audit route may be added without per-principal
  authorization (as M8).
- **Training implementation/release gate (M13, ADR 0021):** owner-session
  routes are deployed for the owner's self-test, but provider behavior is not
  validated. SQL paths
  scope by the resolved owner and household; the Go suite now checks
  two-principal list/detail/plan isolation, hidden≡missing HTTP responses,
  and raw-archive non-exposure on current workout DTOs. The tool registry is
  allowlisted read-only; there is no search/export/SSE endpoint or live AI
  orchestrator. The owner reported an incomplete sync before the owner-directed
  removal of Recuerdos egress policies; no window was covered and a retry is
  pending. The namespace currently has no NetworkPolicy/CiliumNetworkPolicy,
  so outbound access is unrestricted by a Recuerdos-level policy during this
  test; restore least privilege afterward. Before broader production use or
  compatibility claims, complete the owner-supervised GM2/V2′ checks and
  review HTTP/security coverage against the deployed configuration. No live
  Speediance request has been made by the implementation agent. New search, aggregate,
  export, SSE, or conversational AI paths still require their own two-principal
  and raw-payload containment tests before they are added.
- **Health audit/logs (ADR 0013):** audit payload-free events for
  binding create/confirm/unmap/revoke, credential issue/rotate/
  revoke and generic auth-failure parks, tombstone/restore,
  attribution correction, export generation, hard purge, and the
  revocation cascade — actor, internal entity ID, outcome only;
  never measurement values, profile-snapshot fields, device/slot/
  external refs, credential material, or payload hashes (a hash over
  a low-entropy measurement is a dictionary oracle). Ingest security
  rejections audit by generic class only (invalid credential /
  unmapped / slot mismatch / unknown contract major). *M10.6
  implementation record:* an accepted ingest writes one payload-free
  audit row (`health.measurement_event.create`, entity ID + outcome
  only) atomically in the acceptance transaction — the M10.5/M10.6
  atomicity contract (ADR 0014 D4) — and pairing create/exchange/
  revoke write likewise payload-free rows; no secret, fingerprint,
  slot digest, or measurement value ever enters an audit row. Request/route logging follows the M8
  route-pattern rule (health route patterns only, never IDs/values).
  No member-facing audit route without per-principal authorization.
- **Health feature gate (release blocker, §10.7):** no health
  endpoint — ingest, read, trends, export, AI tools, or SSE — is
  enabled until the two-principal suites pass: differential
  invariance (byte-identical other-member responses across ingests/
  tombstones/mapping changes), hidden≡missing on every path,
  ingest-binding rejection storing zero rows anywhere (incl.
  ambiguous/guest/bulk-buffer cases), mapping authority + reverse
  uniqueness, revocation cascade incl. queued uploads, export and
  raw-payload containment canaries, and tombstone non-resurrection.
  Buckets must never mix across providers/algorithms in any aggregate.

## 9. Authorization matrix (normative, v1 proposal)

`R/W/D` = read/create-or-update/delete. "Owns" = the account/record's
`owner_user_id`. Shared-record write rights beyond the creator are
**Proposed** (any member) — U-1 tracks owner confirmation; the privacy
columns do not depend on that decision.

| Data class | Member A (owner of A-private) | Member B | Revoked ex-member | Unauthenticated |
|---|---|---|---|---|
| A-private accounts & transactions | RW D (own) | — (404) | — | — |
| B-private accounts & transactions | — (404) | RW D (own) | — | — |
| Shared accounts & transactions | RWD | RWD | — | — |
| Shared→private transfer | both legs (as A) | shared leg only | — | — |
| Private category/payee/tag | CRUD own | — sees none of A's | — | — |
| Shared category/payee/tag | CRUD | CRUD | — | — |
| Budgets (future) | per scope | per scope | — | — |
| Attachments | exactly as parent transaction | exactly as parent | — | — |
| Workouts / health (general) | own only | own only | — | — |
| Imported sessions/exercises/sets (+ payload archive) | R (own); reported fields immutable | — (404) | — | — |
| Local tombstone-override of imported session (U-22) | D-local/restore (own) | — (404) | — | — |
| Manual sessions (future creation; v1 source-manual rows read as imported) | CRUD own (when offered) | — (404) | — | — |
| User feedback (session-level v1) | CRUD (own sessions only) | — (404, incl. create-on-hidden) | — | — |
| Training aggregates/PRs/progression/muscle/search | R (own SQL scope; never household-combined) | — (own only, never A's) | — | — |
| Exercise catalogue — generic entries (deferred sync) | R | R (generic only) | — | — |
| Catalogue snapshot provenance + usage joins | R (own) | — (no fields) | — | — |
| Sync status/freshness + manual refresh trigger | R/trigger (own) | — | — | — |
| Identity mapping create/change/unmap | subject confirms + controls (own) | — | — | — |
| Source credential issue/rotate/revoke/disconnect | CRUD (own, subject-authenticated) | — | auto-revoked on revoke/disable | — |
| Household membership mgmt (training-relevant part) | owner: membership lifecycle only — cascade disables mapping/credential on revoke; **no** training read/mapping rights | — | — | — |
| Health measurements (imported body-composition, events+values) | R own; reported fields immutable; tombstone/restore own | — (404) | — | — |
| Manual health measurements (deferred past v1, ADR 0013 D5) | CRUD own (when offered) | — (404) | — | — |
| Health trends/aggregates/search | R (own SQL scope, single comparability bucket; never household-combined) | — (own only, never subject's) | — | — |
| Health binding (bound profile/slot label/subject) create/confirm/unmap | subject confirms + controls (own) | — (404, hidden ≡ missing) | auto-revoked on revoke/disable | — |
| Health ingestion credential issue/rotate/revoke | CRUD (own, subject-authenticated) | — | auto-revoked in cascade | — (generic reject) |
| Health ingest endpoint | push-only under own mapping credential; no read rights | — | rejected | — |
| Health upload/last-sync status | R (own) | — | — | — |
| Health profile snapshot | derivation-only; owner-visible only as retained fields | — | — | — |
| Raw BLE frames | not stored server-side (no access) | — | — | — |
| Ingestion-payload archive (none in v1 — U-51 closed M10.1.1) | — (no such data exists server-side) | — | — | — |
| Health metric registry — generic definitions | R | R (generic only) | — | — |
| Household membership mgmt | owner only | — | — | — |
| Own profile / sessions | own | own | suspended | login only |
| Export | own authorized scope | own authorized scope | — | — |
| AI insights/context | within own authorized scope | within own | — | — |
| Conversations/runs/run events/app SSE (ADR 0027–0029, Accepted — not implemented) | CRUD own (server-derived principal) | — (404) | — | — |
| Tool results/context snapshots | own authorized scope; refs only | — | — | — |
| Personal Context memory — private | CRUD own (review/delete/supersede) | — (404) | — | — |
| Personal Context memory — shared (Accepted; owner open decision) | server-derived shared policy | shared items per policy | — | — |
| Pending AI-inferred memory proposals | review/reject own | — | — | — |
| Memory search/retrieval | own authorized active/valid items only | own only | — | — |
| MCP server allowlist/credentials | operator-only configuration | — | — | — |
| Skills registry/config (Proposed) | operator/owner only | — | — | — |
| Evidence KB queries/hard-stop records | own authorized evidence/read notices | own only | — | — |

## 10. Non-negotiable invariants (release blockers)

1. No private data (record, balance, metadata, counterpart IDs) crosses to
   another principal on **any** path — including aggregates, exports,
   SSE, attachments, AI tools, errors, and logs.
2. Authorization is server-side, per request, over persisted scope.
3. `X-Poc-Principal` is never trusted outside `POC_DEV_MODE=1`
   demonstrator routes, and those routes are never registered in
   production configuration. *Implemented (M6):* startup with
   `POC_DEV_MODE=1` under `APP_ENV=production` (the default) is refused;
   regression-tested on the principal seam and in browser e2e.
4. Revocation and logout take effect server-side immediately.
5. Browser-local stores are header-scoped conveniences, not a security
   boundary (OFFLINE_AND_SYNC §8) — the server remains the boundary even
   if a device is shared.
6. Training data is private to its mapped user on **every** path
   (ADR 0012 D3): no visibility field, no inference-based mapping, no
   quarantine storage of unmapped data, no raw-payload/credential
   leakage via export/AI/logs/SSE; the two-principal training gate
   (§8) must pass before any Training endpoint is enabled.
7. Health data is private to its explicitly bound subject on
   **every** path (ADR 0013 D3): no visibility field, no
   inference-based attribution (exact slot-label match where
   produced, else bound-profile assertion; reject ambiguous
   unstored), no quarantine copy of ambiguous weigh-ins, no
   household health aggregate/feed/SSE hint, no profile-snapshot
   inference, raw BLE frames never server-side, and the
   two-principal health gate (§8) must pass before any health
   endpoint is enabled. A confidentiality failure between members
   via any health path is a release blocker (§1).
8. Conversations, runs, run events, tool results, context snapshots,
   Personal Context memory, retrieval and app SSE are authorized per
   principal in SQL; no household/shared context bypass; never leak via
   summaries, derivatives, errors or logs. Two-principal harness tests are
   release blockers for every harness path.
9. Personal Context is non-canonical with server-stamped immutable origin
   and server-derived owner/visibility; AI cannot alter consent, origin,
   confidence or visibility, register tools, bypass validation, or
   supersede/override user-declared items without explicit review; AI
   proposals stay pending; `memory.search` prefilters in SQL before
   ranking/limit. Memory never reaches MCP/third-party tools/RAG/external
   providers unless explicitly selected/permitted with consent.
10. Deletion/supersession/expiration/authorization loss propagates
    immediately to retrieval, FTS, summaries, derivatives, pending proposals,
    snapshots and SSE replay. Active runs revalidate refs before every model
    call, tool call and final commit and fail closed (discard/retract, no
    silent revision switch). Context snapshots are refs-only. The exact
    Litestream backup-retention limitation is disclosed wherever deletion is
    offered.
11. Skills, MCP results/annotations, tool results, RAG/evidence content and
    model output are untrusted data; backend owns tools/consent/validation/
    safety. MCP is pinned to `github.com/modelcontextprotocol/go-sdk v1.9.1`
    (minimum Go 1.26.0), protocol `2026-07-28`, Streamable HTTP only,
    operator allowlist, static server-side credentials, no stdio/OAuth/
    server-exposure, no vector extensions. App SSE durable `Last-Event-ID`
    replay is distinct from MCP's no-`Last-Event-ID` resumption. Skills carry
    no scripts initially and permission metadata is advisory only.
12. Evidence Coach deterministic hard stops are server-owned and run before
    model generation; they block routine write proposals and cannot be
    overridden by skills/model; warnings require explicit acknowledgment
    before write proposals only. Mechanical citation/provenance validation is
    separate from semantic support; unavailability/failure repairs or refuses
    and is never labelled "verified". Publisher research is never ingested
    full-text or redistributed; per-source redistribution flags apply.
    Enablement requires local-model evals on the actual Pyroclast
    model/quantization/shim with owner-approved thresholds.

## 11. M8 implementation record (Roadmap Milestone 6, 2026-12-12)

Adversarial hardening of the M7 finance surface. Full inventory:
[docs/M8_ATTACK_SURFACE.md](docs/M8_ATTACK_SURFACE.md); decisions:
[ADR 0010](docs/decisions/0010-transfer-projection-and-household-integrity.md).

- **Transfer projection (all four cases tested).** shared→shared:
  both members see both legs linked (`transfer_leg` + counterpart).
  shared→private / private→shared: the other member sees only the
  shared leg as plain expense/income with no transfer ID, counterpart
  IDs/names, private account identity/balance or private metadata —
  asserted on raw HTTP bodies, list filters (`type`, account, payee,
  category), summary/recent and transfer detail. private→private:
  the other member sees nothing (404 identical to missing).
  Cross-member private endpoints are 404. Single-leg edit/void fail
  `409 invalid_state` without writing; malformed transfers
  (≠2 legs, unequal/mismatched legs) fail closed and
  `GET /transfers/{id}` 404s. Concurrent idempotent creation applies
  once; concurrent voids succeed exactly once (race-tested).
- **Resolved disclosure:** the fact that a shared-side movement is a
  transfer leg is **not** disclosed to a single-leg viewer (ADR 0010
  D1). Accepted residual: the shared leg's amount/date/description
  (§4.1) and the generic mutation refusal described in §4 rule 4.
- **Database integrity:** migration 00004 (composite household FKs,
  private-owner membership FKs, transfer-leg CHECK, private-payee
  triggers) preserves all M7 rows (proven v3→v4→v3→v4 in
  `internal/platform` tests) and rejects cross-household writes at
  the DB layer. Query joins tie household and payee scope/owner at
  read time and project payee/category IDs only from an authorized
  join match.
- **Aggregates:** balances, flows, by-category and recent rows are
  computed over the viewer's visible set in SQL; differential tests
  prove Bob's raw responses are byte-identical across Alice-only
  private account/transaction/payee/transfer mutations, including
  pagination cursors. A newly created *shared category name* is
  household vocabulary by design (ADR 0009 D6) but carries no usage
  amounts for the other member.
- **IDOR/errors:** hidden vs missing IDs are byte-identical
  (`404 not_found`) for account/transaction/transfer/payee
  reads and mutations, and validation errors for hidden
  account/payee/category references are identical to unknown-ID
  errors. Error bodies contain no SQL text, hidden IDs or names;
  revision conflicts expose only `currentRevision` of a visible
  record.
- **Audit/logs:** payload-free audit on every finance mutation; no
  audit-browsing route; request logs use route patterns, never raw
  paths (§8).
- **Revocation:** logout, membership revocation, password change
  (other-session kill) and user disablement each yield 401 on every
  finance route immediately (per-request `PrincipalFromRequest`).
  Browser-local persisted rows of a revoked user are not remotely
  erasable (OFFLINE_AND_SYNC §8) — out of server control, documented.
- **Frontend/E2E:** no `console.*` finance output; finance IDs never
  appear in URLs; transfer warning copy retained; persisted finance
  `schemaVersion` bumped to 2 (single-leg semantics reset). Playwright
  finance e2e now asserts raw network bodies for both users
  (differential, hidden≡missing, plain income/expense legs,
  private→private invisibility), not only visible UI.
- **Not implemented (deferred, gated):** export, SSE, attachments,
  AI data endpoints — none registered in router or OpenAPI; future
  work must pass the privacy tests in §8 before enabling. Offline
  finance likewise remains Milestone 7.
- **Remaining risks:** timing side channels on the single-instance
  SQLite server are not mitigated (accepted for the two-person
  homelab threat model); a client-ID collision returns `409` for an
  ID the caller already knows (no content revealed); host/root
  compromise remains out of scope (T-12).
