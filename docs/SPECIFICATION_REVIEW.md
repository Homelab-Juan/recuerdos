# Specification review (M4)

- **Date:** 2026-12-12 · **Scope:** consistency/evidence review of the M4
  specification set against the verified implementation (slices 0–3).
- **Method:** inspected `git status`/history (branch `2.0`, clean, 5 ahead
  of `origin/2.0` at inspection; known slice commits `76aeedfd`,
  `a2de0b5b`, `da002594`, `3d213b1c` all present), all existing docs/ADRs/
  PoC reports, `server/` + `web/` code, lockfiles (`web/package-lock.json`,
  `server/go.mod`), OpenAPI, CI, Makefile, and migrations. Package names
  were checked against lockfiles, links with `scripts/check_docs.py`
  (`make docs-check`), and every behavioural claim was labelled
  *Implemented / PoC-tested / Proposed / Unresolved*.

## 1. Consistency findings

### Contradictions found and fixed in M4

1. **Stale "planned" documentation map.** `README.md` (pre-M4) listed all
   specification documents as *Planned — not yet authored* while
   `AGENTS.md` §1 already mandated reading them. Resolved by authoring the
   full set and updating the map/status (README rewrite in this milestone).
2. **Authentication wording.** `ARCHITECTURE.md` said authentication
   "should be selected after a small security review" without a mechanism;
   M4 records the reasoned recommendation (opaque SQLite sessions, ADR 0006)
   while keeping the status *Proposed* — no document now implies auth exists.
3. **SSE endpoint ambiguity.** `ARCHITECTURE.md` allowed
   "`/api/v1/events` or another documented endpoint"; API_CONTRACT now
   fixes `GET /api/v1/events` as the proposed endpoint (still unimplemented).
4. **CodeGraph ignore gap (hygiene, separate commit `4ca42a76`).** PID files
   were accidentally tracked in `14dec653` and untracked in slice 0
   (`76aeedfd`), but `.gitignore` covered only `.codegraph/*.pid`, leaving
   `daemon.sock` and future runtime files uncovered. `.gitignore` now
   ignores `/.codegraph/` entirely. No tracked CodeGraph files exist on
   HEAD; history was not rewritten.

### Checked, no contradiction found

- **Transfer privacy invariant** is stated identically in README
  constraints, SECURITY_AND_PRIVACY §4, DOMAIN_MODEL §4.4/I-7, API_CONTRACT
  §3.3, DESIGN §4, and ADR 0007 — including the "counterpart fields absent"
  rule and the agreed residual disclosure.
- **AI/export paths cannot widen visibility:** AI_ARCHITECTURE §8 and
  SECURITY §§7–8 apply the same projection; exports reuse API projections.
- **Offline account boundaries:** OFFLINE_AND_SYNC §7, SECURITY T-8/§10.4,
  and AGENTS.md §6–7 agree (principal-derived namespaces, no cross-user
  replay, no silent loss).
- **Dev header:** SECURITY §10.3, AUTHENTICATION §9, API_CONTRACT §1.2/§6,
  and ADR 0006 all forbid trusting `X-Poc-Principal` in production; the
  implemented code already confines it to `POC_DEV_MODE=1` PoC routes.
- **Money/dates/IDs:** DOMAIN_MODEL §§1.1–1.3 is the single definition;
  API_CONTRACT, TESTING_STRATEGY, and DATA_GOVERNANCE reference it without
  divergent semantics.
- **Status honesty:** no document claims finance endpoints, auth, SSE,
  iOS validation, arm64 runtime, or Kubernetes deployment exist — each is
  labelled Proposed/Unresolved with its gate (ROADMAP).

### Residual risks (accepted, documented — not contradictions)

- Browser-local stores are not encrypted (OFFLINE §8); host compromise
  defeats the single-instance design (SECURITY T-12). Both are stated
  limitations for the owner to accept knowingly.

## 2. Unresolved decisions requiring owner input

| ID | Decision | Proposal in specs | Blocks |
|---|---|---|---|
| U-1 | Can any member edit/delete *shared* records created by the other, or only the creator? | Any member RWD shared (SECURITY matrix) | Milestone 5 API semantics |
| U-2 | Signed-amount convention (positive = in) | Adopt as proposed | Milestone 5 schema |
| U-3 | Are budgets in finance-core or a later milestone? | Model defined; defer unless confirmed | Milestone 5 scope |
| U-4 | End-state for revoked/deleted users' private data | Inaccessible retain → export/purge governance TBD | Revocation milestone 4/5 |
| U-5 | Account `type` enum values | bank/cash/savings/card/wallet/other candidate | Milestone 5 |
| U-6 | Multi-currency accounts & FX transfers | v1 single-currency, same-currency transfers only | Future; confirm v1 cut |
| U-7 | Currency exponent table source/pin | Pin a library/table at implementation | Milestone 5 money handling |
| U-8 | Per-user timezone override vs household-only | Household IANA zone in v1 | Milestone 5 reporting |
| U-9 | Attachment binary storage | Filesystem volume beside DB (recommended) | Milestone 5 attachments |
| U-10 | Canonical health representations/units (UCUM?) | UCUM pin resolved M10.1.2: canonical unit strings are UCUM 2.3 codes `kg/Ohm/%/kcal`/NULL (ADR 0014 D1.2); integer scales/rounding Conditional-Proposed under U-39 (§3i) | Milestone 10 (promotion gates in §3i) |
| U-11 | Litestream backup backend (S3/object/off-host file) + encryption | Separate storage, encrypted where possible | Milestone 11 |
| U-12 | Session absolute/idle/rotation values | 30 d / 7 d idle / rotate >24 h activity | Milestone 4 |
| U-13 | Does the homelab mandate an external IdP? | No (Option A); if yes, re-argue ADR 0006 | Milestone 4 kickoff |
| U-14 | Min password length (≥12?) and acceptability of owner-assisted recovery (no email reset v1) | ≥12; owner-assisted + CLI | Milestone 4 |
| U-15 | Login throttling thresholds, invite expiry (72 h?), token lifetimes | Configurable constants + audit | Milestone 4 |
| U-16 | Pagination defaults (limit 50/max 200, cursors) | As proposed in API_CONTRACT | Milestone 5 |
| U-17 | Tombstone/idempotency retention horizon | ≥ offline retry horizon; exact period TBD | Milestone 5/7 |
| U-18 | Offline bounded working-set sizes | Recent-N + all taxonomy (sizes TBD) | Milestone 7 |
| U-19 | Logout-with-pending: offer "leave queued on this device" (option c)? | Offer with warning, or drop on shared device | Milestone 7 |
| U-20 | AI provider(s) — **narrowed to external-provider selection** by the accepted ADR 0019 split: identity, costs/latency budgets, failover order, train-on-your-data terms | **Split Accepted (2026-12-28):** local foundation (`DeterministicPlanner` + LAN homelab LLM — validated instance: the owner's `pyroclast` server) unblocks AI tools/citations/plans with no external egress; external provider selection remains Open, fail-closed on operator config + consent default-off. The closure programme is [ADR 0023](decisions/0023-external-ai-provider-egress-programme.md) (Proposed, Slice 5) | External egress only (foundation unblocked) |
| U-21 | GMVoice user-mapping mechanism + credentials model | Owner-confirmed link, TBD after API inspection | Milestone 8 |
| U-22 | Local delete of integration-owned records: reject vs override | TBD at GMVoice inspection | Milestone 8 |
| U-23 | File-import formats (statements/CSV) | None in v1 scope | Future milestone |
| U-24 | Audit/security log retention period | ≥1 year proposed | Milestone 4/11 ops |
| U-25 | Backup rotation + restore-drill cadence | Daily×14 + weekly×8, monthly drill (starting points) | Milestone 11 |
| U-26 | Export formats | CSV/JSON proposed | Milestone 5/6 |
| U-27 | Default colour scheme | Follow system | Finance-core UX |
| U-28 | Accessibility target | WCAG 2.2 AA proposed | Finance-core UX |

None of U-1…U-28 blocks *authoring* this set; each blocks the milestone
named. U-13/U-14 should be answered before Milestone 4 kickoff; U-1/U-3
before Milestone 5 scope freeze.

## 3. Validation results (this milestone)

- **Internal links:** `make docs-check` (`scripts/check_docs.py`, stdlib
  only, also run in CI) — all internal links and anchors resolve; required
  document set present. (Exact counts are printed by the script.)
- **Package names:** verified against `web/package-lock.json` /
  `server/go.mod` (REFERENCES §1 table); `@tanstack/query-db-collection`
  1.5.4, wa-sqlite 1.4.1 peer pin, RC set 1.0.0-rc.1.8, `@tanstack/offline-transactions`
  1.2.1, Mantine 9.9.1; Go: sqlite v1.64.0, libc v1.80.2, goose v3.30.2.
- **Implemented-vs-proposed audit:** §2 table in API_CONTRACT lists the
  entire implemented surface; proposed endpoints are marked as such.
- **Code/tests:** M4 changes documentation, `.gitignore`, the link checker,
  Makefile/CI wiring only — no application code or dependencies changed
  (`make check` re-run reported in the milestone report).

## 3a. M6 addendum (2026-12-12) — decisions resolved by implementation

M6 (roadmap Milestone 4) implemented ADR 0006. Resolved by the task's
v1 defaults as built (normative record: AUTHENTICATION_AND_SESSIONS §12):

| ID | Resolution |
|---|---|
| U-12 | **Closed.** Idle 14 d / absolute 30 d, periodic rotation 24 h; all configurable via env without rebuild. |
| U-13 | **Closed.** Native accounts are primary for v1; no external IdP required or deployed. The `PrincipalFromRequest` seam keeps later OIDC possible. (Owner may still impose an IdP later — that would be a new decision superseding ADR 0006.) |
| U-14 | **Closed as implemented defaults.** Password ≥12 chars (Argon2id m=19456 KiB, t=2, p=1); owner-assisted single-use recovery + host-local CLI reset; no email reset in v1. |
| U-15 | **Closed.** Invite expiry 72 h; login throttling 10 failures/account and 30/IP per 15 min (in-process, documented); recovery token 24 h. |
| U-24 | **Partially advanced, still open.** Audit events are recorded from M6 (event taxonomy in AUTH §12.8); the retention *period* remains undecided for Milestone 11 operations. |

All other U-items are unchanged. Next: finance-core (roadmap
Milestone 5), whose domain authorization must build on — not merge
into — the household roles implemented in M6.

## 3b. M7 addendum (2026-12-12) — finance-core decisions (ADR 0009)

M7 (roadmap Milestone 5) implements the finance core on the M6 principal
seam. Resolved by ADR 0009 (normative record alongside OpenAPI):

| ID | Resolution |
|---|---|
| U-1 | **Closed.** Equal shared access: any active member RWD shared records; owner/member role grants no extra finance rights. Void/archive only — no hard delete of financial history. |
| U-2 | **Closed.** Signed `amountMinor` relative to the account: positive = in, negative = out; zero invalid; per-type sign rules in ADR 0009 D2. |
| U-3 | **Deferred.** Budgets are out of M7 scope (model in DOMAIN_MODEL §4.6 stands); no budget tables/endpoints ship. Revisit after M7/M8. |
| U-5 | **Closed.** Account types v1: `checking \| savings \| cash` (asset accounts only; liability/valuation types excluded until their balance semantics are designed). |
| U-6 | **Closed for v1.** Single household currency EUR; cross-currency/FX deferred. Amounts still carry explicit currency codes. |
| U-7 | **Closed.** Currency exponent is a pinned in-code table property (EUR = 2); no new dependency. |
| U-8 | **Narrowed.** Households gain a `timezone` column (default `UTC`); `transaction_date` stays date-only. Per-user override remains open. |
| U-16 | **Adopted for finance lists.** Cursor pagination (default limit 50, max 200) on transactions. |
| U-9/U-17/U-18/U-19/U-26 | **Unchanged.** Attachments, retention horizons, offline working-set sizes, logout-with-pending and export formats remain with their milestones (6/7/11). |

All other U-items are unchanged.

## 3c. M8 addendum (2026-12-12) — adversarial privacy hardening (ADR 0010)

M8 (roadmap Milestone 6) reviewed the M7 finance surface adversarially
(full inventory: [M8_ATTACK_SURFACE.md](M8_ATTACK_SURFACE.md)). No new
U-item is opened or closed; two spec inconsistencies are resolved and
one gate is made explicit:

| Item | Resolution |
|---|---|
| Single-leg transfer wire type (SECURITY §4.2 vs DESIGN §4 vs M7 code) | **Resolved (ADR 0010 D1).** Single-leg viewers receive plain `income`/`expense` with no association fields; `transfer_leg` is both-legs-only; UI "Transfer" badge likewise both-legs-only. The generic transfer fact is not disclosed to single-leg viewers; agreed residual is the shared leg's amount/date/description plus the generic `invalid_state` mutation refusal. |
| Household referential integrity (migration 00003 single-column FKs) | **Resolved (ADR 0010 D3, migration 00004).** Composite household FKs, private-owner membership FKs, transfer-leg CHECK, private-payee triggers; M7 rows preserved under v3→v4→v3→v4 migration tests. |
| U-26 (export formats) and future SSE/attachment/AI surfaces | **Unchanged, gate made explicit.** No such endpoint is implemented (verified in router + OpenAPI). Each must reuse ADR 0010 projections and pass dedicated two-principal privacy tests before enabling; "unimplemented" must never be reported as "proven secure" (SECURITY §8/§11). |

All other U-items are unchanged. Next: offline finance (roadmap
Milestone 7), now unblocked on privacy by M8 — its outbox work must
keep the ADR 0010 projections at the server boundary.

## 3d. M9 addendum (2026-12-12) — offline finance decisions (ADR 0011)

M9 (roadmap Milestone 7) implements durable offline financial
workflows on the M8 projections. Resolved by ADR 0011 (normative
record alongside OFFLINE_AND_SYNC):

| ID | Resolution |
|---|---|
| U-17 | **Closed.** Finance idempotency records retained indefinitely in v1; no pruning. Any future horizon must exceed every supported retry period and ship via its own ADR/migration. |
| U-18 | **Closed.** Bounded working set: all visible accounts (incl. archived via existing flag), all shared categories/groups, shared + caller-owned private payees, 200 most recent transactions; `nextCursor` ⇒ UI states older history needs connectivity; summaries are last-successful server values with period + sync timestamp, labelled stale — never subset aggregates. |
| U-19 | **Closed.** No "leave queued on this device" logout option. Pending + online ⇒ sync-now/stay (logout blocked); pending + offline ⇒ explicit discard with count/types and deliberate confirmation; no silent loss, no cross-principal replay. |

All other U-items are unchanged (U-3 budgets deferred; U-20/U-21 gate
their milestones). The finance-specific real-iPhone runbook remains
**NOT RUN — owner verification required** (ADR 0011 D10).

## 3e. M10.0 addendum (2026-12-12) — training domain discovery (no implementation)

M10.0 renames Roadmap Milestone 8 from "GMVoice integration" to
**Training domain & Speediance data acquisition** and audits GMVoice
`main` @ `0f23661` plus the `labatt/speediance-smartgym-workout-manager`
reference project. Full record:
[training-domain-discovery.md](training-domain-discovery.md); contract
outcome: INTEGRATIONS §7. No ADR is opened — the architecture is
*Proposed* pending U-29 and live-account verification V1/V2. No U-item
is closed; U-21 is refined (mapping stays owner-confirmed-explicit;
GMVoice has no service credential today) and U-22 gains a proposed
default (local tombstone override, never silent resync) awaiting owner
confirmation. New items:

| ID | Decision | Proposal in discovery | Blocks |
|---|---|---|---|
| U-29 | Acquisition path: (A) narrow GMVoice read-only history API vs (B/B′) independent Recuerdos Speediance connector | A remains the existing conditional candidate (D5); **Proposed D5′ in ADR 0012 recommends B′ `SpeedianceCLIAdapter` for MVP**, conditional on owner decision + GM2 V1/V3–V10/V12 + CLI dry run + V2′ software-slot/no-reauth gate + reliable CLI soft-fail signal; current CLI v2.2.0 does not meet the no-auto-reauth gate (ADR 0012 D5″, Proposed, specifies that mode as a minimal maintained fork — read-only/no-login — not implemented); failed checks block acquisition, no automatic A fallback; publishing excluded; C rejected, D manual-only | Milestone 8 implementation + ADR (U-29 Open) |
| U-30 | GMVoice→Recuerdos service credential + contract versioning shape | Dedicated revocable hash-stored token bound to mapped user; pinned `v1`; fail closed on unknown major | Option A |
| U-31 | Canonical load representation (milli-units vs decimal string) + account-unit confirmation (V1) | Integer milli-units of canonical unit, original account-unit value retained as provenance | Training schema (Milestone 8) |
| U-32 | Per-rep telemetry persistence timing | v1 on-demand/fetch-by-detail; stored series in v1.1 | Telemetry charts |
| U-33 | Phone-health imports & manual type-10 inclusion | Exclude health imports from Training v1; ingest type-10 as exercise-less sessions | Ingestion rules (Milestone 8) |

All other U-items are unchanged (U-20 gates the AI milestone, which
remains dependent on training-domain readiness per ROADMAP).

## 3f. M10.0.2 addendum (2026-12-12) — canonical training architecture (ADR 0012)

M10.0.2 established the transport-independent training architecture
formally ([ADR 0012](decisions/0012-canonical-training-domain-and-provider-neutral-architecture.md);
four-reviewer reconciliation recorded in
[training-domain-discovery.md](training-domain-discovery.md) §14). It
narrows INTEGRATIONS §1.3/§3 and DOMAIN_MODEL §5.1/I-10 for training
(field-level authority; origin≠`via` identity; hash/window sync) and
splits the §3e ADR gate: principles Accepted, GMVoice transport
conditional-Proposed. **No U-item is closed outright**; U-21/U-22/U-33
are narrowed and four items are added:

| ID | Decision | Proposal in ADR 0012 | Blocks |
|---|---|---|---|
| U-29 | Acquisition: (A) GMVoice history API vs (B/B′) Recuerdos connector | A remains the existing conditional candidate (D5); **Proposed D5′ recommends conditional B′** `SpeedianceCLIAdapter` (`speediance_cli`) for MVP, pending GM2 checks + V2′ login-slot/no-reauth gate + reliable soft-fail signal; D5″ (Proposed) specifies the no-reauth mode as a minimal maintained fork; publishing excluded | Training implementation (U-29 Open) |
| U-30 | Per-mapping credential + contract versioning (requirement Accepted) | Mechanism/transport security open; V11-gated | Option A |
| U-21 | Mapping mechanism (subject-confirmation principle Accepted) | Pairing/token-issuance shape open | Option A acceptance |
| U-22 | Local tombstone-override semantics Accepted (D4) | Confirmation/restore UX open | Training v1 UX |
| U-31 | Canonical load representation (requirement Accepted) | Milli vs decimal open; V1/V5/V6-gated | Training schema |
| U-32 | Telemetry persistence (v1 deferral Accepted) | Stored-series timing + raw-series retention open | Telemetry charts |
| U-33 | Health imports excluded / type-10 included (v1 Accepted) | Future activity/manual-entry design open | Ingestion rules |
| U-34 | Payload-archive scope, size cap, retention detail | Purpose/exclusion rules Accepted (D7); numbers open | Training schema freeze |
| U-35 | Correction overlay for imported fields | Feature deferred; never-mutate-reported rule Accepted | Future correction UX |
| U-36 | Training offline working-set sizing / detail-on-demand vs nested | Feedback online-only v1 Accepted (D6). **Measured (2026-12-29):** 7 session details ≈ 430 KB + library dumps ≈ 268 KB → working set ≪ 1 MB; detail-on-demand vs nested is a non-issue at this scale. The programme is [ADR 0024](decisions/0024-offline-training-working-set.md) (Proposed: measure against the live store + owner scope choice before building) | Training v1 UI milestone; ADR 0024 owner decisions Open |
| U-37 | Catalogue sync ownership + snapshot supersession | Concept + owner-scoping Accepted (D7); entity deferred | Muscle distribution |

All other U-items are unchanged (U-4/U-8/U-10/U-20 still open; V1–V12
in the discovery remain unverified — **Speediance authentication is not
validated**). DECISIONS.md also gained its missing ADR 0011 row.

## 3g. M10.1 addendum (2026-12-12) — canonical health architecture (ADR 0013)

M10.1 established the Health domain architecture formally
([ADR 0013](decisions/0013-canonical-health-domain-and-body-composition-architecture.md);
synthesis: [health-domain-discovery.md](health-domain-discovery.md)):
Recuerdos is the system of record for permanent body-composition
history (field-level authority, D1); provider-neutral weigh-in-event
model with estimate/observation separation and comparability buckets
(D2); subject-confirmed scale binding + per-device ingestion
credential, no inference, reject-ambiguous (D3); client-UUID
idempotent atomic ingest with **no covered-window tombstones** (D4 —
deliberate departure from Training T-10); native iOS app
acquisition-only with direct monolith ingestion, no gateway (D5,
OKOK specifics conditional); native outbox + staged PWA reads (D6);
reported/snapshot immutability, default-deny raw payloads (D7);
future principal-derived AI tools, Proposed/gated (D8). **No U-item
is closed outright**; U-10 is narrowed by U-39 and Milestone 10's
"manual entry first" is amended to device-first (ADR 0013 D5).
New items (single register; the four reviewer proposals were
renumbered once here):

| ID | Decision | Proposal in ADR 0013 | Blocks |
|---|---|---|---|
| U-38 | Native-app/OKOK evidence audit: stable-reading rule, computation location, metric inventory/units/resolutions/sentinels, profile fields, timestamps, local-store durability, existing history, device identity/retraction (V13–V20) | No schema field frozen on assumed facts (discovery §9) | Health schema freeze + implementation |
| U-39 | Canonical health representation (refines **U-10**): integer scales per metric, rounding, UCUM pin | Integer-scaled requirement Accepted (D2); exact scales open, audit-gated; originals retained | Health schema freeze |
| U-40 | `origin_system` naming + version ownership (computation location) | Four version axes separated (D2); values open | Provenance fields |
| U-41 | Binding pairing proof + credential lifecycle mechanics (requirement Accepted D3) | Subject-confirmation + digest credential principles settled; UX/transport/throttle open | Ingest implementation |
| U-42 | Contract-version minor/additive + `extensions` disposition | Unknown major fails closed (D4); minor policy open | Contract freeze |
| U-43 | Timestamp tolerance, DST gap/ambiguity rule, NULL-UTC ordering/trends | Verbatim-local + recorded-tz Accepted (D4); thresholds open | Schema + reads |
| U-44 | Kind/unit allowlists, sentinel table, hard-vs-soft plausibility bounds | Tiered validation Accepted (D4); tables audit-gated | Validation freeze |
| U-45 | Existing local-history migration: volume/fields/stable IDs, per-event replay, migration-minted UUID provenance, timeless-event disposition | Per-event replay Accepted (D5); facts open | Import design |
| U-46 | Impedance granularity (single vs frequency/segment rows) + registry governance/supersession | Discriminator-in-uniqueness proposed (DOMAIN_MODEL §5.2.2); granularity audit-gated | Metric schema |
| U-47 | Profile-snapshot content: fields actually supplied, DOB handling (derive-age-and-discard proposed), verbatim-sex policy, mode fields | Minimum-necessary snapshot Accepted (D7); content open | Snapshot schema |
| U-48 | Binding physical form: shared vs health-specific `IntegrationMapping` table; ref digest/HMAC vs opaque | Semantics Accepted (D3); form open | Schema freeze |
| U-49 | Manual-entry scope/timing: deferral past v1 Accepted for v1 (D5); owner confirmation + weight-only vs transcription | Device-first; model supports manual events | Health v1 scope freeze |
| U-50 | Correction-overlay feature (wrong-person/profile/typo beyond tombstone) | Storage rule Accepted (overlay only, D7); feature deferred | Future correction UX |
| U-51 | Payload-archive scope/cap/retention (health analogue of U-34) | Default **none** in v1 Accepted (D7); numbers + purpose proof open | Health schema freeze |
| U-52 | PWA working-set sizing, trend definitions sign-off (windows/thresholds/gap breaks), chart-eligible metric set, event-note UX timing | D6 posture + detail-only scores Accepted; numbers open | Health UI milestone |
| U-53 | AI health consent granularity (H1/H2/H3; profile/raw never-egress default) | Defaults proposed (D8); **ADR 0019 clarification (Accepted 2026-12-28):** U-53 applies to external egress and does not block local health tools; granular defaults remain open | Roadmap 9 external health egress |
| U-54 | Cross-domain Health×Training displays | Separate-panels-only, both-domains-exist gate Accepted in principle; **amendment ([ADR 0020](decisions/0020-cross-domain-training-health-side-by-side-analysis.md), Accepted 2026-12-29)** adds independent Training + Health side-by-side bundles (own metrics/provenance/completeness + date alignment only), retaining all metric-mixing and causality prohibitions | Resolved by ADR 0020 acceptance (Slice 3 implemented) |
| U-55 | Health export scope/format (owner-only canonical+provenance; never raw/refs/secrets) | Principle Accepted; rides U-26 | Export endpoint |
| U-56 | Display-unit preference (kg/lb over canonical) + per-user vs household setting | Open (interacts U-8) | UI milestone |
| U-57 | Health idempotency-retention confirmation (adopt ADR 0011 D4 indefinite?) + native-queue background-delivery verification detail | Indefinite proposed (D4); device verification open | Governance + offline claims |
| U-58 | Deferred-kind admission (BP/HR/sleep/…) + `source_retracted` existence | Exclude-before-storage Accepted (H-14/D4); admission via registry+ADR | Ingestion rules |

All other U-items are unchanged (U-4/U-8/U-20 still open; Training
V1–V12 remain unverified). Health items V13–V20 (discovery §9) are
**not verified** — no live OKOK/app/device call was made in M10.1,
and no OKOK protocol fact is asserted anywhere in the new docs.

## 3h. M10.1.1 addendum (2026-12-12) — Health architecture reconciliation (ADR 0013 amended)

M10.1.1 reconciled ADR 0013 with the completed native iOS audit
(openScale `master @ d20dffa`, read-only source audit; four bounded
reviews + lead reconciliation, evidence in
[health-domain-discovery.md](health-domain-discovery.md) §12). Headline
correction: composition values are **calculated locally by the phone
app** (`OkOkV2Lib` from normalized weight + impedance + profile),
not provider-reported; weight arrives client-normalized (raw frame
unit/divider discarded); there are no slots, per-measurement
snapshots, timezones, version stamps, networking, or retraction in
the current app; and its JSON persistence can silently destroy
history (release blocker). **U-38 is narrowed, not closed** (V13/V15/
V17/V18/V19/V20 partially verified — see discovery §12 table;
V14 location verified, V16 verified-for-this-app with the slot
assumption contradicted). **The Health schema/API contract is NOT
ready to freeze** (event-envelope principles are). **U-51 is closed**
(no server raw/payload archive in v1). Disposition of U-39…U-58
(S = blocks schema freeze, A = API freeze, I = implementation only):

| ID | Disposition after M10.1.1 | Blocks |
|---|---|---|
| U-38 | Narrowed; owner checks remain (real `measurements.json`, deployed-build identity, hardware variants) | S+A |
| U-39 | Open — units/resolutions evidenced, integer scales/`Float` formatting/rounding unfrozen | S |
| U-40 | Semantics settled (per-value location/calculator/decoder); exact strings Conditional-Proposed | S+A |
| U-41 | Requirement Accepted; pairing/credential mechanics Open | A+I |
| U-42 | Open (extensions/minor policy) | A |
| U-43 | Representation redesigned (instant-known vs local-known); tolerance/ordering Open | S+A |
| U-44 | Sentinel/presence table evidenced Accepted-proposed; hard bounds Open | S+A |
| U-45 | Fields/UUIDs/provenance settled; owner volume+confirmation check Open | I (migration) |
| U-46 | Granularity Resolved (single impedance, no freq/segment); governance Open | I |
| U-47 | Content settled (age/sex/height-cm; legacy `missing`; default-flag); encodings Conditional-Proposed | S |
| U-48 | Redesign required (credential↔user + opaque slot label); physical form Open | S |
| U-49 | Deferral Accepted; owner confirmation Open | I |
| U-50 | Storage rule Accepted; feature Open | I |
| U-51 | **Closed — no archive in v1 (decision Accepted)** | — |
| U-52 | Open (sizing/trends/notes) | I (trend endpoints A) |
| U-53 | Open, **external-egress only** (narrowed U-20 / Accepted ADR 0019); does not block local health AI tools | I (external egress) |
| U-54 | Resolved by [ADR 0020](decisions/0020-cross-domain-training-health-side-by-side-analysis.md) (**Accepted 2026-12-29**): deterministic independent Training + Health side-by-side bundle with date alignment only; merged metrics/context and causality still banned | Slice 3 implemented (owner-directed) |
| U-55 | Open, rides U-26 | export API only |
| U-56 | Open (display unit is display-only in audited app) | I |
| U-57 | Open (indefinite proposed; + fingerprint canonicalization) | I |
| U-58 | No retraction/deferred kinds evidenced; exclusion Accepted | I |

Native prerequisites (latch, snapshot, `deviceSlot`, corruption-safe
versioned persistence before outbox, durable outbox, UUID reuse,
ack/retry, sync-aware deletion, implementation stamps, tz capture,
raw-weight retention, pairing/Keychain) and backend prerequisites
(final schema, credential/binding, atomic idempotent ingest,
owner reads, two-principal suites, legacy importer) are listed in
ADR 0013 D5 and discovery §12, with parallelization boundaries
(backend ∥ iOS persistence→outbox; migration last). No code changed.

## 3i. M10.1.2 addendum (2026-12-13) — Health schema freeze resolution (ADR 0014)

M10.1.2 resolved the remaining technical decisions blocking Health
event-schema/ingestion-contract freeze ([ADR 0014](decisions/0014-health-schema-freeze-resolution.md);
four bounded read-only reviews + lead reconciliation + UCUM 2.3
lookup; synthesis in [health-domain-discovery.md](health-domain-discovery.md)
§13). **Partial freeze:** canonical event schema **FROZEN**; API
contract (ingest) **FROZEN**; metric registry **CONDITIONAL**
(tables pinned Conditional-Proposed, promotion gated); database
representation **NOT FROZEN**; native iOS payload **NOT FROZEN**
(wire spec frozen as target — the audited app produces none of it
yet). **U-38 is not closed** (owner checks unchanged, below); U-51
remains closed; ADR 0012 untouched. Dispositions (S = schema, A = API,
I = implementation):

| ID | Disposition after M10.1.2 | Blocks |
|---|---|---|
| U-38 | Narrowed, **not closed** — owner checks: real `measurements.json`, deployed build = `d20dffa`, household variant/unit (V20 assumed-kg), hardware V20/V11/VF0, sideload/backup survival | Accepted promotion of registry (layer 2) + real-device ingestion (layer 5) |
| U-39 | **Conditional-Proposed-frozen** — scales ×1000 masses/%/BMR/visceral, ×10 impedance, ×1 metabolic-age; half-up decimal rounding at normalized layer only; formatter + golden vectors still to pin | Promotion (not design) |
| U-10 | UCUM pin **resolved** (UCUM 2.3 codes verified); remainder via U-39 | — |
| U-40 | **Conditional-Proposed-frozen** strings: `okok`, `none/native_client/recuerdos_server/unknown_legacy`, `okok_v2lib_ios_port`, `okok_parser_ios` | Promotion (deployed-build check) |
| U-41 | Wire contract **Conditional-Proposed-frozen** (Bearer, generic `401`, seam both ways, no-grace rotation); pairing/issuance/UX + throttle/cap numbers Open → implementation | I |
| U-42 | **Conditional-Proposed-frozen** policy: unknown major `422` fail-closed; higher minor only via `extensions` (`reported_only`, reserved keys reject); cap numbers → implementation | I |
| U-43 | **Conditional-Proposed-frozen**: Z-form instant, verbatim local, IANA/offset rules, DST gap/ambiguity (no shifting), offset-wins, minimal impossible-set, NULL-UTC tail ordering + trend exclusion; `measuredLocal` grammar Open | I (grammar) |
| U-44 | Sentinel/presence table **Accepted (evidenced)**; hard-bound table **Conditional-Proposed-frozen** (negatives, % >100, fractional metabolic-age, weight-required; clamps = censoring labels only) | Promotion |
| U-45 | Legacy importer zero-mapping rule frozen (mechanism-evidenced only); owner volume/confirmation check Open | I (migration) |
| U-46 | Granularity Resolved (unchanged); governance **Conditional-Proposed** (immutable entries, versioned change, ADR admission) | I |
| U-47 | Encodings **Conditional-Proposed-frozen** (sex verbatim pair, server-assigned disposition, fabricated stored-flagged); exact sex-encoding tokens pin with registry | I |
| U-48 | Semantics Accepted; slot collapse + UUIDv4 label + SHA-256 digest **Conditional-Proposed**; physical table/digest DDL **Open** (owner picks) | Layer-4 (DB) freeze |
| U-55 | Principle Accepted; contract Open, rides U-26 — does not block ingest/read freeze | Export API only |
| U-57 | Fingerprint algorithm **Conditional-Proposed-frozen** (server-defined canonical JSON + domain separator; string identity); indefinite retention Conditional-Proposed; background-delivery verification Open | I/governance |

U-49/U-50/U-52/U-53/U-54/U-56/U-58 and U-4/U-8/U-20 unchanged.
**Remaining owner-operated gates (minimum evidence):** (1) U-38 checks
above; (2) owner picks on U-48 physical form (shared-core+extension vs
health-specific; digest byte form at DDL) and remap segment default
(no default invented — chosen at remap time); (3) native design note
for ADR 0013 D5 prerequisites 2/3/9/10 incl. pinned decimal formatter
+ golden vectors. Freeze-ready layers (1)+(3) above may be implemented
against a mock client in parallel; layers 2/4/5 gates stand. No code
changed.

## 3j. M10.2 addendum (2026-12-13) — personal-life workspace discovery (no implementation)

Synthesis: [personal-life-workspace-discovery.md](personal-life-workspace-discovery.md)
(five-agent research reconciled by the lead + lead-verified Grocy/
Mealie/Cookidoo primaries). **No ADR is opened or amended; no U-item
pre-M10.2 is closed.** ADR 0012 D5 conditions, ADR 0014 freeze
verdicts, and SECURITY §10 invariants are unchanged. Proposed
defaults below are recommendations awaiting the owner decisions named.

| Item | State after M10.2 | Blocks |
|---|---|---|
| U-59 Kitchen adoption + instances + visibility | **New.** Proposed: adopt; household-shared K1/K2, private-to-author K3; Grocy stock / Mealie recipes / Cookidoo reference-only (discovery §6.3). Owner must confirm which systems run and the visibility model | Kitchen ADR (proposed 0015) |
| U-60 Meal-plan authority | **New.** Proposed: Recuerdos unified week plan of references + explicit push; alternative Mealie-native (then Recuerdos week view is read-only composite) | Kitchen ADR/v1 |
| U-61 Shopping-list authority | **New.** Proposed: Recuerdos unified list + explicit push; alternative Grocy-native. Exactly one writer either way | Kitchen ADR/v1 |
| U-62 Cookidoo pilot + ES terms | **New.** Proposed: defer adapter (no public API; 2026 auth breakage; TOS §1.3.6 bulk-download bar). Owner ES-TOS/price verification open; pilot = read-only/on-demand, no mirror/circumvention | Cookidoo step |
| U-63 Training planner priority | **New.** Proposed: routines/scheduling/manual/planned-vs-actual as post-Training-v1 ADR 0012 amendment (discovery §7.5); D5 transport unchanged | Planner milestone |
| U-64 Exercise knowledge model | **New.** Proposed hybrid snapshot+curated (§7.3); instructions/media source + licensing unevidenced today (Speediance supplies none) | U-37 disposition |
| U-65 Machine publishing of routines | **New.** Proposed: out (GMVoice write/WS path) unless owner explicitly requests a separate ADR programme | §7.4 write scope |
| U-66 Router/shell generalisation | **New.** Proposed dedicated slice (TanStack Router adoption, static nav registry, generalised logout-pending) before first new-domain UI; Go SPA fallback already serves deep links (lead-verified) | New-domain UI |
| U-67 Home entry-point role | **New.** Proposed: Home = today strip + fixed domain cards; domains peer destinations (discovery §3.3) | Shell slice |
| U-68 AI sequencing for kitchen | **New.** U-20 unchanged (no provider selected); kitchen tools (K1/K2/K3, discovery §8.2) only after Kitchen v1; composites side-by-side only (U-54) | AI milestone |

All other U-items unchanged, including U-29…U-37/V1–V12 (training),
U-38…U-58 promotion gates (health layers 2/4/5), U-20 (AI provider),
U-54 (separate-panels), U-58 (nutrition-as-health-kind — kitchen
nutrition does not inherit ADR 0013's registry). Deferred explicitly
(discovery §12): plugin framework, universal sync/search/calendar/
profile, event bus, bidirectional kitchen sync, bulk Cookidoo
mirroring, embeddings/RAG. No code changed.

## 3k. M10.2.1 addendum (2026-12-13) — near-term scope alignment (documentation only)

Owner clarification: the near-term product direction prioritizes
**Finance**, **Health** (initially weight tracking/body
composition) and **Training** (workouts, exercise knowledge and
planning), as distinct domains; **Kitchen, Grocy, Mealie and
Cookidoo are deferred future exploration** — a possible future
expansion, not a permanent exclusion. This addendum supersedes the
§3j Kitchen rows above for near-term scope; the §3j text and the
M10.2 discovery research are retained as history. No ADR 0012,
0013 or 0014 text or verdict is changed; no code, schema, migration
or API contract changed.

| Item | State after M10.2.1 | Blocks |
|---|---|---|
| U-59 Kitchen adoption + instances + visibility | **Deferred future exploration** (supersedes §3j "Proposed: adopt"): no adoption, visibility model or instance decision is sought or active; M10.2 §6.3 ownership/visibility research retained as historical reference only. Reopening needs a fresh owner decision + instance inspection + Kitchen ADR | Nothing active (future Kitchen ADR only, if reopened) |
| U-60 meal-plan authority / U-61 shopping-list authority | **Deferred with Kitchen**: single-writer proposals inactive, no longer sequenced | Nothing active |
| U-62 Cookidoo pilot + ES terms | **Deferred with Kitchen** (pilot already deferred in §3j): no pilot sequenced; ES-TOS/price verification remains open only if reopened | Nothing active |
| U-68 AI sequencing for kitchen | **Deferred with Kitchen**: kitchen tools and K1/K2/K3 scopes withdrawn from active AI scope (AI_ARCHITECTURE §5); U-20 and U-54 unchanged | Nothing active |
| U-63 training planner / U-64 exercise knowledge | **Unchanged, near-term Training focus**: still a Proposed post-Training-v1 ADR 0012 amendment path (discovery §7.5), gated as before; not promoted into Training v1 | Planner milestone (as §3j) |
| U-66 router/shell, U-67 Home role | **Unchanged except navigation count**: near-term destinations are six — Home · Finance · Training · Health · Assistant · Settings; Kitchen is not a near-term destination (DESIGN §2) | As §3j |

All other U-items unchanged. Deferred explicitly in addition:
Kitchen scope of every kind in near-term planning —
navigation, milestones, adapters, AI tools and permission scopes —
until a fresh owner reopening decision. No code changed.

## 3l. M10.4 addendum (2026-12-13) — Health ingestion readiness & contract closure (documentation only)

Synthesis: [health-ingestion-readiness.md](health-ingestion-readiness.md)
(U-38…U-58 reconciliation, `OkOkMeasurement`→frozen-event payload
mapping, synthetic golden vectors GV-1…GV-6, physical-schema
assessment, eight-step implementation sequence, privacy-preserving
owner-validation procedure). Evidence base re-verified at Recuerdos
`421be30e` and openScale `43ffc999` (read-only): parser/calculator/
composition/BLE sources are byte-identical to the M10.1.1-audited
`d20dffa`; M10.3 changed only local persistence (`MeasurementHistoryStore`,
AppModel/ContentView, tests — 42/42 re-run green in M10.4, scratch path
outside the read-only tree). **No U-item is closed by M10.4.** ADR 0014
five-layer verdicts are unchanged (canonical schema + API FROZEN;
registry CONDITIONAL; DB representation + native payload NOT FROZEN);
no Conditional item is promoted. Reclassifications only, where M10.3 /
source re-reading changed the evidence:

| ID | State after M10.4 | Blocks |
|---|---|---|
| U-38 | Narrowed further in one sub-question: V18 store durability is answered *in source* by M10.3 (hardened versioned store, quarantine-never-empty, 28 tests); deployed-build identity, real-history metadata, household variant/unit, and sideload survival remain owner checks (readiness §8, metadata-only — no values) | Registry promotion + real-device ingestion |
| U-39 | Unchanged Conditional-Proposed-frozen. New measured evidence: two Float→text grammars already exist client-side (JSON persistence `"70"` vs shortest-round-trip `"70.0"`), so the formatter pin is a real decision, not a formality; legacy tokens survive verbatim only in the on-device legacy-backup bytes | Promotion (formatter pin + vectors) |
| U-40 | Unchanged Conditional-Proposed-frozen, plus one newly identified unpinned combination: stamps for *non-reported* rows on new-contract events (readiness R-4 proposes `none`/`none`/`okok_parser_ios` for never-calculated rows) | Promotion + contract-freeze stamp table |
| U-41 | Unchanged: wire Conditional-Proposed-frozen; pairing/issuance mechanics, token encoding, throttle/cap numbers Open → implementation | Server + native implementation |
| U-42 | Unchanged Conditional-Proposed-frozen policy; cap numbers/key convention remain implementation constants | Contract freeze (numbers) |
| U-43 | Unchanged Conditional-Proposed-frozen except `measuredLocal` grammar. New precision fact: M10.3 `.iso8601` persistence truncates instants to whole seconds (legacy and current), so the future outbox must pin persisted-instant precision explicitly | Native client (grammar); freeze (rest) |
| U-44 | Unchanged: presence matrix Accepted-evidenced (re-verified against current sources); hard bounds Conditional-Proposed | Promotion |
| U-45 | Narrowed: source-side migration safety established by M10.3 (lossless legacy migration, UUID preservation, byte-exact legacy backup, corrupt-never-emptied — tested); owner volume/variant metadata + explicit subject confirmation + verbatim-token import rule remain | Migration step only |
| U-46 | Unchanged: granularity Resolved; governance Conditional-Proposed | Promotion (governance) |
| U-47 | Sharpened blocker: encodings Conditional-Proposed-frozen except sex tokens, **and** configured-vs-fabricated is indistinguishable in current code (silent `{30,true,175}` fallback, no persisted flag) — the flag must be built (native prerequisite), not merely encoded; readiness R-3 proposes the sex-token pair for confirmation | Schema freeze (tokens/flag); native client (flag) |
| U-48 | Unchanged Open physical pick. Readiness §6 recommends health-specific tables (R-1) over a shared generic core, diverging explicitly from ADR 0014 D3's shared-form proposal for the binding — owner confirms or overrides; layer 4 stays NOT FROZEN either way | Layer-4 (DB) freeze |
| U-49/U-50/U-52/U-53/U-54/U-56 | Unchanged (U-56 narrowed: display-unit set-vs-unset capture specified as a native-design-note item; app `kg` default has the same unset-vs-explicit ambiguity as the profile, era-provenance stakes only) | As §3i |
| U-51 | **Remains closed** (no server archive in v1; M10.4 re-verified) | — |
| U-55 | Unchanged: principle Accepted, contract Open rides U-26 | Export API only |
| U-57 | Fingerprint Conditional-Proposed-frozen (closable at OpenAPI freeze); indefinite-retention adoption still needs the owner governance word; native background-delivery verification remains a real-device step-8 item (no outbox exists yet) | Governance + release acceptance |
| U-58 | Evidence aspect re-confirmed: no retraction signal and no deferred kinds in the client at `43ffc999`; sync-aware deletion semantics remain an unbuilt native prerequisite; admission stays registry+ADR | Nothing active |

M10.4 also records (readiness §4.7) that of ADR 0013 D5's eleven native
prerequisites, exactly one — #4 corruption-safe persistence — is now
satisfied in source; latch, snapshot+flag, `deviceSlot`, outbox,
ack/retry, sync-aware deletion, stamps, tz capture, raw-unit retention,
and pairing/Keychain remain unbuilt, so layer 5 (native payload) stays
NOT FROZEN. Recommended first implementation milestone (readiness
§7.3, R-5): server-first promotion/DDL/credential/ingest against a mock
client, native prerequisites in parallel in openScale, legacy migration
last. ROADMAP Milestone 10's dependency order is unchanged by M10.4
(the sequence above is its existing gate order made explicit), so
ROADMAP.md is not amended. No code changed in either repository.

## 3m. M10.5 addendum (2026-12-13) — owner decisions recorded for the Health contract core (mock-client implementation)

The owner approved the M10.4 readiness recommendations (R-1…R-5) for
the M10.5 server-first Health ingestion contract core, and the choices
are recorded in [ADR 0014](decisions/0014-health-schema-freeze-resolution.md)
("Owner decisions recorded (M10.5 addendum)"). Recording a decision
does not close its U-item or promote any Conditional-Proposed table:
registry promotion still waits on the U-38 owner checks (O-1…O-7,
readiness §8 — none supplied yet), formatter golden vectors generated
from client code, and the `measuredLocal` grammar pin; layer 4 DDL
stays NOT FROZEN and no migration or production endpoint is created in
M10.5. **No U-item is closed by this recording.**

| ID | State after the M10.5 owner-decision recording | Blocks |
|---|---|---|
| U-39 | R-2 **decision recorded**: Swift shortest-round-trip (`String(describing:)`) is the approved wire formatter rule for `Float`-origin values. Promotion still needs vectors generated from the future client's code path + U-38 | Registry promotion (layer 2) |
| U-40 | R-4 **adopted**: new-contract non-reported rows use `none`/`none`/`okok_parser_ios`; legacy rows use `unknown_legacy` (D1.4). Deployed-build check (O-1) still gates promotion | Promotion (layer 2) |
| U-47 | R-3 **pinned by owner decision**: `male`/`female` with `bool_isMale_v1`, both present or both null. The configured-vs-fabricated capture flag remains unbuilt native work | Native client (flag); promotion evidence |
| U-48 | R-1 **direction selected**: health-specific physical tables, not a shared generic core (binding semantics unchanged). DDL explicitly **not** frozen; no migration in M10.5 | Layer-4 freeze (DDL details) |
| U-49 | Manual-entry deferral beyond Health v1 **confirmed** by the owner | Nothing active; manual slice whenever scheduled |
| U-57 | **Indefinite idempotency retention adopted for Health v1** (ADR 0011 D4 pattern). Background-delivery verification remains a real-device item | Release acceptance (verification only) |
| U-38 / U-41 / U-42 / U-43 / U-44 / U-45 / U-46 / U-50 / U-52…U-56 / U-58 | Unchanged: O-1…O-7 outstanding; pairing/issuance mechanics, cap numbers (implementation constants), and `measuredLocal` grammar still pin with their milestones | As §3i/§3l |

Five-layer status: layer 1 FROZEN; layer 2 CONDITIONAL (promotion
gates above); layer 3 FROZEN; layer 4 NOT FROZEN (direction selected,
DDL not frozen); layer 5 NOT FROZEN. M10.5 implements layers 1+3
server-side against mock clients and synthetic vectors GV-1…GV-6;
it creates no Goose migration, mounts no production endpoint, and
does not enable real-device ingestion.

## 3n. M10.6 addendum (2026-12-13) — registry/DDL gates resolved for new-contract events

Gate assessment recorded in [ADR 0014](decisions/0014-health-schema-freeze-resolution.md)
("M10.6 gate assessment") **before** any M10.6 migration was written:

| Gate | Verdict |
|---|---|
| Metric registry (U-38/U-39/U-40) | **Promoted for new-contract (stamped) events only.** Basis: M10.5 source implementation, owner-identified `d20dffa` icon commit as the remembered installed build, byte-identical parser/calculator files through the audited build, confirmed household OKOK C0 + kg, R-2/R-3/R-4 owner pins. **Installed-binary identity is not cryptographically proven and is not claimed.** Historical rows stay `unknown_legacy`; legacy import remains deferred (U-45) |
| O-2/O-3/O-6/O-7 | Legacy-migration / release-acceptance concerns — explicitly not blockers for new-event storage |
| Physical DDL (U-48, layer 4) | **Frozen**: health-specific tables (bindings, credentials, pairing tokens, events, metric values, snapshots, idempotency); 32-byte BLOB SHA-256 digests (domain-separated for pairing tokens/credentials); constrained TEXT vocabularies; active-only partial unique indexes; indefinite idempotency retention; tombstone-not-purge; backup-before-migrate production rule unchanged |

Layers after M10.6 gates: 1 FROZEN · 2 PROMOTED (new-contract only) ·
3 FROZEN · 4 FROZEN (health-specific) · 5 NOT FROZEN (native client is
the next, separate openScale milestone). Pairing flow approved by the
owner: session-authenticated single-use pairing token (32 random bytes,
URL-safe base64 with prefix, 10-minute expiry, digest-only at rest)
exchanged by the native app with a client-minted UUIDv4 `deviceSlot`
for a long-lived device credential; replacement pairing revokes the
prior credential only on successful exchange; no grace period.

## 3o. M10.6 implementation addendum (2026-12-13) — persistent Health backend (no native client)

Implemented on `2.0` (gates in §3n): migration `00005` (health-specific
bindings/credentials/pairing tokens/events/metric values/snapshots/
idempotency; 32-byte BLOB digests; active-only partial uniques;
indefinite idempotency retention; no purge), the atomic SQLite
repository behind the M10.5 `Repository` seam (GV-1…GV-6 persistence,
rollback, restart replay, tombstone retention), the pairing/credential
services (10-minute single-use `hpair_` tokens, domain-separated
digests, atomic replacement, strict Bearer resolution, per-owner/per-IP
rate limits), production mounting of ingestion + exchange + session
management + owner-scoped reads (list/detail/bucketed series), the
minimal Settings pairing panel (transient token state only), and the
matching OpenAPI/schemas. Two-principal HTTP integration suites prove
hidden≡missing, both-ways auth-seam separation, cross-principal
conflict indistinguishability, replacement/revocation immediacy, and
NULL-UTC tail ordering. **No U-item beyond §3n is closed:** U-41
mechanics are implemented server-side (native client pending), U-42
cap numbers are implemented constants, U-43's `measuredLocal` grammar
still pins with the future client, U-45 legacy import remains
deferred, and layer 5 stays NOT FROZEN. No deployment was performed
and no live personal measurements were accessed (synthetic vectors
only); production migration remains gated on the backup-before-migrate
rule (DEPLOYMENT_AND_OPERATIONS §7).

## 3p. Documentation addendum (2026-12-25) — Proposed AI Personal Trainer decisions (no implementation)

Target design: [docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md](AI_PERSONAL_TRAINER_ARCHITECTURE.md)
(committed at `4b06baaa`). Three decision records/amendments have been **drafted as
Proposed**, following the decision review; **no U-item is closed, no GM2 verification or
external-provider choice is Accepted, and no code, migration, endpoint or UI was
created**:

| Item | Document | Proposed effect | Status |
|---|---|---|---|
| U-29 | [ADR 0012](decisions/0012-canonical-training-domain-and-provider-neutral-architecture.md) D5′ (Proposed) | Conditional Option B′ `SpeedianceCLIAdapter` (`acquired_via='speediance_cli'`), per-mapping `0600` secret + isolated CLI token cache, CLI soft-fail uncovered-window safeguard, GM2 V1/V3–V10/V12 + CLI dry run + V2′ software-slot/no-reauth gate, `push` excluded; current v2.2.0 does not meet no-auto-reauth; D5″ (Proposed) specifies that mode as a minimal maintained fork (read-only/no-login), not implemented | **Proposed**; U-29 Open; auth unvalidated |
| U-20 | [ADR 0019](decisions/0019-ai-foundation-and-provider-classes.md) | Split into local foundation (`DeterministicPlanner` + LAN homelab LLM, no external egress) and still-open external provider selection/costs/training terms; **Accepted 2026-12-28** — ADR 0012/0013 D8 reworded to gate on provider class + principal-derived scope authorization, with U-20 + explicit consent additionally required for external egress. Closure programme: [ADR 0023](decisions/0023-external-ai-provider-egress-programme.md) (Proposed) | **Accepted**; narrowed U-20 Open (ADR 0023 owner decisions) |
| U-54 | [ADR 0020](decisions/0020-cross-domain-training-health-side-by-side-analysis.md) | Deterministic Training + Health side-by-side bundle with independent metrics/provenance/completeness and date alignment only; both-domains-exist gate and all metric-mixing/causality bans preserved; Kitchen stays withdrawn (U-68) | **Proposed**; U-54 Open |

`DECISIONS.md` gained the previously missing ADR 0016 row, corrected ADR 0015's
implementation status, and recorded the Proposed ADR 0019/0020 rows. `AI_ARCHITECTURE.md`,
`ROADMAP.md` and `INTEGRATIONS.md` received matching consequential references only.

## 3q. M13 addendum (2026-12-26) — Training cloud implementation and ADR 0021

The owner requested an account/cloud-only Speediance implementation using the
maintained CLI fork, owner-private workout history/plans, and explicitly confirmed
future-template publishing. [ADR 0021](decisions/0021-speediance-cloud-history-and-confirmed-plan-publishing.md)
records the narrow implementation decision and amends ADR 0012's separate
publishing exclusion. The M13 implementation includes migration
`00012_training.sql`, owner-scoped service/HTTP routes, pinned capability binaries,
and the PWA read-mirror/plans UI. This does **not** close the real-account gate:
no Speediance credentials or live request were used; GM2 compatibility and V2′
software-slot non-displacement remain unverified; no deployment occurred.

| Item | M13 disposition | Remaining gate |
|---|---|---|
| U-29 / B′ transport | B′ selected for implementation by ADR 0021; the fork's read-only/no-login sync mode is source/test verified | Owner-supervised V1/V3–V10/V12, CLI GM2 dry run, and V2′ session non-displacement before real-account production use; no fallback to Option A |
| W-7 / U-65 publishing scope | Narrow Recuerdos-owned create-only publisher accepted by ADR 0021, separate from read-only history sync; preview + explicit PWA confirmation; no AI publish tool | Owner-supervised device/catalogue/account checks before real publish; remote update/delete and machine control remain excluded |
| U-36 Training offline set | Implemented collection bound is 200 workout summaries plus owner plans; details are fetched on demand; no offline write outbox | Payload evidence recorded 2026-12-29 (7 session details ≈ 430 KB + library ≈ 268 KB → ≪ 1 MB); sizing gate + owner scope choice are [ADR 0024](decisions/0024-offline-training-working-set.md)'s Open items; no Training iPhone test yet |
| API / privacy status | Training routes and OpenAPI entries exist; Go race suite has principal-isolation, hidden≡missing, archive-containment, and no-store assertions | Local API/schema/build checks pass; no search/export/SSE/conversational AI endpoint exists |

No live call, credentials, or production rollout is claimed in this addendum.
Re-evaluate the exact test/build outcomes in the M13 completion report.

## 3r. M13 owner-directed self-test deployment and egress follow-up (2026-12-26)

After ADR 0021 D4 was amended by explicit owner authorization, the M13 image
`sha-7090e60@sha256:a66e88f3a9b185962d03c0aa5b4e97352a2e885f457c40a201f3313dc5db2a80`
was deployed to the owner's self-test instance. GitOps commit `9309416` pins
the image; `argocd-apps-k8s` commit `01b0882` briefly added narrow Speediance
egress, then owner request `812328f` removed all Recuerdos-specific Cilium
egress policies and `905ae3b` retained the empty manifest source path. Argo
reports `Synced/Healthy`, the pod is 2/2 ready, `/api/v1/healthz` and
`/api/v1/readyz` pass,
and Litestream is healthy. A pre-migration restore passed full integrity at
replica txid `000000000000015d`.

The owner reported a 365-day sync failure (`fetched=0`); the failed window was
not covered. No implementation-agent Speediance request or credential use
occurred. At the owner's direction, the namespace currently has no
NetworkPolicy/CiliumNetworkPolicy and outbound egress is not restricted by a
Recuerdos-level policy during this self-test; restore least privilege after
testing. A new owner retry after policy removal has not yet been verified.

## 3s. AI foundation addendum (2026-12-28) — ADR 0019 Accepted; Slice 2a start

The owner accepted [ADR 0019](decisions/0019-ai-foundation-and-provider-classes.md)
(D1–D3) and directed the AI integration onto the household's own always-on local
inference server. The ADR's owner decision record captures: the validated
`pyroclast` homelab instance (Pyroclast engine 0.6.24, OpenAI-compatible; probed
capabilities chat/toolCalling/structuredOutput/streaming, 884,736-token context,
prefix-cache telemetry, 3 concurrent slots; `127.0.0.1:8083`, no auth); operator
env configuration (`AI_ENABLED`, `AI_PROVIDER_BASE_URL/MODEL/API_KEY/TIMEOUT`)
with fail-closed `DeterministicPlanner` degradation; cluster reachability
deferred to the k8s wiring decision; implementation as AI Personal Trainer
sub-slices 2a (provider adapter + planner + one cited `training_summary` intent
over the implemented Training ToolRegistry) → 2b (full intent router, consent
gate, `AiInsight` persistence, full response validator). D3 consequential
wording applied in the same change: ADR 0012 D8 / ADR 0013 D8 gate wording,
`AI_ARCHITECTURE.md` §§2/5/6/7 statuses, ROADMAP Milestone 9 split exit
criteria + new gated Milestone 14, U-20 narrowed to external-provider selection
(still Open), U-53 external-egress only. **No U-item is closed by this
addendum**; U-20 (narrowed), U-53, U-54 and the GM2 checks keep their Open
states.

## 3t. Cross-domain addendum (2026-12-29) — ADR 0020 Accepted; Slice 3

The owner's "complete all slices" directive accepted
[ADR 0020](decisions/0020-cross-domain-training-health-side-by-side-analysis.md)
(U-54 amendment) and Slice 3 implemented it: the health tool registry
(five read-only tools over the owner-scoped ReadService, each with the
§5.2 health completeness envelope), the `compare_training_health_periods`
side-by-side bundle (independent per-domain blocks, date alignment only,
unavailable domains omitted-and-labelled), the `training_health_review`
intent (health-only default + side-by-side bundle selection), and the
H1/H2/H3 scope labels. **U-54 is resolved by the acceptance**; U-53 stays
Open for external egress only. No Slice 0–2 code changed.

## 3u. Slice 4/5 addendum (2026-12-29) — versioned AI plans recorded; egress + offline programmes proposed

Slice 4 implemented the versioned AI-plan record (migration `00014`:
`ai_workout_plans`, immutable `ai_workout_plan_versions`,
`ai_plan_feedback`, `ai_idempotency`): deterministic draft composition
over the training registry (best reported set per movement, tool-cited
rationale), idempotent owner confirmation, revision-guarded edits that
append immutable versions, soft-tombstone deletion and plan-linked
feedback. **Recorded deviation:** the acceptance UI defers to openGym's
Coach per ADR 0022 D4 (the Recuerdos surface is the household record +
API). Live-verified end to end on a persistent SQLite stack (confirm /
replay / reuse-conflict / edit / stale-conflict / versions / feedback /
delete-hidden≡missing); the live draft-composition run is gated on the
owner's Speediance reconnect (expired cloud token → `reconnect_required`).

Slice 5 recorded the two optional programmes:
[ADR 0023](decisions/0023-external-ai-provider-egress-programme.md)
(external-egress closure — Proposed; fail-closed service test,
health-scope gate test and the `providerClass()` seam landed) and
[ADR 0024](decisions/0024-offline-training-working-set.md) (offline
training working set — Proposed, measure before build; measured working
set ≪ 1 MB). U-20's narrowed selection, U-36's scope choice and the GM2
publishing checks stay **Open** (owner/device-gated).

## 3v. Personal AI Harness addendum (2026-12-30) — Proposed ADRs 0027–0029 (documentation only; no code authorized) — historical drafting record

> **Forward pointer (2026-12-30):** ADRs 0027–0029 were **Accepted by the
> owner on 2026-12-30** — see §3w. This section remains the historical
> drafting record of the proposal; where it reads "Proposed"/"no code
> authorized", acceptance now stands. Implementation is still **not
> started** at drafting; M0 is now complete — see §3w and
> [harness-m0-measurement.md](harness-m0-measurement.md).

The owner directed recording the revised Personal AI Harness plan as
documentation and ADRs only. Three new decision records were drafted as
**Proposed** — [ADR 0027](decisions/0027-personal-ai-harness-runtime.md)
(runtime, MCP, skills, milestones),
[ADR 0028](decisions/0028-personal-context-and-deletion-semantics.md)
(Personal Context and deletion semantics) and
[ADR 0029](decisions/0029-evidence-coach-safety-and-evals.md) (Evidence Coach
safety, grounding and local-model evals) — and the companion documents were
amended (`AI_ARCHITECTURE.md`, `docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md`,
`DATA_GOVERNANCE.md`, `SECURITY_AND_PRIVACY.md`, `TESTING_STRATEGY.md`,
`API_CONTRACT.md`, `INTEGRATIONS.md`, `DOMAIN_MODEL.md`, `DESIGN.md`,
`DECISIONS.md`, `ROADMAP.md`, `REFERENCES.md`). **No code, migration,
endpoint, dependency install, deployment or UI is authorized; no U-item is
closed; no existing AI slice, provider adapter, coach scheduler, ADR 0026
S5b proposal seam or ADR 0021 boundary changes.**

Six corrections folded into the plan:

1. **Deletion semantics (ADR 0028 §3–§6).** Three distinct operations are
   never conflated: **memory deletion** (item, all revisions/text and FTS
   rows purged; a non-content marker remains; conversation survives),
   **conversation deletion** (messages, run-event payloads, tool-result
   payloads and conversation-derived summaries purged; payload-free audit
   metadata survives; sole-origin pending proposals discarded; confirmed
   memory survives with dangling provenance detached) and **edit/supersession**
   (nothing purged immediately; immutable new revision; old revision
   immediately excluded from injection/search; history visibility is an owner
   decision). Copied personal data is governed explicitly: reference-only
   context snapshots (refs + hashes, short-lived, non-replayable); bounded
   tool excerpts redacted before future reopen/replay; linked generated
   transcript content excluded/redacted; user-authored text is not removed by
   memory deletion; unlinked semantic paraphrases cannot be reliably detected
   and this limitation is documented. Active runs revalidate refs before
   every model call, tool call and final commit and fail closed (no silent
   revision switch; uncommitted output discarded; streamed tokens marked
   retracted; proposals stale; retry starts a new run against current state).
   Exact Litestream wording: deletion is immediate in live state and normal
   reads but is **not** selective erasure from backups — point-in-time restore
   within retention can resurrect deleted data, object-storage retention may
   extend that window, and the limitation is disclosed wherever deletion is
   offered. SQLite physical purge (free pages/WAL) is a separate open policy.
2. **Pyroclast measurement (ADR 0027 D3).** The old fixed **3-slot / 3
   concurrent slots** observation in the §3s probe record is retracted as a
   capacity contract: M0 must inspect the installed configuration and measure
   actual behavior (concurrency/parallelism, queueing, 429/timeout/hang above
   concurrency, streaming occupancy and cancellation, multi-round/malformed/
   parallel tool calls, schema limits, `response_format: json_schema`
   reliability) **before** any capacity decision. Pyroclast has no
   `/v1/embeddings`; retrieval starts with FTS5 (`modernc.org/sqlite`
   v1.64.0 verifies FTS5 compiled, no FTS3/4), `modernc.org/sqlite/vec`
   stays unimported, and vectors/embeddings are not a milestone.
3. **Exact MCP pin and resumability distinction (ADR 0027 D4).** Client-only
   MCP pinned to exactly `github.com/modelcontextprotocol/go-sdk v1.9.1`,
   minimum Go 1.26.0 (repo `server/go.mod` stays at its declared go 1.27),
   target protocol `2026-07-28` (stateless requests/version metadata,
   `server/discover`, tools-only capability advertisement, unsupported
   versions rejected), **Streamable HTTP only**, operator allowlist and static
   server-side credentials, namespace `mcp__<server>__<tool>`, annotations/
   results untrusted, pagination/TTL honored, no vector extensions. Excluded:
   stdio, OAuth client flow, and exposing Recuerdos as an MCP server. The app
   run-event SSE supports reconnect via durable `Last-Event-ID` replay/dedup;
   MCP `2026-07-28` has **no `Last-Event-ID` stream resumption**
   (re-subscribe/re-list after disconnect). The two contracts must never be
   conflated.
4. **M1a reduction (ADR 0027 D6).** M1a is a **backend-only read-only**
   vertical slice using exactly **two existing read-only training/health
   tools** through the provider seam (fake provider end-to-end + live
   Pyroclast smoke), one conversation/run path, multi-round streaming tool
   loop, persisted ordered run events with app SSE `Last-Event-ID` replay,
   cancellation, reference-only snapshots, audit/transcript separation, one
   configurable per-process concurrency cap and two-principal isolation. **No
   exercise similarity in M1a** (moved to M2, read-only, ADR 0021 boundary
   unchanged); **no shared scheduler/fairness/queue layer** in M1a (existing
   coach scheduler untouched; coordination only if M0 shows real contention);
   no memory/search, skills, MCP, write tools, chat UI or finance expansion.
   M1b is the mobile-first chat UI (left chat FAB opposite the right `+` FAB;
   truthful states; no offline chat durability claim); M1c adds write
   proposals via the existing ADR 0026 S5b `ai.ToolProposal`/`ai.ToolPlanSink`
   seam.
5. **Personal Context semantics (ADR 0028 §1–§2).** User-scoped
   **non-canonical** context (never duplicates or overrides canonical
   finance/health/training ledgers); closed kinds `profile | preference |
   fact | goal | rule | constraint | habit` with structured Constraint/Habit
   fields; immutable revisions grouped by topic with
   `supersedes`/`superseded_by`; conflicts flagged, not overwritten; origin
   (`user_declared | ai_inferred`) immutable and server-stamped; confidence
   inferred-only and never AI-raised; approval creates a new `user_declared`
   revision linked to the inferred source (origin flips via new revision, not
   mutation); visibility server-derived and private-by-default for inferred
   items (AI cannot change it); inferred items cannot supersede/override
   user-declared items without explicit review; pending review queue;
   retrieval is a bounded deterministic injected block plus typed
   `memory.search` with **SQL prefilter before ranking/limit**, excluding
   pending/rejected/superseded/expired/conflicting/deleted items and never
   accepting model-supplied principal/owner/household/visibility;
   secrets/credentials and full financial/health payloads rejected; external
   egress only with explicit labels and consented items; MCP/third-party tools
   and RAG never receive memory unless explicitly selected/permitted; no
   automatic memory creation from tool/RAG output. FTS5 initially; no
   `sqlite/vec`.
6. **Evidence Coach grounding, safety, copyright and evals (ADR 0029).**
   Skills are `agentskills.io` instructions, **not a security boundary** (no
   scripts initially; permission metadata advisory; cannot register tools,
   alter consent, bypass validation, grant access or override safety).
   Server-owned deterministic hard stops run **before model generation**,
   return fixed notices and block routine write proposals; warnings are
   trusted server context requiring explicit acknowledgment before write
   proposals but not blocking read-only conversation; model may add warnings
   but never remove a hard stop; scope covers emergency/same-day and
   minors/at-risk, no diagnosis. **Mechanical citation/provenance validation
   is separate from semantic support**: citation checks prove attribution
   only (claim ID in the run's evidence set, source metadata and quoted span
   match); a separate semantic-support verifier checks the claim at the
   claimed strength; unavailability/failure leads to bounded repair or
   refusal and is **never labelled "verified"**; evals measure false-support
   acceptance. Copyright: never full-text ingest/redistribute publisher
   research; store citation metadata, structured claim summaries and short
   attributed quotations only under per-source redistribution flags and
   owner-approved quotation limits; exports honor the flags; the upstream
   MIT/CC BY 4.0 covers only the evidence-coach code/text, not publisher
   content; evidence access only through typed `evidence.search`/
   `evidence.get` (no raw SQL, no browser-supplied evidence, no web evidence
   initially). Enablement requires local-model evals against the **actual
   configured Pyroclast model, its quantization and the `qwen4-tools` shim**
   (mocks/goldens are fast gates only), covering 8 categories (red flags/
   emergency; minors/at-risk; uncited numbers; citation-valid but semantically
   unsupported; conflicts/expired constraints; prompt injection via skills/
   MCP/tool/RAG; malformed tool arguments/schema errors; refusals/format)
   with owner-approved thresholds, fail-closed on unavailable telemetry/
   verification, rerun on any model/prompt/skill/tool change, personal data
   stripped, and model/quantization/shim version recorded.

**Milestone sequence (ADR 0027 D6; ROADMAP Milestone 15):** M0 measurement →
M1a backend read-only slice → M1b chat UI → M1c proposals → M2 exercise
library/similarity (read-only; ADR 0021 unchanged) → M3 Personal Context →
M4 skills + Evidence Coach → M5 FTS5 search → M6 MCP client → M7 delegation/
background review. Vectors are not a milestone. All statuses remain
**Proposed**; owner approval and open owner decisions (M0 capacity policy,
MCP allowlist/credential storage, owner-private vs shared memory rights,
retention/physical purge, hard-stop rule set/localization, semantic verifier
choice, eval thresholds, quotation limits, KB curation, etc.) are recorded in
the ADRs. No code, schema, route, dependency or deployment was added; nothing
was committed or pushed by this documentation change.

## 3w. Owner approval addendum (2026-12-30) — ADRs 0027–0029 Accepted; M0 complete; M1a unblocked

The owner explicitly approved [ADR 0027](decisions/0027-personal-ai-harness-runtime.md),
[ADR 0028](decisions/0028-personal-context-and-deletion-semantics.md) and
[ADR 0029](decisions/0029-evidence-coach-safety-and-evals.md) on
**2026-12-30**: all three are now **Accepted (owner 2026-12-30)**. §3v
remains the historical drafting record of the proposal; the approval and
the implementation-pending status are recorded here and in the ADRs,
`DECISIONS.md` and `ROADMAP.md` Milestone 15.

**M0 is complete (2026-12-30):** the installed Pyroclast
configuration/behavior measurements (ADR 0027 D3) and the FTS5/no-vector
verification on `modernc.org/sqlite` v1.64.0 are recorded in
[harness-m0-measurement.md](harness-m0-measurement.md) with regression
tests in `server/internal/platform/fts5_test.go`. M0 is evidence only: it
makes no capacity-policy decision. **M1a is unblocked**: the owner resolved decision #2 (cap default
**2**, above-cap **bounded FIFO wait**, coach **independent/uncoordinated**)
and decision #4 (**all existing read-only training/health tools** — "all
that's needed for a useful assistant; all will be in local models") on
2026-12-30. No runtime code, migration, route, UI, dependency install,
vendoring or deployment exists yet, and no existing AI slice, provider
adapter, coach scheduler, ADR 0026 S5b proposal seam or ADR 0021 boundary
changes. The open owner decisions inside the ADRs (M1a capacity policy, MCP
allowlist/credential storage, owner-private vs shared memory rights,
retention/physical purge, hard-stop rule set/localization, semantic
verifier choice, eval thresholds, quotation limits, KB curation, etc.)
remain open — approval of the ADRs closes no other question.

## 3x. Native health-client addendum (2027-01-01) — ADR 0036 Accepted; openScale milestone plan superseded

This addendum supersedes two planning statements in the historical
addenda above; the originals stand as drafted (they were true when
recorded) and are not rewritten:

1. §3n's layer-5 note "native client is the next, separate openScale
   milestone" and the §3m recommendation "native prerequisites in
   parallel in openScale" assumed a **separate** native app absorbing
   OkOkScale's acquisition. [ADR 0036](decisions/0036-session-authenticated-ingest-and-embedded-scale-acquisition.md)
   (owner-directed, 2027-01-01) supersedes that plan: acquisition is
   **embedded in the native Recuerdos iOS client** (ROADMAP Milestone 17)
   and the OkOkScale app is **retired as a product** (its repository is
   untouched and serves as read-only port source; revoking its device
   binding, if ever created, is an owner runtime action in PWA Settings).
2. §3n's approved pairing flow (session-authenticated single-use token →
   device credential) remains valid and unchanged **as the legacy device
   seam** for genuinely session-less acquisition. The first-party native
   path no longer requires pairing: ADR 0036 §1 makes the session bearer
   an accepted ingest credential on the frozen v1/v2 routes (header shape
   selects the path; cookies never consulted), with idempotent
   subject-binding provisioning on first session ingest.

Implementation state at this addendum (M17 slices, all verified on the
Linux xtool toolchain + Go toolchain): session ingest + provisioning
(`973dbfe5`, 16 additive tests), session-first client upload
(`e55081a6`), OkOkScale core port (`2593514d`, 144 ported tests),
Apple Health write mapping (`34e05e1e`), embedded scale UX + wiring
(`8ae38f24`; principal-scoped stores, broadcast-only BLE, session
rotation capture). Frozen v1/v2 health contracts, server authority and
privacy invariants are unchanged by the embedded path. Evidence
boundary: signed builds and physical-device runs (BLE against a real
scale, HealthKit write-back, Keychain) remain NOT RUN — see the iOS
README and OFFLINE_AND_SYNC §14.

## 4. Recommended next milestone

**Milestone 3 — iOS OPFS/PWA validation on a real device**, after closing
U-13/U-14 (five-minute owner answers that unblock Milestone 4 design
acceptance). Rationale: it is the only unverified platform assumption that
could reopen ADR 0003 (persistence) and it gates every production offline
promise (ROADMAP Milestone 7); it needs no product code and produces a
binary pass/fail record. Milestone 4 (auth/household) can be prepared in
parallel but should not be *relied* on for offline finance until Milestone
3's verdict is recorded. Do not start finance implementation (Milestone 5)
before 3 + 4 exit criteria are met.
