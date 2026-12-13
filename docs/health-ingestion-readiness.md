# Health ingestion readiness & contract closure (M10.4)

- **Date:** 2026-12-13 · **Milestone:** M10.4 (bounded documentation and
  readiness closure — **no networking, Keychain credentials, migrations,
  endpoints, or runtime-behaviour changes in either repository**) ·
  **Scope:** weight tracking and body composition only.
  Not a general health platform, not Training, not Kitchen.
- **Starting state (verified §1):** Recuerdos `2.0` @
  `421be30ee6661af708dead001c8b5c3132a62fcb` (clean, tracking
  `origin/2.0`); openScale `master` @
  `43ffc999ceffb67a2037d3a11f53eda5cfe75db2` (read-only in this
  milestone; 6 ahead of `origin/master`; one pre-existing untracked
  file preserved untouched: `xtool-x86_64.appimage`).
- **Authoritative inputs:** [ADR 0013](decisions/0013-canonical-health-domain-and-body-composition-architecture.md)
  (Accepted principles, as reconciled M10.1.1),
  [ADR 0014](decisions/0014-health-schema-freeze-resolution.md)
  (Conditional-Proposed tables; five-layer freeze verdicts),
  [DOMAIN_MODEL.md](../DOMAIN_MODEL.md) §5.2/H-invariants,
  [API_CONTRACT.md](../API_CONTRACT.md) §3.6,
  [health-domain-discovery.md](health-domain-discovery.md) (M10.1
  synthesis + §12 M10.1.1 audit + §13 M10.1.2 freeze resolution),
  [SPECIFICATION_REVIEW.md](SPECIFICATION_REVIEW.md) §3i/§3k, and the
  actual openScale iOS sources at `43ffc999` (§1.2). Where discovery
  §§1–11 conflict with ADR 0013-as-amended / ADR 0014 / discovery §12–13,
  the later records win; §§1–11 are history.
- **Separation rule used throughout:** *Frozen* = ADR 0014 layers 1+3
  plus ADR 0013 Accepted principles. *Recommended* = a proposal made
  **by this document** — not frozen, not an ADR, requiring the owner
  pick named beside it. *Conditional* = ADR 0014 Conditional-Proposed
  tables awaiting their promotion gates. *Owner action* = evidence only
  the device owner can supply (§8). Nothing Conditional is silently
  promoted here.

## 0. Executive verdict

| Question | Answer |
|---|---|
| Is the **logical** contract ready to implement against? | **Yes, with the gates below.** Canonical event schema + ingest API (ADR 0014 layers 1 and 3) are FROZEN and need no device fact. A server implementation can be built and tested against a mock client + the synthetic vectors in §5 without touching a scale. |
| Is the **metric registry** promotable to Accepted today? | **No.** Promotion is gated on the U-38 owner checks (deployed-build identity, household variant/unit, real `measurements.json` metadata) **and** a pinned client `Float`→decimal formatter with golden vectors (§4.5). No formatter exists in the client today; two different grammars are already observable (§4.5). |
| Is the **physical DDL** ready to freeze/write? | **No — and this document recommends the form (§6) without freezing it.** Layer 4 stays NOT FROZEN until the owner confirms the U-48 physical picks. Writing migrations now would freeze guesses ADR 0014 explicitly refused to freeze. |
| Is the **native payload** ready? | **No (layer 5 NOT FROZEN).** The wire spec is the frozen *target*; the audited app at `43ffc999` produces none of: presence entries, frozen snapshot, configured-vs-fabricated flag, `deviceSlot`, implementation stamps, local+tz+offset, decimal-string values, networking, or credentials (§4). M10.3 closed exactly one native prerequisite — corruption-safe persistence (ADR 0013 D5 item 4). |
| What is the **first implementation milestone**? | Server-first promotion + DDL + credential/ingest vertical slice against a mock client (§7.3). Native prerequisites (latch, snapshot, slot, stamps, tz capture) run in parallel in openScale; the durable outbox and real-device acceptance come last. Legacy-history migration is last of all. |

**Bottom line:** design-freeze work is done except the named promotion
gates; implementation work has not started anywhere. The remaining
unknowns are now a short, explicit list (§3, §9), every one of which is
owner-operated evidence, a client-design pin, or an implementation-stage
constant — none is a design mystery.

## 1. Repository verification

### 1.1 Recuerdos (`/home/juanr/Proyectos/recuerdos`)

| Check | Result |
|---|---|
| Branch / HEAD | `2.0` @ `421be30ee6661af708dead001c8b5c3132a62fcb` — matches the expected starting HEAD exactly |
| Status | Clean tree (`git status --porcelain` empty); `2.0...origin/2.0` with no ahead/behind marker |
| Worktrees | Exactly one: this checkout on `refs/heads/2.0` |
| Remote | `origin git@github.com:Homelab-Juan/recuerdos.git` (fetch+push); nothing pushed in M10.4 |
| M10.2.1 scope correction | **Present** at HEAD: `421be30e docs(workspace): defer Kitchen to future exploration, align near-term scope to Finance/Health/Training (M10.2.1)`. Kitchen is deferred future exploration, not near-term scope (SPECIFICATION_REVIEW §3k; PRODUCT §1) |
| Recent history | `421be30e` M10.2.1 → `29a784ee`/`be05951e`/`89f92a3b`/`525170f4` M10.2 → `6ce3e8e8`…`14315e70` M10.1.2/M10.1.1 Health freeze series |

No pre-existing Recuerdos change was overwritten, reset, cleaned,
stashed, or amended by M10.4.

### 1.2 openScale (`/home/juanr/Proyectos/openScale`, strictly read-only)

| Check | Result |
|---|---|
| Branch / HEAD | `master` @ `43ffc999ceffb67a2037d3a11f53eda5cfe75db2` — matches the expected local HEAD exactly |
| Status | `master...origin/master [ahead 6]`; tracked tree clean; one pre-existing untracked file (`xtool-x86_64.appimage`, 6 commits ahead of the remote) — preserved, never touched |
| Worktrees | Exactly one: this checkout on `refs/heads/master` |

**M10.3 delta (`d20dffa4` → `43ffc999`, the build the M10.1.1 audit read):**
exactly five files changed — `MeasurementHistoryStore.swift` (new),
`AppModel.swift`, `ContentView.swift`, `MeasurementHistoryStoreTests.swift`
(new), and the iOS README. **The parser, composition plumbing, and
calculator are byte-identical to the audited build:**
`git diff d20dffa4..43ffc999` over `OkOkParser.swift`, `OkOkV2Lib.swift`,
`OkOkComposition.swift`, and `BleScanner.swift` is empty. Every
M10.1.1-audited pipeline fact (client-normalized kg/Ω, phone-calculated
composition by `OkOkV2Lib`, no slots/stamps/networking) therefore still
holds at `43ffc999`; only local persistence changed.

What M10.3 implemented (source-verified at `43ffc999`):

- `MeasurementHistoryStore` (OkOkCore, 828 lines): versioned envelope
  `{"schemaVersion":1,"measurements":[…]}` over the same
  `measurements.json` path; legacy bare arrays load read-only and migrate
  via explicit `migrateIfNeeded()` with a byte-exact one-time legacy
  backup (`measurements.legacy.bak`, never overwritten) plus a rolling
  `.bak`; writes are verify-before-commit (encode → temp sibling →
  re-read/verify → backup refresh → same-directory `rename(2)` → fsync →
  post-commit verify with rollback); malformed/truncated/zero-byte and
  unsupported-version primaries **throw and are left byte-for-byte
  unchanged** (`blockedError` / `isWritable == false`); `save` re-reads
  and refuses over an unreadable primary; recovery is deliberate only
  (restore-from-backup refused over a valid primary; quarantine +
  start-empty refused over a valid primary); backup selection prefers
  the first *valid* candidate (rolling, then legacy); every public
  operation is serialized on one recursive lock; diagnostics are
  value-free by construction (classifications, record counts, byte
  counts, an FNV-1a fingerprint — never measurement values, tested);
  iOS files/directory get complete file protection; dates use
  `.iso8601` (whole-second precision — see §4.2) and the encoder sorts
  keys.
- `AppModel`: save-first mutations (`mutateMeasurements` commits to the
  store before publishing `@Published` state; the old `didSet` autosave
  that could overwrite a failed load with `[]` is gone); blocked state
  surfaced in the UI (load-error recovery card, save error, non-blocking
  migration warning, diagnostics, backup record count) with no
  measurement values in any message; deliberate restore/discard actions.
- Tests: 28 store tests (legacy load/migration, UUID preservation,
  optional-field compatibility, malformed/truncated/unsupported
  preservation, failure injection at every commit stage, round-trip,
  consecutive saves, fractional-second dates, restore/quarantine,
  diagnostics hygiene, temp sweep, repeated-launch idempotence,
  concurrent-save serialization, legacy-backup fallback) atop the 14
  pre-existing parser/calculator tests.

**Re-verified in M10.4 (read-only safe):** `swift test` (Swift 6.4.3,
scratch path outside the repository so the read-only tree was not
modified) — **42 tests executed, 0 failures**. AppModel/ContentView are
`#if canImport(SwiftUI)`-gated out of the Linux test build; M10.3's
unsigned xtool iOS-build claim is recorded in its commit messages and
was **not** re-run in M10.4. No physical-device validation of the
hardened store is claimed anywhere: sideload/backup survival and
real-hardware behaviour remain owner checks (§8).

What M10.3 did **not** change (all still true at `43ffc999`, verified in
source): no once-per-scan latch (§4.2), no per-measurement profile
snapshot or configured-vs-fabricated flag, no `deviceSlot`, no
calculator/decoder stamps, no local+tz+offset capture, no raw
unit/divider retention, no sync-aware deletion (history delete is still
an immediate hard `removeAll`, trash button with no confirmation),
no networking/`URLSession`, no Keychain/credential code (grep-verified
absent across `Sources/` and `Tests/`).

## 2. Decision inventory — Frozen / Recommended / Conditional / Open

### 2.1 Frozen (ADR 0013 Accepted principles + ADR 0014 layers 1 and 3)

- Recuerdos is the system of record for permanent body-composition
  history; the native app is acquisition-only; direct single-event
  ingestion into the monolith; no gateway, no second database, no
  generic framework, no raw-payload archive (U-51 closed).
- Logical event model: one weigh-in = one atomic
  `HealthMeasurementEvent` + exactly one presence-explicit row per v1
  registry metric + exactly one immutable profile-snapshot row.
  Client-UUID identity (audited: persisted `OkOkMeasurement.id`, reused
  verbatim) doubling as the idempotency key; no device
  `origin_event_key` exists.
- Value classes: weight/impedance are direct (client-normalized);
  **every composition value is a frozen client-calculated estimate**
  (`OkOkV2Lib` on the phone) — never scale-reported, never
  server-recalculated. Per-value calculation-location/calculator/decoder
  provenance; comparability buckets (incl. `normalization_version`,
  ADR 0014 D1.5); unknown calculator is its own bucket forever.
- Presence/sentinel matrix **Accepted-evidenced** (ADR 0014 D2.2):
  variant-unsupported > impedance-zero > age ≤ 5 > age 6–17 suppression;
  classification precedes dimensional validation; new clients never
  encode absence as `0`.
- Attribution only via subject-confirmed binding bound to the per-device
  credential (exact slot-label match where produced, else the
  bound-profile assertion — accepted T-21 residual for the audited
  single-profile app); ambiguous events rejected pre-storage, nothing
  stored, no quarantine; no inference from profile/device/weight.
- Ingest HTTP contract (ADR 0014 D4): body-authoritative `eventId`;
  precedence authenticate → strict decode/size → fingerprint-before-state
  → cross-principal conflict → contract gate → attribution → tiered
  validation → insert; fingerprint algorithm (domain-separated SHA-256
  over canonical JSON of the decoded DTO; verbatim decimal strings, so
  `"72.0" ≠ "72.00"`; `clientCreatedAt` excluded; `payload_hash` is the
  fingerprint); minimal ack `{eventId, replayed}`; ambiguous attribution
  ⇒ generic `422 validation_failed`; extensions/minor policy (unknown
  major fails closed; higher minor only inside bounded `extensions`,
  stored `reported_only`, reserved keys reject); credential wire
  (Bearer-only, byte-identical generic `401`, separate seam both ways,
  no-grace rotation); retry taxonomy (success / retryable /
  permanent-park / `401` pause-until-repair-to-same-owner); atomic
  event+values+snapshot+idempotency+audit in one transaction.
- Lifecycle: `owner_deleted`/`manual_deleted` only in v1; absence never
  tombstones (no covered-window authority — deliberate departure from
  Training T-10); tombstoned replay acks `200`, never resurrects.
- Privacy: owner-private on every path, hidden ≡ missing, no household
  aggregate/feed/SSE hint, two-principal gate is a release blocker
  (SECURITY §10.7).

### 2.2 Recommended by this document (requires the named owner pick — not frozen)

| # | Recommendation | Owner pick needed before it may freeze |
|---|---|---|
| R-1 | **Health-specific physical tables** (event / metric-value rows / snapshot / binding / credential / idempotency in the health namespace), not a shared generic event core. Full assessment §6. | U-48 owner pick (shared-core+extension vs health-specific) at implementation kickoff; ADR 0014 D3 proposed the shared form for the *binding* — this recommendation deliberately diverges for the reasons in §6.3 and must be confirmed or overridden explicitly. |
| R-2 | **Wire decimal formatter:** the future client formats each `Float` with Swift's shortest-round-trip description (`String(describing:)` grammar, e.g. `70.0`, `2.69`) — one rule for every `Float`-origin kind; `Int` kinds via integer description. Rationale and the competing JSON-encoder grammar in §4.5. | Native-client design note must confirm the client can stamp this rule on its own build path, then implementation golden vectors are generated *from the client code*, not adopted on faith. |
| R-3 | **Sex-token pair:** `sex_category_reported ∈ {"male","female"}` (derived from `ScaleProfile.isMale`) with `sex_encoding_reported = "bool_isMale_v1"`, both present or both null, no server normalization. | Confirmation at contract freeze (U-47 token pin, ADR 0014 D1.4/D2.5). Any other pair the client stamps instead is equally acceptable provided it is pinned in the registry entry before first stored row. |
| R-4 | **Stamp/presence combination table:** non-reported rows on a *new-contract* event carry `calculation_location=none`, `calculator_id=none`, `decoder_id=okok_parser_ios` when no calculation ran (unsupported, sentinel, age-gated missing); legacy-epoch rows carry `unknown_legacy` per ADR 0014 D1.4. Server validates stamp *vocabulary* for all rows and *consistency with presence* at least for `reported`. | Confirmation at contract freeze (fills the one combo ADR 0014 did not pin — §4.6). |
| R-5 | **First implementation milestone is server-first** against a mock client (§7.3); native prerequisite work runs in parallel in openScale; legacy migration replays last. | Owner scheduling decision only. |

### 2.3 Conditional (ADR 0014 tables — adopted, promotion gated)

The full Conditional-Proposed corpus of [ADR 0014](decisions/0014-health-schema-freeze-resolution.md)
D1–D4 / [DOMAIN_MODEL.md](../DOMAIN_MODEL.md) §5.2 /
[API_CONTRACT.md](../API_CONTRACT.md) §3.6: 11 canonical metric IDs;
UCUM 2.3 unit strings `kg`/`Ohm`/`%`/`kcal`/NULL; integer scales
(×1000 masses/percents/BMR/visceral, ×10 impedance, ×1 metabolic-age)
with `round_half_up` on the exact decimal string at the normalized layer
only; provenance strings `okok`, `none|native_client|recuerdos_server|unknown_legacy`,
`okok_v2lib_ios_port`, `okok_parser_ios`; collapsed UUIDv4-random slot
label + SHA-256 digest; hard-bound table (negatives, percent >100,
fractional metabolic-age, weight-required); timestamp rules (Z-form
instant, verbatim local, IANA/offset `[-43200,+50400]`, DST rules,
NULL-UTC tail ordering); snapshot encodings (integer age, verbatim sex
pair, cm decimal-string height, server-derived metres, required
`profile_config_status`, server-assigned disposition); idempotency
retention indefinite-in-v1 adoption.

Promotion gates (unchanged from ADR 0014 D5): U-38 owner checks (§8) +
pinned formatter/golden vectors (R-2) + sex-token pin (R-3) +
`measuredLocal` grammar pin with the future capture format (§4.2).

### 2.4 Still open (no decision taken anywhere)

U-38 owner checks; U-41 pairing/issuance mechanics, token encoding, and
throttle/body-cap **numbers**; U-42 cap numbers/key convention; U-43
`measuredLocal` grammar; U-45 migration owner confirmation;
U-47 sex tokens (R-3 proposes); U-48 physical DDL (R-1 proposes);
U-49 owner confirmation of the manual-entry deferral; U-50 correction
overlay feature; U-52 working-set sizing/trend definitions/note timing;
U-53 AI consent (U-20-gated); U-54 cross-domain displays; U-55 export
contract (rides U-26); U-56 display-unit snapshot handling; U-57
retention-horizon governance + native background-delivery verification;
U-58 deferred-kind admission. Item-by-item: §3.

## 3. U-38…U-58 reconciliation

`Blocks` uses the milestone's vocabulary: **schema freeze** = ADR 0014
layer 4 + registry promotion (layer 2); **server** = server
implementation milestone; **native client** = openScale implementation
milestone; **release** = acceptance/enablement only. "Closable now?"
means closable from code/documentation evidence available at `43ffc999`
without a device sample or owner answer.

| ID | Existing decision | Available evidence at `43ffc999` | Closable now? Device/owner? | Blocks | Exact action to close |
|---|---|---|---|---|---|
| U-38 | Narrowed, not closed (ADR 0013/0014). Source audit complete for owned code; owner-operated checks remain. | Parser/calculator/composition/BLE sources re-read; **byte-identical to audited `d20dffa`** (§1.2). M10.3 answered the V18 store-durability sub-question *in source* (hardened store, §1.2). Deployed build, real history file, household variant/unit: still no evidence in either repo. | **No.** Requires owner evidence (§8 procedure). No measurement values needed. | Registry promotion + real-device ingestion (layers 2/5). Does **not** block design freeze or mock-client server work. | Owner completes the metadata-only checklist (§8): deployed-build identity, value-free diagnostics (record count/bytes/classification/variant mix), household variant+unit category, profile configured-or-default category, impedance sanity Y/N, sideload/backup survival Y/N/unknown. |
| U-39 (+U-10 remnant) | Conditional-Proposed-frozen: scales/rounding/UCUM pin (ADR 0014 D1.2–D1.3; UCUM lookup closed). Promotion gated on formatter pin + golden vectors. | Scales are decidable arithmetic on decimal strings and need no device. But no client formatter exists: the client's only number-to-text paths today are display `%.1f` formatting and Foundation JSON encoding, whose grammars differ (§4.5, measured). Legacy JSON tokens were re-encoded by migration/save, so verbatim legacy tokens survive only in the on-device legacy backup bytes. | **No — not from existing code.** Needs the formatter *pin* (a design decision, R-2) + vectors generated from client code at implementation. No device sample or measurement values required. | Registry promotion (schema freeze layer 2). Does not block server work against mock vectors. | Native design note pins one formatter rule (R-2 recommends Swift shortest-round-trip); implementation generates golden vectors from that code path, including legacy-token handling (§4.5); owner confirms or overrides R-2. |
| U-40 | Conditional-Proposed-frozen strings: `okok`; `none/native_client/recuerdos_server/unknown_legacy`; `okok_v2lib_ios_port`; `okok_parser_ios` (ADR 0014 D1.4). | Source identity of parser/calculator unchanged since audit (§1.2), so the strings' source basis is unchanged. No stamps exist in records today; deployed-build identity unconfirmed (U-38). One unpinned combo found: stamps for *non-reported* rows on new-contract events (§4.6, R-4). | **No.** Needs deployed-build confirmation (U-38) + R-4 confirmation. No values needed. | Promotion (layer 2); strict stamp-validation table at contract freeze. | Owner confirms deployed build (§8); contract freeze adopts R-4 combo table; registry entry for `okok_v2lib_ios_port` pins source commit `d20dffa` (parser/calculator files identical at `43ffc999`) + vectors. |
| U-41 | Wire/credential contract Conditional-Proposed-frozen (ADR 0014 D4): Bearer-only ingest seam, generic `401`, no-grace rotation. Pairing/issuance mechanics Open. | Requirement-level design complete; zero credential code in either repo. | **No device sample needed;** needs implementation-stage design (pairing proof UX, issuance endpoint, token encoding, throttle/cap numbers) — owner scheduling, not evidence. | Server + native client implementations. | Implementation milestone designs: subject-authenticated issuance in the PWA session, one-time secret presentation, Keychain storage shape on-device, throttle/body-cap constants with boundary tests. |
| U-42 | Conditional-Proposed-frozen policy (ADR 0014 D4): unknown major `422` fail-closed; higher minor only via `extensions` (`reported_only`, reserved keys reject). | Policy decidable without hardware; cap numbers and key-naming convention are implementation constants. No client exists to test against yet. | **Design-closable at contract freeze; numbers remain implementation constants.** No device needed. | Contract freeze (numbers: server implementation). | Contract freeze restates policy in OpenAPI; implementation picks cap numbers + key convention with tests (§7 step 1/4). |
| U-43 | Conditional-Proposed-frozen (ADR 0014 D2.4) except `measuredLocal` grammar. | Current client stores only the processing instant (`Date()`, `.iso8601`, whole-second after store round-trip — §4.2). No local/tz/offset capture exists to pin a grammar against. | **Grammar: No** — pins with the future capture format (native design note). Rest: closable at contract freeze. No sample values needed. | Native client (grammar); server (rest at freeze). | Native design note specifies the capture format (which Foundation date formatter/components the client will emit); contract freeze pins that grammar verbatim. |
| U-44 | Sentinel/presence matrix Accepted-evidenced; hard-bound table Conditional-Proposed-frozen (ADR 0014 D2.1–D2.3). | Matrix re-verified against current sources: `OkOkComposition.compute` guard + `OkOkV2Lib` zero-returns produce exactly the matrix cells (§4.3). One importer nuance: stored legacy `0`s with unknown age cannot be reclassified (§4.3) — already the ADR 0014 rule. | **Matrix: already Accepted.** Hard bounds: closable at promotion with U-38; no sample values needed (synthetic boundary vectors suffice, GV-5/GV-6). | Promotion (bounds). | Promote with U-38/R-2; boundary vectors GV-5/GV-6 become server tests. |
| U-45 | Importer rules frozen (ADR 0014 D2.2 legacy zeros); owner volume/confirmation check Open. Blocks migration only. | M10.3 materially de-risks the *source* side: legacy files now migrate losslessly on-device (UUIDs/values preserved, verified by 28 tests incl. repeated-launch), corrupt files are quarantined never emptied, and a byte-exact legacy backup exists. Still unknown: real history volume/variant mix/corruption state, whether the single-profile history is the subject's to confirm, and deployed-build identity. Legacy numeric *token* text survives only in backup bytes (§4.5). | **No.** Owner metadata + explicit confirmation only (§8); no values. | Migration step only (§7 step 5 tail). Does not block server/native forward ingestion. | Owner §8 checklist + explicit "this single-profile history is mine" confirmation at migration time; importer reads legacy backup tokens verbatim or accepts reconstruction labelling (§4.5). |
| U-46 | Granularity Resolved (single impedance value; no frequency/segment channels — source-verified, unchanged at `43ffc999`). Governance Conditional-Proposed (ADR 0014 D1.6). | Parser produces exactly one `impedanceOhm` per frame; no segment/frequency surface exists. | **Granularity: already resolved.** Governance closable at promotion. No device needed. | Promotion (governance only). | Registry governance adopted with promotion; admission of lib-only formulas (`getScore`, obesity, ideal weight) stays ADR-gated. |
| U-47 | Content Accepted (age/sex/height-cm only; legacy `missing`; fabricated flagged). Encodings Conditional-Proposed-frozen except exact sex tokens (ADR 0014 D2.5). | Content re-verified: profile is exactly `{age:Int, isMale:Bool, heightCm:Float}`. **Blocker found in current code:** configured-vs-fabricated is indistinguishable today (§4.4) — the flag must be *built*, not just encoded. Exact sex tokens nowhere pinned. | **Structure closable now (this document, R-3 proposes tokens); flag + tokens: No** — need native build + owner/client confirmation. No sample values needed; owner answers only configured-vs-default *category* (§8). | Schema freeze (tokens/flag); native client (flag). | Native design note adds the persisted configured flag; contract freeze pins R-3 tokens (or the client's stamped pair); GV-3 gates the flag. |
| U-48 | Semantics Accepted; slot collapse + UUIDv4 label + SHA-256 digest Conditional-Proposed; physical table/digest DDL Open (owner picks, ADR 0014 D3/D5). | Semantics re-verified against current code: no slot exists, C0 MAC parsed then discarded, company-ID high byte is per-frame noise. §6 recommends health-specific tables (R-1) with reasoning; recommendation is not a pick. | **No — owner pick required.** No device sample needed. | Schema freeze (layer 4) only. | Owner confirms/overrides R-1; digest byte form/column type pinned at DDL drafting (implementation), never before the pick. |
| U-49 | Manual-entry deferral past Health v1 Accepted for v1 (ADR 0013 D5); owner confirmation recorded Open in SPEC §3i. | No code evidence can close a scope confirmation. | **No — owner word only.** | Nothing active; manual slice whenever scheduled. | Owner confirms deferral stands (one-line answer; §9). |
| U-50 | Storage rule Accepted (overlay only, never UPDATE reported); feature deferred. | Nothing in either repo implements overlays. | No. Feature gate only. | Nothing active. | Future correction-UX milestone (post-v1). |
| U-51 | **Closed (M10.1.1): no server raw/payload archive in v1.** | Re-verified: M10.3 added on-device backups/quarantine only; nothing server-side; raw frames/MAC still never persisted in `OkOkMeasurement`. | Already closed. | — | — |
| U-52 | Open: PWA working-set sizing, trend definitions, chart-eligible set, event-note timing. | No Health UI/read API exists. v1 chart-eligibility already constrained by ADR 0013 (weight + single-bucket composition; indexes/BMR/impedance detail-only). | Numbers/definitions: implementation-stage owner sign-off; no device needed. | UI milestone (reads/trends); not ingest. | UI milestone picks sizing (finance 200 does not transfer automatically) + trend windows/thresholds with the owner. |
| U-53 | Open, jointly U-20-gated (AI provider/consent). Defaults proposed in ADR 0013 D8. | No AI code. | No. | AI milestone only. | Roadmap 9 + U-20. |
| U-54 | Open, post-v1 (separate-panels principle Accepted). | No cross-domain code; M10.2.1 keeps domains distinct. | No. | Nothing active. | Post-v1 decision after both domains exist. |
| U-55 | Principle Accepted; contract Open, rides U-26 (ADR 0014 D4). | No export endpoint exists (finance export likewise unimplemented). | No. Does not block ingest/read freeze. | Export milestone only. | U-26 export milestone; health export ships only behind SECURITY §8 gate. |
| U-56 | Open (display-unit handling; audited app's kg/lb is display-only). | Current app: `DisplayUnit {kg, lb}` in UserDefaults, default `kg` when unset/invalid — display formatting only (`%.1f`), never a formula input or wire unit. Same unset-vs-explicit ambiguity as profile (§4.4), lower stakes (era provenance only). | Closable in native design note (send raw value when explicitly set, else null). No device needed. | Native client (snapshot field); UI (display preference later). | Native design note specifies set-vs-unset capture; PWA display preference is a separate later UI decision. |
| U-57 | Fingerprint Conditional-Proposed-frozen; indefinite retention Conditional-Proposed; background-delivery verification Open (ADR 0014 D4). | Fingerprint is server-defined — closable at contract freeze with OpenAPI spellings. Native queue does not exist yet, so background behaviour cannot be verified before step 5. | **Fingerprint: closable at freeze.** Retention horizon: owner governance word. Background delivery: **device verification required** at step 8. | Governance (retention); release acceptance (background claim). | Freeze algorithm with OpenAPI; owner confirms indefinite retention adoption; step-8 device runbook verifies no-loss behaviour honestly (never timely-delivery). |
| U-58 | Deferred-kind exclusion Accepted; admission via registry+ADR. No retraction evidenced in audited app. | Re-verified: no retraction signal, no deferred kinds in parser/composition at `43ffc999`; local hard-delete is the only deletion (sync-aware semantics still prerequisite #8, §4.7). | Evidence aspect closable now (absence confirmed in current build); admission stays future-gated. | Nothing active. | Future registry+ADR admission only. |

**Reclassifications made by M10.4** (recorded in SPECIFICATION_REVIEW
§3l): U-38's V18 store-durability sub-question is answered *in source*
by M10.3 (deployed-device survival remains an owner check); U-45's
source-side migration safety is established in code+tests (owner
confirmation remains); U-47 gains a concrete blocker (the
configured flag must be built — today it cannot be encoded because it
is not captured); U-40 gains one unpinned stamp combination (R-4).
**No U-item is closed by M10.4.** U-51 remains the only closed item in
the range; U-46 granularity and U-44's presence matrix were already
Accepted/resolved before M10.4 and are not re-closed here.

## 4. Native payload finalization — `OkOkMeasurement` vs the frozen logical event

### 4.1 Field-by-field mapping

Current persisted record (`OkOkMeasurement`, Codable): `id: UUID`,
`date: Date`, `variant: String`, `companyID: UInt16`, `weightKg: Float`,
`impedanceOhm: Float?`, `composition: OkOkComposition?` (nine optional
fields). Frozen target: the `POST /api/v1/health/measurement-events`
DTO of API_CONTRACT §3.6. "Today?" = producible by the app at
`43ffc999` with **no code change**.

| Source (current app) | Wire/logical target | Transformation | Today? |
|---|---|---|---|
| `id` (persisted UUID, minted at final-frame save) | `eventId` — body-authoritative idempotency key; event PK | **Reused verbatim**, never re-minted (ADR 0013 D4/H-3). Persisted before first upload (M10.3 save-first satisfies the ordering for local history; the outbox must preserve it). | **Yes** |
| `date` (`Date()` at final-frame processing, `.iso8601` JSON) | `measuredInstant` (Z-form RFC 3339), basis `instant_reported` | Encode instant; fractional seconds truncated by store round-trip (§4.2). | **Yes** (second precision) |
| — (nothing stored) | `measuredLocal` + `measuredTimezone` + `measuredOffsetSeconds` | Future capture at finalization (prerequisite #10). Server derivation/status per ADR 0014 D2.4. | **No** — null/unknown until built |
| `variant` (`"OKOK C0"`/`"OKOK V20"`/`"OKOK V11"`/`"OKOK VF0"`, parser raw values) | `device_class_reported` (variant) | Send parser variant raw value verbatim (recommended token set; no normalization invented). Never identity. | **Yes** |
| `companyID: UInt16` | — **excluded from the wire** | Raw `companyID` rejected on ingest (ADR 0013 D3: C0 high byte is per-frame noise; variant is the only device fact). Stored on-device today; must be stripped by the future uploader/importer. | Must strip |
| `weightKg: Float` (client-normalized kg; frame unit/divider already applied/discarded by parser) | `values[weight]`: `reported`, decimal string, unit `kg`, `calculationLocation=none`, `calculatorId=none`, `decoderId=okok_parser_ios` (future) / `unknown_legacy` (legacy epoch) | Format via pinned formatter (R-2, §4.5); server normalizes ×1000 half-up. App 5–400 kg save gate already applied. | Value **yes**; string/stamps **no** |
| `impedanceOhm: Float?` (`nil` V11/VF0; `0.0` possible V20/C0; else Ω `raw/10`) | `values[impedance]`: `unsupported` / `sentinel_missing` / `reported` (unit `Ohm`, ×10) | Client classifies presence at capture using variant+value (§4.3); `nil` from V11/VF0 ⇒ unsupported; `0.0` on V20/C0 ⇒ sentinel; unevidenced zero ⇒ flagged reported. | Value **yes**; presence logic **no** (must be built) |
| `composition.*` (nine `Float?`/`Int?`, phone-calculated by `OkOkV2Lib`) | `values[body_fat_percent … metabolic_age]`: per-metric presence + decimal strings + units (`%`/`kg`/`kcal`/NULL) + `native_client`/`okok_v2lib_ios_port`/`okok_parser_ios` (future) or `unknown_legacy` (legacy epoch) | Client must expand the optional struct into 11 explicit entries incl. non-reported (§4.3); format strings (R-2); **never described as scale-reported** — they are frozen client-calculated outputs. | Values **yes**; expansion/stamps **no** |
| `ScaleProfile` *current* value in UserDefaults (`age`, `isMale`, `heightCm`) + `DisplayUnit` | `profileSnapshot`: frozen per-event copy `{ageYears, sex pair, height text+unit, profileConfigStatus, unitPreferences?, activity?=null, athlete?=null}`; disposition server-assigned | Snapshot at finalization (prerequisite #2) — today's profile at *upload* time must never be backfilled into an old event. Height normalized server-side only. | **No** (§4.4) |
| `OkOkReading.embeddedMAC` (C0 only, bytes 7..<13) | `deviceSlot`: opaque UUIDv4-random label or null | Mint+persist label on-device keyed by MAC locally; MAC itself never leaves device, never digested/uploaded (ADR 0014 D3). Null for variants without embedded MAC and all legacy rows. | **No** (prerequisite #3) |
| — (no stamps anywhere) | per-value `calculatorId`/`decoderId` + event `decoderVersion`/`contractVersion` | Future client stamps immutable build constants at finalization (prerequisite #9); importer assigns legacy-epoch values (§4.6). | **No** |
| — (no networking) | `contractVersion` (`<major>.<minor>`), `clientCreatedAt` hint, `extensions` | Future uploader constructs DTO; `clientCreatedAt` excluded from fingerprint; extensions empty in v1. | **No** |
| save mutated whole history file | capture disposition + atomic single-event upload | Outbox store (prerequisite #5) replaces whole-file history as the upload source; history file remains local display/history until sync-aware deletion ships. | **No** |

### 4.2 Timestamp limitations (confirmed, one new precision fact)

- The only time is the phone-processing instant: `OkOkMeasurement`
  gets `Date()` in `AppModel.handle` **after** scan-stop and the
  5–400 kg gate — i.e. after composition. No scale clock exists; a
  weigh-in while not scanning produces no event.
- **New precision fact from M10.3:** the store's `.iso8601` encoder
  truncates fractional seconds, and verification compares
  round-trip-normalized records (store test:
  `1_700_086_400.5` reloads as `1_700_086_400`). Every persisted
  legacy *and current* instant is therefore whole-second precision.
  The future outbox must decide its persisted-instant precision
  explicitly (capture-and-persist full payload before upload,
  OFFLINE_AND_SYNC §13) instead of inheriting truncation silently.
- Device clock is untrusted: skewed instants store flagged, never
  rewritten (ADR 0014 D2.4). Day attribution for current/legacy rows
  has no recorded tz — household fallback only, labelled; never
  fabricated from the uploader's tz at upload time.
- No once-per-scan latch (still): `handle` stops scanning at the first
  final frame, but a restarted scan on a still-broadcasting scale
  mints a **second** event with a new UUID. Until prerequisite #1
  ships, duplicate weigh-ins are distinct server events (advisory
  possible-duplicate only) — GV-6/§7 step 5 carries this.

### 4.3 Presence expansion (the `nil`-conflation the future client must resolve at capture)

`OkOkComposition.compute` returns `nil` unless `age > 5 && impedance > 0`,
and when non-nil exactly one field can be nil (`metabolicAge`, filtered
outside 10…99). The persisted record therefore conflates causes that the
wire must separate:

| Stored shape | Wire presence (future client, age/variant known at capture) | Legacy importer (age unknown) |
|---|---|---|
| `composition == nil`, `impedanceOhm == nil`, variant V11/VF0 | impedance + all 9 composition: `unsupported` | Variant *is* stored, so same mapping is evidenced. |
| `composition == nil`, `impedanceOhm == 0.0`, variant V20/C0 | impedance `sentinel_missing`; all 9 composition `missing` | Same (variant+zero evidenced). |
| `composition == nil`, `impedanceOhm > 0` | All 9 composition `missing` (age ≤ 5 gate) | Age irrecoverable: cannot distinguish age≤5 from other nil causes → composition `missing` is the only safe mapping; never `unsupported` (channel evidenced by impedance > 0). |
| `composition != nil`, `water/protein/visceral == 0`, `metabolicAge == nil` | water/protein/visceral `sentinel_missing`; metabolic-age `missing`; other five `reported` (age 6–17 cell) | Age unknown: the `0` mechanism is **not evidenced by the record** → retain verbatim as flagged `reported` `"0"` values (ADR 0014 D2.2 legacy rule); metabolic-age nil → `missing`. |
| `composition != nil`, all fields present | All `reported` (age ≥ 18 cell) | All `reported`, `unknown_legacy` provenance. |
| `composition` present but partial (some keys absent — not producible by current `compute`; decoder-compatible legacy/hand-edited files only) | n/a (future client always expands fully) | Present fields `reported`; absent fields `missing` per metric (never inferred `unsupported`). GV-4. |

Missing-key vs explicit-null in legacy JSON both decode to Swift `nil`;
the importer reading decoded structs cannot (and need not) distinguish
them — wire output is identical. `weightKg` is non-optional: a decodable
record always has a reported weight; a record missing `weightKg` fails
decode entirely and the hardened store already refuses it as corrupt
(never an empty history).

### 4.4 Profile snapshot: configured vs fabricated is currently indistinguishable

`ScaleProfile` is exactly `{age: Int, isMale: Bool, heightCm: Float}`
(no DOB, activity, athlete — confirmed). Current behaviour in
`AppModel.init`: decode UserDefaults `"profile"`, **else silently
fabricate `{30, true, 175}`** — and a decode failure takes the same
fallback. The profile card's steppers (age 5…100; height 100…220 cm
step 1, integral) write through the same property, and `saveProfile()`
persists on every set without recording *whether the user ever set it*.
Consequences:

1. A measurement calculated from the fabricated default is
   **byte-identical in inputs** to one calculated from a user who
   manually chose exactly 30/male/175 cm. No encoding rule can recover
   the distinction after the fact — the flag must be captured going
   forward (ADR 0013 D5 prerequisite #2): e.g. persist
   `profileConfigured` when the user edits the profile card, stamped
   into the snapshot at finalization. Until that ships, no event can
   truthfully carry `profile_config_status` — and legacy events carry
   snapshot `missing` regardless (inputs were never persisted).
2. GV-3 (§5) is therefore a **target-wire** vector for the future
   client, explicitly not producible today. Fabricated-default
   estimates, once flaggable, store flagged (never rejected) and stay
   distinguishable in the comparability bucket via snapshot context —
   rejecting them would reject the app's only unset-profile mode
   (ADR 0014 D2.5).
3. Same pattern, lower stakes: `DisplayUnit` defaults to `kg` when the
   UserDefaults value is missing/invalid, indistinguishable from an
   explicit kg choice. `unit_preferences_reported` should be sent
   verbatim only when explicitly set, else null (U-56, native design
   note). Display unit is never a formula input and never a wire unit
   for values (values always travel in canonical client-normalized
   kg/Ω/%/kcal).

Sex encoding: the app's truth is `isMale: Bool`; the calculator consumes
`sex: Int` (`1` male / `0` female, vendor convention in `OkOkV2Lib`).
The snapshot stores a verbatim pair with no server normalization
(ADR 0014 D2.5); R-3 proposes the token pair. Height travels as the
decimal string of `heightCm` with verbatim unit `cm`; metres are
server-derived only.

### 4.5 The formatter pin (why U-39 cannot promote yet) — measured grammars

Two different `Float`→text grammars already exist on the client's code
paths today. Measured in M10.4 with the client's Swift 6.4.3 toolchain
(synthetic values only):

| Value | `String(describing: Float)` | Foundation `JSONEncoder` (persistence) |
|---|---|---|
| `70.0` | `"70.0"` | `"70"` |
| `17.7536` | `"17.7536"` | `"17.7536"` |
| `450.0` | `"450.0"` | `"450"` |
| `2.69` | `"2.69"` | `"2.69"` |

Both are shortest-round-trip for binary32; they differ exactly on
integral values (trailing `.0`). The persistence grammar is what lives
in every `measurements.json` (legacy bare arrays were written by the
pre-hardening encoder; M10.3 re-encodes with the same Foundation number
formatting, sorted keys aside). The wire grammar does not exist yet.
ADR 0014 D1.3 requires **one** pinned rule + golden vectors before
promotion, because the fingerprint is string-based (`"72.0" ≠ "72.00"` ⇒
`409` on resubmit) and normalization must be a pure function of the
delivered string. R-2 recommends `String(describing:)` for the wire
(because it is total, locale-independent, and preserves the `.0` that
makes `Float` origin visible), but the choice is the native design
note's to confirm against its upload code path — either grammar is
*implementable*; what is forbidden is shipping unpinned.

Legacy consequence: an importer that decodes structs loses the original
token text entirely (values survive as binary32, re-formatting is a
reconstruction). An importer that parses the legacy **backup bytes**
(`measurements.legacy.bak`, preserved byte-exact by M10.3) can capture
tokens verbatim (`75`, `70.5`, …). ADR 0014 D1.3 precondition (2)
therefore becomes a concrete importer requirement: capture tokens from
file bytes, or label every legacy `original_value_text` a reconstruction
under `normalization_version` — mixing the two unlabelled is forbidden.
The `.iso8601` whole-second truncation (§4.2) is likewise already baked
into legacy tokens and cannot be recovered.

### 4.6 Provenance epochs and the one unpinned stamp combination

Per-value provenance distinguishes three epochs; conflating them would
fabricate calculator facts:

| Epoch | Direct (weight/impedance) | Composition/index values | Snapshot |
|---|---|---|---|
| **A. Future stamped client** (post-prerequisite-#9; captures stamps at finalization) | `none` / `none` / `okok_parser_ios` (+ event `decoderVersion` build stamp) | `native_client` / `okok_v2lib_ios_port` / `okok_parser_ios` | Captured; `profileConfigStatus` required |
| **B. Legacy replay** (records persisted by pre-stamp builds — i.e. everything in the current history file) | `none` / `none` / `unknown_legacy` | all three `unknown_legacy` (never a guessed `OkOkV2Lib`) | `missing`, all inputs NULL, forever |
| **C. Pre-stamp rows uploaded by a future outbox without capture-time expansion** | — | — | — **Must not exist.** The outbox is built after snapshot/stamp prerequisites (§7), so epoch B is the only legitimate source of `unknown_legacy`. Uploading today's profile as if it were the snapshot of an old event is backfill — forbidden (H-10). |

`calculator_id` has no separate version field: any formula change mints
a new registry ID (ADR 0014 D1.4). `V2` is lineage, not a version. The
registry entry for `okok_v2lib_ios_port` pins source commit `d20dffa`
(parser/calculator files verified identical at `43ffc999`, §1.2) plus
vectors — **after** the deployed-build check confirms the installed app
was built from that source (U-38). Android/iOS divergence (Android
defers V20 composition; iOS applies formulas to any impedance-bearing
variant) makes platform × variant part of method provenance; the
server never adopts Android values for iOS rows.

**Unpinned combination (feeds R-4):** ADR 0014 pins stamps for
`reported` direct/composition rows and for legacy rows, but not for
*non-reported* rows of a new-contract event (e.g. composition
`unsupported` on a V11 weigh-in, where no calculation ran). R-4 proposes
`none`/`none`/`okok_parser_ios` for never-calculated rows (claiming
`native_client` would falsely assert an estimate exists) and asks the
contract freeze to confirm or replace it. Bucket impact is nil
(non-reported rows never enter aggregates), but strict server
validation needs the table pinned before first stored row.

### 4.7 What the future client must still build (ADR 0013 D5 prerequisites, status at `43ffc999`)

| # | Prerequisite | Status |
|---|---|---|
| 1 | Once-per-scan-session latch | **Absent** — scan-stop only (§4.2) |
| 2 | Frozen snapshot at finalization + configured flag | **Absent** (§4.4) |
| 3 | Opaque local `deviceSlot` (MAC on-device only) | **Absent** — MAC parsed, discarded in `OkOkMeasurement` |
| 4 | Corruption-safe versioned persistence | **Done (M10.3)** — §1.2; the release-blocker prerequisite is satisfied in source+tests |
| 5 | Durable outbox, separate store | **Absent** — whole-file JSON history is not an outbox |
| 6 | UUID reuse across retries | **Foundation ready** (persisted UUID + save-first); retry machinery absent until #5 |
| 7 | Ack/retry classification | **Absent** — no networking at all |
| 8 | Sync-aware deletion (pre-upload discard vs post-ack tombstone) | **Absent** — immediate hard delete, no confirmation |
| 9 | Calculator + decoder implementation stamps | **Absent** |
| 10 | Verbatim local + IANA tz + offset capture | **Absent** |
| 11 | Raw weight unit/divider retention at parse | **Absent** (permanent client-normalized labelling assumed; retaining raw originals remains optional future work, never retroactive) |
| — | Pairing + Keychain credential storage | **Absent entirely** |

Ordering constraint from ADR 0013 D5 stands: #4 before any outbox or
migration work (now satisfied), migration replay **last** (§7).

## 5. Synthetic golden vectors

All vectors below are **synthetic wire-level constructions**: invented
decimal strings / IDs / dates, no personal measurements. They pin
*server* behaviour (presence expansion, normalization arithmetic,
outcomes) against the frozen contract. They do **not** pin calculator
output: the server never validates that composition values are
consistent with weight/impedance/profile (it must not recalculate,
H-5) — calculator golden vectors already exist client-side
(`testV2LibMale/Female` in openScale) and the implementation milestone
must additionally generate formatter vectors *from the future client's
code path* (R-2). Field spellings follow API_CONTRACT §3.6 concepts;
OpenAPI spellings land at contract freeze (§7 step 1) and fingerprint
goldens are regenerated then against the first real client payload —
the *arithmetic* expectations below are spelling-independent and
already final.

Normalization rule applied throughout (ADR 0014 D1.3):
`scaled = round_half_up(Decimal(value_string) × scale)` by exact decimal
arithmetic; originals retained verbatim. Verified by exact decimal
computation in M10.4.

### GV-1 — Normal OKOK measurement (future stamped client, C0, all reported)

Synthetic source record: variant `OKOK C0`, impedance > 0, configured
profile age 41 / female / 167 cm. (Values are invented wire decimals,
chosen to exercise rounding — not calculator outputs for that profile.)

```json
{
  "contractVersion": "1.0",
  "eventId": "00000000-0000-4000-8000-0000000000a1",
  "measuredInstant": "2026-01-15T07:30:00Z",
  "measuredLocal": null, "measuredTimezone": null, "measuredOffsetSeconds": null,
  "deviceSlot": "3f2a1b0c-9d8e-4f5a-9b8c-7d6e5f4a3b2c",
  "deviceClassReported": "OKOK C0",
  "profileSnapshot": {
    "ageYears": 41, "sexCategory": "female", "sexEncoding": "bool_isMale_v1",
    "heightValue": "167", "heightUnit": "cm", "profileConfigStatus": "user_configured",
    "unitPreferencesReported": null, "activityLevelReported": null, "athleteModeReported": null
  },
  "values": [
    {"kind": "weight", "presenceStatus": "reported", "value": "82.340", "unit": "kg", "calculationLocation": "none", "calculatorId": "none", "decoderId": "okok_parser_ios"},
    {"kind": "impedance", "presenceStatus": "reported", "value": "512.5", "unit": "Ohm", "calculationLocation": "none", "calculatorId": "none", "decoderId": "okok_parser_ios"},
    {"kind": "body_fat_percent", "presenceStatus": "reported", "value": "21.3750", "unit": "%", "calculationLocation": "native_client", "calculatorId": "okok_v2lib_ios_port", "decoderId": "okok_parser_ios"},
    {"kind": "water_percent", "presenceStatus": "reported", "value": "48.1255", "unit": "%", "calculationLocation": "native_client", "calculatorId": "okok_v2lib_ios_port", "decoderId": "okok_parser_ios"},
    {"kind": "muscle_percent", "presenceStatus": "reported", "value": "33.3333", "unit": "%", "calculationLocation": "native_client", "calculatorId": "okok_v2lib_ios_port", "decoderId": "okok_parser_ios"},
    {"kind": "protein_percent", "presenceStatus": "reported", "value": "18.05", "unit": "%", "calculationLocation": "native_client", "calculatorId": "okok_v2lib_ios_port", "decoderId": "okok_parser_ios"},
    {"kind": "bone_mass", "presenceStatus": "reported", "value": "2.7505", "unit": "kg", "calculationLocation": "native_client", "calculatorId": "okok_v2lib_ios_port", "decoderId": "okok_parser_ios"},
    {"kind": "lean_body_mass", "presenceStatus": "reported", "value": "64.802", "unit": "kg", "calculationLocation": "native_client", "calculatorId": "okok_v2lib_ios_port", "decoderId": "okok_parser_ios"},
    {"kind": "basal_metabolic_rate", "presenceStatus": "reported", "value": "1712.5", "unit": "kcal", "calculationLocation": "native_client", "calculatorId": "okok_v2lib_ios_port", "decoderId": "okok_parser_ios"},
    {"kind": "visceral_fat_index", "presenceStatus": "reported", "value": "7.25", "unit": null, "calculationLocation": "native_client", "calculatorId": "okok_v2lib_ios_port", "decoderId": "okok_parser_ios"},
    {"kind": "metabolic_age", "presenceStatus": "reported", "value": "31", "unit": null, "calculationLocation": "native_client", "calculatorId": "okok_v2lib_ios_port", "decoderId": "okok_parser_ios"}
  ],
  "extensions": {}
}
```

Expected: `201 {"eventId": "…a1", "replayed": false}`; exactly 11 metric
rows + 1 snapshot row (`complete_for_source`; height normalized
server-side to 1670 mm at ×1000); attribution by bound profile (slot
label matches binding digest); normalized scaled values:
weight `82340` g · impedance `5125` (×10) · body_fat `21375` ·
water `48126` (48.1255×1000 = 48125.5 → half-up **48126**) ·
muscle `33333` · protein `18050` · bone `2751` (2750.5 → **2751**) ·
lean `64802` · BMR `1712500` · visceral `7250` · metabolic_age `31`;
originals retained byte-for-byte (`"82.340"`, `"21.3750"`, …);
BMR unit is `kcal`, never rendered `kcal/d`; indexes unit NULL.
Sex-token values are R-3 placeholders pending the U-47 pin.


### GV-2 — Legacy measurement, unknown provenance (epoch B, weight-only V11)

Synthetic legacy stored record (bare-array JSON token grammar):
`{"id":"…b2","date":"2024-01-15T07:30:00Z","variant":"OKOK V11","companyID":4554,"weightKg":75}`
— no `impedanceOhm`, no `composition` keys. Importer-constructed replay
(only after U-45 subject confirmation; `companyID` stripped):

- `eventId` = stored UUID verbatim; `measuredInstant` = stored instant
  (basis `instant_reported`); local/tz/offset null; `deviceSlot` null;
  `deviceClassReported` = `"OKOK V11"`.
- `values[weight]`: `reported`, value `"75"` (verbatim token if captured
  from backup bytes; else labelled reconstruction, §4.5), unit `kg`,
  stamps `none`/`none`/`unknown_legacy` → scaled `75000`.
- `values[impedance]` + all 9 composition kinds: `unsupported`, value
  null, unit null, stamps `unknown_legacy`×3 (legacy-epoch rule).
- `profileSnapshot`: server-assigned disposition `missing`, **all
  inputs NULL** (age/sex/height/config-status) — never backfilled from
  today's profile. `attributionStatus = legacy_single_profile_confirmed`
  only via the subject's explicit confirmation at migration time.
- Expected storage: 1 event + 11 metric rows (1 reported, 10
  unsupported) + 1 snapshot row (`missing`). Degraded bucket forever;
  weight may trend only as a labelled segment (§2.1).

### GV-3 — Calculated with fabricated-default profile (target wire; not producible today)

Constructed exactly like GV-1 except the snapshot:
`{ageYears: 30, sexCategory: "male", sexEncoding: "bool_isMale_v1",
heightValue: "175", heightUnit: "cm", profileConfigStatus:
"app_default_fabricated"}` with composition values reported.
Expected: **accepted and stored flagged** (never rejected — rejecting
would brick the unset-profile mode, ADR 0014 D2.5); snapshot disposition
`complete_for_source` (inputs were supplied; completeness ≠ trust);
detail view must surface "profile was the app default, not configured";
bucket labelling distinguishes it from GV-1 via snapshot context.
**Today this vector cannot be produced:** the current app cannot
distinguish this snapshot from `user_configured` with identical values
(§4.4) — GV-3 exists to gate prerequisite #2, and any pre-flag event
claiming `user_configured` from values alone is a fabrication the
server cannot detect. Legacy events never reach GV-3 (they are GV-2:
snapshot `missing`).

### GV-4 — Missing optional historical fields (partial composition, explicit nulls)

Synthetic legacy record: variant `OKOK C0`, `impedanceOhm: 450`,
`composition: {"bodyFatPercent": 17.5}` only (all other composition keys
absent — decoder-compatible, not producible by current `compute`, §4.3).
Importer mapping:

- `body_fat_percent`: `reported`, `"17.5"`, `%`, `unknown_legacy` stamps
  → scaled `17500`.
- Remaining 8 composition kinds: `missing` (value/unit null) — **not**
  `unsupported` (impedance channel evidenced) and never inferred `0`.
- `impedance`: `reported`, `"450"`, `Ohm` → scaled `4500`;
  `weight`: per stored token.
- A second synthetic record with explicit `"impedanceOhm":null,
  "composition":null` decodes identically in Swift (`nil`/`nil`) and
  must produce the identical wire mapping as absent keys — the importer
  must not (and cannot) distinguish them.
- Sub-case: stored `waterPercent: 0` inside an otherwise-reported
  legacy composition (age unknown) → retained verbatim as flagged
  `reported "0"` (scaled `0`), **not** reclassified `sentinel_missing`
  (mechanism not evidenced by the record, ADR 0014 D2.2). Contrast
  GV-6c, where age *is* evidenced on a new-contract event.

### GV-5 — Unit normalization & decimal rounding (arithmetic table)

| Case | Input string | Rule | Expected |
|---|---|---|---|
| Half-up at quantum | weight `"70.0005"` ×1000 | 70000.5 → half-up | scaled `70001`; original `"70.0005"` retained |
| String identity ≠ numeric identity | `"72.0"` vs `"72.00"` weight | fingerprint is string-based; normalization is numeric | scaled both `72000`, but **different fingerprints** — same `eventId` resent with the other spelling ⇒ `409 idempotency_key_reuse` |
| Percent scale-domain | percent `"0.25"` | means 0.25 %, never auto-converted ×100 | scaled `250`; unit `%` required (fraction unit = kind/unit mismatch `422`) |
| Excess decimals (`Float` kinds) | body_fat `"17.7536"` ×1000 | round at normalized layer only | scaled `17754`; never rejected for precision |
| Impedance quantum | `"512.5"` `Ohm` ×10 | exact vs `raw/10` step | scaled `5125` |
| Index unit | visceral `"7.25"`, reported | canonical unit NULL (never `"unitless"`) | scaled `7250`, unit null; a non-null unit on an index rejects |
| BMR unit | `"1712.5"` | unit `kcal` only | scaled `1712500`; `"kcal/d"` is an unknown/mismatched unit → whole-event reject path for core kinds (tiered, ADR 0014 D4) |
| Integer grammar | metabolic_age `"30.0"` | strict integer grammar | `422` validation_failed, whole event, zero rows |
| Sign/scale domain | any kind `"-1"`; percent `"100.1"` | hard rejects when `reported` | `422`, zero rows |

### GV-6 — Invalid / ambiguous attribution (every row stores zero rows)

| Case | Payload defect | Expected outcome | Stored |
|---|---|---|---|
| 6a | `deviceSlot` present but digest ≠ bound slot (foreign scale) | `422 validation_failed` (generic body, no candidates named); permanent-park class client-side | 0 rows, no idempotency record |
| 6b | Top-level `userId`/`householdId`/`ownerUserId`/`visibility`/`source` present (incl. inside `extensions`, recursively) | `400` malformed (strict decode) | 0 rows |
| 6c | New-contract event, snapshot age 12, `water_percent` sent as `reported "0"` | `422` presence/value mismatch (evidenced sentinel cell must be `sentinel_missing` + null) | 0 rows |
| 6d | `weight` presence ≠ `reported` on a weigh-in | `422` whole-event reject | 0 rows |
| 6e | JSON number `70.5` instead of decimal string `"70.5"` | `422` | 0 rows |
| 6f | `deviceSlot` is a raw MAC (`"0C:11:22:33:44:55"`) or raw `companyID` supplied as device identity | `400` (raw MAC/`companyID` never accepted) | 0 rows |
| 6g | Same `eventId`, different resolved principal (other user's credential) | `409 id_conflict`, generic body (no owner/value data) | 0 new rows |
| 6h | Same `eventId` + principal, fingerprint differs (`"72.0"`→`"72.00"`) | `409 idempotency_key_reuse` | 0 new rows |
| 6i | `contractVersion` unknown major / malformed | `422 unsupported_contract_version` / `400` if missing — ingest nothing either way | 0 rows |
| 6j | Valid payload, credential missing/unknown/revoked/rotated-out | byte-identical generic `401 unauthenticated`; client enters pause-until-repair, queue retained | 0 rows |

Precedence reminder (frozen): authenticate → strict decode/size →
fingerprint-before-state (a tombstoned event's field-identical replay
acks `200 replayed:true` and never resurrects) → cross-principal
conflict → contract gate → attribution → tiered validation → insert.
Rejections write no idempotency record, so a corrected resubmit is a
clean first acceptance.

## 6. Physical schema readiness

### 6.1 The two alternatives

- **Option A (shared core + extension):** a generic integration/event
  core table (shared with Training's future model: household, owner,
  origin/`via`, source account, contract/derivation versions,
  timestamps, lifecycle) plus a 1:1 health extension carrying
  health-specific columns, and metric values either as extension columns
  or a child table. This is the form ADR 0014 D3 *proposed* for the
  binding table; ADR 0014 layer 4 leaves the pick open.
- **Option B (health-specific event model — recommended, R-1):** tables
  in the health namespace mirroring the frozen logical model:
  measurement-event header, one **row per metric value**, one snapshot
  row per event, binding rows, credential rows, idempotency rows.

### 6.2 Assessment

| Criterion | A: shared core + extension | B: health-specific (event + value rows + snapshot) |
|---|---|---|
| Constraints | Health invariants (exactly one row per registry metric, snapshot-always, weight-required, presence↔value consistency) must be enforced across the core/extension split; core columns Training needs (covered-window sync state) are meaningless for Health and vice versa — mismatch surfaces as nullable sprawl or CHECK gymnastics. | Per-row CHECKs on metric values (reported ⇒ original text + unit rules; non-reported ⇒ NULLs; index unit NULL) are local and small; `UNIQUE(event_id, canonical_metric_id)` and `UNIQUE(event_id)` snapshot are one-liners; composite household+owner FKs follow the proven ADR 0010 D3 pattern. Weight-required is transactional (ingest service), as with finance multi-row invariants. |
| Idempotency | Core would need health's `(resolved-user, health.measurement_event.create, eventId)` scope inside a generic key space — operation string becomes load-bearing everywhere; cross-principal UUID conflict detection spans the split. | Health idempotency table keyed exactly as frozen; event PK is the client UUID; fingerprint stored once (`payload_hash`); replay-before-state is a two-index lookup in one transaction. |
| Metric extensibility | New metric = new extension column(s) or child-table row depending on choice — the split invites the column form, which calcifies the registry into DDL. | New metric = registry admission (new `canonical_metric_id`), zero DDL. `reported_only` extensions park as rows without canonical claims. Lib-only formulas enter the same way. |
| Provenance | Per-**value** stamps (calculation location/calculator/decoder) do not fit an event-level core; mixing them upward recreates exactly the conflation ADR 0013 D2 forbids. Buckets needing per-value provenance would join back to a child table anyway. | Per-value rows are the natural home for per-value stamps, presence, original text/unit, scaled value/unit, normalization version. Event header carries only event-level axes. |
| Query performance | Every health read joins core↔extension(↔values); trend queries filter core then pivot extension columns. At household scale (daily weigh-ins, 11 values each) all of this is trivial either way — the cost is complexity, not speed. | One indexed scan per kind: `values(canonical_metric_id, event_id)` joined to events filtered by `owner_user_id` + bucket columns + `measured_at_utc` range. SQLite single-writer (`MaxOpenConns(1)`) is indifferent at this volume; indexes are listed in §6.4 for the DDL milestone to adopt or adapt. |
| Deletion semantics | Tombstone lives on the core; health purge must delete across core+extension+values atomically and decide what a generic core tombstone means for a push source with no window authority (H-13) — a standing invitation to import Training T-10 semantics by accident. | Tombstone + provenance on the health event row only; values/snapshot excluded by the read predicate and retained for idempotency/replay; governed hard purge deletes children-then-event in one transaction. No cross-domain lifecycle coupling. |
| Framework risk | Builds a generic integration core for **one** current consumer (Training is unimplemented, its physical form equally unfrozen) — speculative generality AGENTS.md §10 and ADR 0013 D2 reject ("exactly one evidenced acquisition path"). | No framework. If Training later implements a shared core, health tables can migrate behind the frozen logical model (originals make re-normalization lossless); nothing in B precludes it. |

The single-column variant of B (one event table with 11 typed column
groups, ~70 columns) was also considered and rejected: presence/value
CHECKs multiply per metric, trends pivot columns per kind, registry
admission becomes `ALTER TABLE`, and `reported_only`/unknown metrics
have no home. Rows-per-metric is the frozen logical shape; the physical
schema should not fight it.

### 6.3 Recommendation and honest disagreement note

**Adopt B (R-1).** ADR 0014 D3 proposed shared-core+extension for the
*binding* lifecycle (IntegrationMapping semantics shared with Training).
B reuses those **semantics** (subject-confirmed lifecycle, revocation
cascade, active-only reverse uniqueness) in health-specific tables;
semantics were always the Accepted part — table sharing was the
Conditional proposal. Building the shared table now would freeze
Training's physical form as a side effect of a Health milestone, with
Training's own gates (U-29/V-items) nowhere near closing. If the owner
overrides R-1, §6.2's constraint/provenance costs must be accepted
explicitly in that pick — they do not disappear.

### 6.4 What the DDL milestone must still decide (not frozen here)

Table/column names and types; digest storage form (`BLOB` vs hex `TEXT`
for slot/credential digests — ADR 0014 pins the hash, not the encoding);
timestamp-flag column forms (`time_derivation_status`,
`timestamp_disagreement`, skew flags — storage is a schema requirement
per ADR 0014 D2.4); active-only partial unique indexes for binding
reverse uniqueness incl. NULL-slot handling; whether health idempotency
rows live in a health table or the finance-pattern generic one (must
preserve the frozen `(principal, operation, key)` scope either way);
hard-purge interaction with indefinite idempotency retention (purging
event+idempotency together would let a later replay re-accept — purge
governance must state the choice); migration number (next free Goose
number at implementation time; 00001–00004 exist today) and
backup-before-migrate per DEPLOYMENT_AND_OPERATIONS. **No DDL is frozen
by this document.**


## 7. Implementation sequence

### 7.1 The eight steps and their dependencies

| Step | Content | Depends on | Can proceed independently? |
|---|---|---|---|
| 1. Contract + registry freeze | OpenAPI ingest/read spellings; promote ADR 0014 tables (formatter pin R-2, sex tokens R-3, stamp combos R-4, `measuredLocal` grammar, U-40 strings) | U-38 owner checks (§8) for promotion evidence; native design note for formatter/grammar/flag; owner picks R-1/R-3 | **Partially.** Mock-client vectors (GV-1…GV-6) and server scaffolding may proceed against Conditional tables now (ADR 0014 D5: layers 1+3 may be implemented against a mock client in parallel). *Promotion* (Accepted wording, first stored row) waits for the gates. |
| 2. Physical DDL + migrations | Goose migration(s): health tables per §6, indexes, constraints; migrate-up/down + integrity tests in the ADR 0010 style | Step 1 promotion (strings/scales become stored facts) + U-48 owner pick (R-1) | Drafting may start at the pick; **freezing/writing migrations waits for step 1**. Number taken at implementation time. |
| 3. Device credential issuance + Keychain | Subject-authenticated issuance/revocation endpoints+UX (shown-once secret, digest at rest, no-grace rotation); native Keychain storage + pairing (openScale repo) | Binding semantics (Accepted, ADR 0013 D3); credential/binding tables from step 2; U-41 mechanics design at kickoff | Server issuance UX design ∥ step 2 drafting. Native Keychain code is openScale-repo work gated on the issuance contract shape from this step's design — sequence the *design* first, then both sides build. |
| 4. Server ingestion | `POST /health/measurement-events`: separate Bearer seam, strict decode, fingerprint, frozen precedence, tiered validation, attribution (slot digest match / bound-profile / legacy confirmation path), atomic insert + idempotency + payload-free audit; minimal ack taxonomy | Steps 1–2; credential lookup shape from step 3 | **Yes — against a mock client.** This is the largest server slice and needs no device. Legacy-importer path inside this step stays disabled until step 5's migration gate (U-45). |
| 5. Native durable outbox | Prereqs #1 latch, #2 snapshot+flag, #3 slot, #9 stamps, #10 tz capture, #8 sync-aware deletion — then separate outbox store (queue-before-claim, owner fingerprint per entry, single-flight creation order, backoff/jitter/`Retry-After`, park + `401` pause-until-repair), networking, UUID reuse; epochs per §4.6 | Step 1 pins (formatter/grammar/tokens); step 3 credential contract; step 4 endpoint behaviour (taxonomy already frozen) | **Server ∥ native in parallel** once step 1 pins land (mock client ⇒ real client swap). Within native: capture/stamp/snapshot work lands *before* the outbox; legacy replay migration is the **last** sub-step (U-45 confirmation + hardened store ready). OpenScale changes happen in the openScale repo under its own milestones — Recuerdos M10.4 authorizes none of it beyond this plan. |
| 6. End-to-end sync tests | Mock-client e2e (response-drop after commit, rotation mid-queue, revoked-principal refusal, tombstone replay, wrong-owner queue refusal) → real-client tests against a test deployment; two-principal SECURITY §10.7 suite (differential invariance, hidden≡missing, zero-row rejection canaries, bucket negatives, snapshot non-retroactivity) | Steps 4+5 | Mock half depends on 4 alone; real half on 4+5. The two-principal gate is a **release blocker** for enabling any health endpoint (TESTING_STRATEGY item 15). |
| 7. Weight/composition UI + history | Owner-scoped PWA reads (bounded working set — sizing U-52; finance-200 does not transfer blindly), list/detail with full provenance, single-bucket trends, tombstone/restore session mutation; no PWA writes, no "pending" badge | Step 4 read DTOs (read freeze may lag ingest freeze, ADR 0014 D4); shell/router slice U-66 before first new-domain UI (unchanged M10.2 prerequisite) | Can start against step-4 reads while step 5 native work continues. Manual entry, notes UX, export, SSE, AI: all out of this step (U-49/U-52/U-55/U-53). |
| 8. Real-device acceptance | Owner runbook: deployed-build confirmation, variant/unit confirmation, real weigh-ins (incl. impedance sanity, V11/VF0 behaviour *if* such hardware is ever used — synthetic-only today), sideload survival (7-day free-team expiry is a real constraint to plan around), background-delivery honesty check (no-loss, never timely), legacy migration confirmation (U-45) | Steps 4–7; §8 checklist answers for pre-implementation promotion items | **No.** Blocks *release acceptance and real-device ingestion*, not design or mock-client implementation. Some §8 answers are needed earlier (step 1 promotion) — keep the two tranches separate (§8). |

Strictly sequential spine: **1 → 2 → 4 → 6 → 8** (server truth), with
**3** hanging off 2, **5** hanging off 1+3+4's contract, **7** hanging
off 4. Parallel tracks: native capture prerequisites (5a) ∥ server
steps 2–4 once step-1 pins exist; UI (7) ∥ native outbox (5).

### 7.2 What must not be built early

No migrations before the R-1 pick + promotion (step 2 gate); no native
networking before capture/stamp/snapshot prerequisites (an outbox
uploading unstamped, snapshot-less events would manufacture epoch
confusion §4.6 forbids); no legacy replay before U-45 confirmation (and
never from an unhardened store — M10.3 removed that blocker in source,
the deployed build must actually contain M10.3, which is a §8 answer);
no export/SSE/AI health surface before its own gate (SECURITY §8);
no manual-entry form in v1 (U-49); no Training or Kitchen work folded
into any step above.

### 7.3 Recommended first implementation milestone (R-5)

**M10.5 — Health server promotion slice (Recuerdos):** (a) adopt the
step-1 pins that need no device (R-2 formatter rule *decision*, R-3
tokens, R-4 stamp combos, extensions caps/key convention as constants
with boundary tests) and record promotion honestly — full Accepted
promotion still waits for the §8 owner answers, so M10.5 either runs
after the owner tranche-1 answers land or ships explicitly labelled
Conditional-built-against-mock; (b) Goose DDL per §6 under the owner's
R-1 pick; (c) binding + credential issuance (session-authenticated,
subject-only) and the Bearer ingest seam; (d) the step-4 ingestion
endpoint with GV-1…GV-6 as server tests; (e) minimal owner-scoped reads
(list/detail) sufficient to verify ingestion, plus the two-principal
suite skeleton proving zero-row rejection and differential invariance.
**Explicitly out of M10.5:** native networking/outbox/Keychain
(openScale milestone, parallel), PWA health UI beyond any read-back
needed for verification, legacy migration replay, export/SSE/AI/manual/
notes. Exit: mock-client e2e green, two-principal suite green for the
ingest+read surface shipped, `make check` green — and the honest label
"no real-device ingestion yet; layers 2/5 promotion and step 8 pending".

## 8. Privacy-preserving owner validation procedure (U-38 / U-45)

**Rules:** the owner exports only metadata. Never send: any weight,
impedance, or composition value; any UUID; any exact timestamp; age/sex/
height *values*; MAC addresses; `companyID` payloads/hex; the
`measurements.json` file itself. The agent must not inspect arbitrary
files in the owner's home directory or device backups to "help" — if
the owner chooses to share diagnostics, they share the text below.

Tranche 1 (needed for step-1 promotion; all category/count answers):

| # | Item to report | How (no values exposed) | Why it is needed |
|---|---|---|---|
| O-1 | Deployed app source identity | The git commit the installed IPA was built from (`git rev-parse HEAD` in openScale at build time), or "unknown / built by xtool from commit X" | Pins `okok_v2lib_ios_port`/`okok_parser_ios` registry entries; confirms parser/calculator = audited source (§1.2: identical `d20dffa`→`43ffc999`, so either commit satisfies it for those files — but the *store* differs: pre/post-M10.3 matters for U-45) |
| O-2 | History diagnostics text | In-app *Share diagnostics* (value-free by design and by test: classifications, record counts, byte sizes, schema version, FNV fingerprint only) | Record count/volume, legacy-vs-current format, corrupt/unsupported state — without a single measurement |
| O-3 | Variant mix counts | Counts per variant label (`OKOK C0`/`V20`/`V11`/`VF0`) — derivable from diagnostics/debug screen categories, or owner counts rows carrying a body-fat tile vs weight-only in the history list | Confirms which presence-matrix rows real data exercises; V11/VF0 files need the unsupported mapping |
| O-4 | Household scale variant + unit setting | Variant label + unit category (`kg`/`lb`/`jin`/`st`) as shown on the Debug screen / scale config — category only, **no payload hex, no MAC** | V20 assumed-kg is the live risk (U-38): if the household scale is V20 and ever set to lb, parser kg values are silently wrong (ADR 0013 D2). C0/V11 frames carry unit in-frame |
| O-5 | Profile state category | One word: `configured` (owner deliberately set age/sex/height in the Profile card) or `default` (never touched) — **not the values** | Tells us GV-3 vs configured is the live epoch for existing history; existing rows stay snapshot-`missing` either way |
| O-6 | Impedance sanity | Yes/no: on a normal weigh-in does the app show non-zero composition (body-fat tile present)? | End-to-end electrode/channel sanity without reporting the Ω value |
| O-7 | Install survival | Category: survived reinstall/backup-restore / lost / never tested | Sideload/backup survival (V18 remainder) |

Tranche 2 (at migration time, U-45): the explicit confirmation that the
single-profile history is the subject's own, plus the retain-vs-tombstone
segment choice if a binding is ever remapped (no default invented,
ADR 0014 D3).

Tranche 3 (step 8, real-device acceptance, after the future client
exists): repeat O-1…O-7 against the new build; confirm a test weigh-in
syncs exactly once (server-side count check by the owner in the PWA,
no values compared in chat); force-quit/background honesty check;
response-drop/rotation drills per §7 step 6 runbook. Report pass/fail
categories only.

## 9. Consolidated owner actions still required

1. **§8 tranche-1 answers** (O-1…O-7) — unblocks registry promotion.
2. **R-1 physical-form pick** (health-specific vs shared core + extension) — unblocks DDL freeze. R-1 recommends health-specific (§6.3).
3. **R-3 sex-token confirmation** (or the client's stamped pair) — unblocks snapshot freeze.
4. **R-2 formatter confirmation** via the native design note (the note also pins `measuredLocal` grammar, the configured-flag mechanism, set-vs-unset display-unit capture, stamp combos R-4) — unblocks U-39/U-43 promotion and native step 5.
5. **U-49 confirmation** that manual entry stays deferred past Health v1.
6. **U-57 governance word**: adopt indefinite idempotency retention for health (ADR 0011 D4 pattern).
7. **Scheduling (R-5)**: approve the server-first M10.5 slice (§7.3) and the parallel openScale native milestone series.

No other owner input is needed to start the server-side mock-client
work; items 1–4 gate *promotion and first stored row*, not drafting.

## Appendix A — Evidence map

| Claim in this document | Evidence |
|---|---|
| Recuerdos/openScale HEADs, branches, cleanliness (§1) | `git rev-parse/status/worktree list` at M10.4 start; M10.2.1 commit present |
| Parser/calculator identical `d20dffa`→`43ffc999` (§1.2, §4.6) | `git diff --stat` empty over the four files; M10.3 name-only diff = store/AppModel/ContentView/tests/README |
| M10.3 store behaviour (§1.2, §4.2) | `MeasurementHistoryStore.swift` + `AppModel.swift` + store tests at `43ffc999`; 42/42 `swift test` re-run in M10.4 (scratch path outside repo) |
| Presence matrix, buckets, validation tiers (§4.3) | `OkOkComposition.compute`, `OkOkV2Lib` zero-returns; ADR 0014 D2/D1.5 |
| Snapshot indistinguishability (§4.4) | `AppModel.init` fallback + `saveProfile()`; `ContentView` steppers; no flag field in `ScaleProfile`/`OkOkMeasurement` |
| Formatter grammars (§4.5) | Measured with Swift 6.4.3 in M10.4 (synthetic values): `String(describing:)` vs `JSONEncoder` |
| MAC discarded (§4.1) | `OkOkParser.parseC0` sets `embeddedMAC`; `OkOkMeasurement.init` does not copy it |
| No latch/slot/stamps/networking (§4.7) | `AppModel.handle` (scan-stop only); grep for `URLSession|Keychain|deviceSlot|snapshot` over client sources = absent |
| GV arithmetic (§5) | Exact `Decimal` half-up computation in M10.4 |
| Schema recommendation (§6) | ADR 0014 D5 layer 4 grounds; ADR 0010 D3 composite-FK precedent; migrations 00001–00004 inventory |

## Appendix B — Verification log (M10.4)

- Repository state verified (§1); openScale treated read-only (test
  scratch path outside the tree; status unchanged afterwards).
- openScale `swift test`: **42 executed, 0 failures** (Linux Swift
  6.4.3; SwiftUI-gated AppModel excluded by design; xtool iOS build
  **not** re-run — recorded from M10.3 commit messages only).
- Formatter grammar probe executed (synthetic values, §4.5).
- Golden-vector scaled values computed by exact decimal arithmetic (§5).
- `make docs-check`: run after each committed slice (results in the
  milestone report). No Recuerdos code tests exist for Health and none
  were run or are claimed; no device/scale call was made; no personal
  measurement was inspected, requested, or embedded.



