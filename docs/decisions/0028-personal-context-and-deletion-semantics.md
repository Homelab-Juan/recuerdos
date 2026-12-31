# ADR 0028 — Personal Context, memory persistence and deletion semantics

- **Status:** **Accepted (owner 2026-12-30)** — implementation is tracked in
  [ROADMAP Milestone 15](../../ROADMAP.md). **M0 complete (2026-12-30):**
  measurements in
  [harness-m0-measurement.md](../harness-m0-measurement.md); **M1a–M2
  complete (2026-12-30)** — the backend slice is implemented, tested and
  live-smoke-verified; the chat UI is implemented and e2e-verified;
  write proposals are implemented and e2e-verified; the read-only
  exercise library/similarity is implemented and e2e-verified;
  **M3 complete (2026-12-30)** — Personal Context is implemented, tested
  and e2e-verified (memory plane, run-loop integration, deletion
  lifecycle, M3b review UI); the open decisions below are recorded as
  documented defaults and stay open
- **Related:** [DATA_GOVERNANCE.md](../../DATA_GOVERNANCE.md),
  [SECURITY_AND_PRIVACY.md](../../SECURITY_AND_PRIVACY.md),
  [DOMAIN_MODEL.md](../../DOMAIN_MODEL.md),
  [AI_ARCHITECTURE.md](../../AI_ARCHITECTURE.md),
  [TESTING_STRATEGY.md](../../TESTING_STRATEGY.md),
  [API_CONTRACT.md](../../API_CONTRACT.md),
  [AI_PERSONAL_TRAINER_ARCHITECTURE.md](../AI_PERSONAL_TRAINER_ARCHITECTURE.md),
  [ADR 0027 — Personal AI harness runtime](0027-personal-ai-harness-runtime.md),
  [ADR 0029 — Evidence coach safety and evals](0029-evidence-coach-safety-and-evals.md),
  [ADR 0032 — Persistent multi-conversation harness and compaction](0032-persistent-multi-conversation-and-compaction.md)

## Context

The personal-AI program (ADR 0027, the personal-trainer architecture) gives
the AI a working memory over time: what the user has stated, what the AI has
inferred, what is being tracked, and what must be respected on every future
run. That working memory is *personal context* — and it is the first class of
Recuerdos data whose lifecycle is **propagation-heavy**: it is read into runs,
copied into snapshots and transcripts, referenced by summaries and proposals,
and must be deletable without lying about what remains after deletion.

The house has deletion precedents to honour: DATA_GOVERNANCE §5 (tombstone
first, honest backup-resurrection disclosure), the training/health deletion
kinds that are never conflated, and the SECURITY payload-free audit rule.
Personal Context needs the same discipline applied to a store that is *not*
a domain ledger: no balances to recompute, but a much richer copy topology
(snapshots, FTS indexes, summaries, pending proposals, transcripts).

This ADR decides what Personal Context is, where it persists, exactly what
deletion/edit/supersession means for each copy kind, what the Litestream
guarantee honestly promises, and what an active run owes when its refs change
mid-flight. It is **Accepted (owner 2026-12-30)**: implementation is tracked
in ROADMAP Milestone 15. **M3 implemented (2026-12-30)** — the memory
plane (migration `00020`), the run-loop integration, the deletion
lifecycle and the M3b review UI exist, are tested and e2e-verified; the
open decisions below remain open (documented defaults, not owner
approvals).

## Decisions

### 1. Personal Context

**1.1 What it is.** Personal Context is **user-scoped context — not canonical
domain data**. It never duplicates or overrides the finance, health, training
ledgers or measurements; those remain authoritative (DOMAIN_MODEL). Context
items reference them and sit beside them.

**1.2 Kinds.** Closed set:

`profile | preference | fact | goal | rule | constraint | habit`

Explicit structured fields:

- **Constraint** — target, mode (`avoid | limit | require`), optional
  quantity/unit, domain/entity scope, validity.
- **Habit** — behaviour, cadence/frequency + period, optional trigger/
  context, validity.
- **All kinds carry** the common fields: statement, domain scope
  (`finance | health | training | general` + optional entity/domain refs),
  validity (`valid_from`/`valid_until`, `recorded_at`), and revision fields.

**1.3 Immutability and revision.** Items are **immutable revisions** linked by
`supersedes`/`superseded_by` and grouped by a topic key. Conflicts are
**flagged, not silently overwritten** — two live statements about one topic
surface as a conflict for review.

**1.4 Origin and provenance.** Origin is **immutable**: `user_declared |
ai_inferred`, stamped by the backend route — never supplied by the model.
Provenance on every item: source kind, author, recording time, originating
run/message/tool/evidence refs, timestamps.

**1.5 Confidence.** Confidence applies **only to inferred items**.
User-declared items are asserted, not confidence-scored. AI **cannot raise
confidence** when proposing updates — the user's confirmation is the only
thing that changes asserted status.

**1.6 Visibility.** `private | shared` is **server-derived** from persisted
ownership and access policy (never caller-supplied): private is owner-only;
shared carries household membership with attribution. Inferred items **default
to private**; AI cannot change visibility. **Precedence:** inferred items
cannot supersede, override or alter the visibility of user-declared items
without explicit user review. User confirmation creates a **new user-declared
revision linked to the inferred source** (provenance preserved; origin flips
via a new revision, never by mutation).

**1.7 Retrieval.** Two paths:

- An **always-injected bounded deterministic block** of active/valid/pinned
  items, respecting consent labels and scopes.
- A typed **`memory.search` tool** with authorization and a **SQL prefilter
  before ranking/limit** (the prefilter scopes by principal/visibility/
  validity; ranking narrows within it).

Excluded from both: pending, rejected, superseded, deleted, expired and
conflicting items. The retrieval surface **never accepts model-supplied
principal/owner/household/visibility** — it derives them from the session
principal. Secrets/credentials and full financial or health payloads are
rejected; retrieval is audited **payload-free**.

**1.8 Egress and tools.** External egress (external AI provider) gets memory
only with **explicit scope labels and consented items**. MCP/third-party tools
and RAG **never get memory** unless explicitly selected/permitted. There is
**no automatic memory creation from tool/RAG output** — AI proposals from any
surface are **pending review**.

**1.9 Pending proposals.** Approval/rejection UI/API over the proposal queue;
the inferred label is visible to both model and user; two-principal tests
cover the approval paths (TESTING_STRATEGY).

### 2. Persistence

- Personal Context lands in **SQLite inside the existing monolith** — no new
  store, no new service (invariant 2).
- **FTS5 initially.** `modernc.org/sqlite` v1.64.0 compiles FTS5 (no FTS3/4);
  full-text search over context documents is the v1 retrieval index.
- `modernc.org/sqlite/vec` remains **unimported**: vector embeddings/search
  are **not approved** and need a separate decision (embeddings provider,
  model choice, refresh semantics).
- Milestones: Personal Context memory lands **M3** (complete
  2026-12-30); FTS5 documents land **M5** (complete 2026-12-30 — the
  conversation + evidence corpora, migration `00025`; `evidence.search`
  on FTS5; the recall surfaces are in-run tools, no HTTP route). There
  is **no embeddings provider** in the picture (Pyroclast has
  no `/v1/embeddings`).

### 3. Deletion semantics

Three distinct operations, never conflated (DATA_GOVERNANCE §5 precedent):

| Operation | Purges | Retains / survives |
|---|---|---|
| **Memory deletion** | The item, **all revisions and text**; its FTS rows; only a **non-content deletion marker** remains, for propagation | Snapshots containing its refs **fail closed**; dependency-linked summaries/derivatives/pending proposals are invalidated. User may delete memory **without deleting the conversation** |
| **Conversation deletion** | Messages, run event payloads, tool-result payloads, conversation-derived summaries | **Payload-free audit metadata** survives; pending AI proposals originating **solely** from that conversation are discarded; active **user-confirmed memory survives** with dangling message provenance detached/redacted |
| **Edit/supersession** | Nothing purged immediately | Immutable **new revision**; the old revision is **immediately excluded** from injection/retrieval; derivatives from the old revision are invalidated/rebuilt; old revision text remains **only if the owner permits history visibility**, otherwise purged |

### 4. Copied personal data

Every copy kind gets its own deletion rule:

- **Context snapshots** store **ordered refs + hashes, never memory text**;
  they are short-lived and **cannot replay into a later run**.
- **Tool results referencing canonical data** store the **canonical ref + a
  bounded display excerpt**; each excerpt carries its source ref. Deletion or
  supersession of the source **redacts the excerpt before future conversation
  reopen / SSE replay**.
- **Transcript messages are personal data.** Assistant messages and
  structured excerpts generated from linked sources record their source refs;
  when a source is deleted/superseded, the linked generated content is
  **excluded from future model context** and **purged or replaced with an
  invalidation placeholder**.
- **User-authored message text** is conversation content: removed by
  message/conversation deletion, **not automatically by memory deletion**.
- **Honest limitation:** unlinked semantic paraphrases in free text **cannot
  be reliably detected**. A reply that restates a memory in the user's own
  words without a recorded source ref keeps its text; we document this rather
  than overstate coverage.
- **Invariant:** no derived copy, summary, index or snapshot may keep
  deleted/superseded content accessible **through normal reads**.

### 5. Active-run invalidation

An active run revalidates its refs against current **authorization, existence,
validity and supersession** before **every model call, every tool call and the
final commit**.

- A deleted/superseded/now-unauthorized ref **fails the run closed** with an
  explicit invalidation reason — the run **never silently switches** to a new
  revision mid-flight.
- Uncommitted output is **discarded**; already-streamed tokens are **marked
  retracted in the UI and not committed**; pending proposals from the run
  become **stale**. Retry starts a **new run against current state**.
- Deletion/supersession **propagates immediately** to pending proposals,
  summaries, FTS and snapshot resolution.

### 6. Litestream guarantee

Stated exactly, because backups are the honest weak point (DATA_GOVERNANCE
§5):

- Application deletion is **immediate in the primary DB and normal reads** —
  it is **NOT selective erasure from backups**.
- Litestream continuously replicates WAL/snapshots; replicas retain
  **historical states for configured retention**. There is no record-level
  purge; a **point-in-time restore within retention can resurrect deleted
  data**; object-storage versioning/lifecycle may extend that window.
- The documented guarantee is: **"removed from live state immediately;
  remains in backup history until retention expires and may reappear after
  restore within that window."**
- Immediate backup erasure would require shortening retention or wiping older
  recovery points; a stronger guarantee needs a **separate approved
  deletion-journal / restore-reconciliation design** — not this ADR.
- SQLite may retain deleted bytes in **free pages / WAL** until secure
  delete / checkpoint / vacuum — the **physical-purge policy is separate**
  from backup retention.
- This limitation is **stated in the UI and docs wherever deletion is
  offered**.

## Open decisions

- Litestream **retention/resurrection window** + restore reconciliation or a
  deletion ledger; SQLite **physical-purge policy** (secure delete,
  checkpoint/vacuum cadence).
- **Retention** for run/tool excerpts, context snapshots and the payload-free
  audit rows.
- **Superseded memory history visibility**: when old revision text is kept,
  who may see it and for how long.
- **Shared memory edit/delete rights**: can a household member delete or edit
  a shared item, or only the owner?
- **Inferred default visibility/review**: confirm private-by-default and the
  review UX for promoting inferred items.
- **Confidence representation**: scale/label shape for inferred items, and
  how it renders in UI and exports.
- Whether **any memory may be copied into later conversation context**
  (the snapshot-ref-only rule of §4 may already forbid free reuse).
- **Approval of this ADR** and the companion documents — **approved
  (owner 2026-12-30)**; implementation is tracked in ROADMAP Milestone 15.
  **M3 implemented (2026-12-30)** the memory plane, run-loop
  integration, deletion lifecycle and review UI; the remaining open
  decisions above are unaffected by the approval and by the defaults
  below.

### M3 documented defaults (2026-12-30 — implementation decisions, NOT owner approvals; the open list above stays open)

M3 resolved each open question with a minimal, honestly-disclosed
default so the milestone could ship as a vertical slice. Each is recorded
here; an owner confirmation may later promote or reverse any of them:

1. **Shared memory edit/delete rights** → **owner-only mutation**:
   household members SEE shared items (with owner attribution) but only
   the owner mutates, revises or deletes them. The open question stays
   open; the UI offers no cross-member actions.
2. **Superseded-history visibility** → the **purge branch** of §3's
   edit/supersession row: the old revision's text is purged immediately
   and excluded from injection/retrieval (the marker + supersession
   links remain). The history-visibility branch stays open.
3. **Retention windows + physical-purge policy** → **deferred** (§6):
   no retention clocks, no vacuum/secure-delete cadence yet; the EXACT
   Litestream disclosure ("removed from live state immediately; remains
   in backup history until retention expires and may reappear after
   restore within that window.") is asserted wherever deletion is
   offered (openapi, UI copy, e2e).
4. **Confidence representation** → **provisional discrete ordinal
   labels** (`low | medium | high`) on **inferred items only**;
   user-declared items are asserted and never confidence-scored; the AI
   cannot raise confidence; approval never inherits the inferred
   confidence into the new `user_declared` revision. The shape is
   provisional until the owner confirms rendering/exports.
5. **Memory copied into later conversation context** → **moot**: §4
   already pins snapshots to ordered refs + hashes, never text, so no
   free reuse exists to decide; the rule stands as written.
6. **"pinned" items (§1.7)** → **minimal honest reading**: the
   injected block is the active/valid set (bounded, deterministic
   order); there is **no pin flag** in the schema. A future pin control
   would be an additive revision-field decision, not an M3 gap.
7. **Memory producer surface** → recorded as the implementation's
   decision under pinned invariants: models never mutate memory
   directly; an AI-captured item lands **pending `ai_inferred`** through
   the `capture_memory` proposal seam; approval creates a NEW
   `user_declared` live revision linked to the inferred source (origin
   flips via a new revision only); the pending queue IS the §1.9
   approval surface (the memory list itself); user-declared items may
   also exist from the direct `POST /ai/memory` path.
8. **Retrieval bounds** → the injected block is bounded by the curated
   constant **`MemoryBlockLimit` = 10** in **deterministic order**
   (`user_declared` first, `recorded_at` DESC, `id` ASC); the block
   rides as a system-role message before the transcript, behind the
   egress rule (local provider classes get it; external/unknown classes
   get nothing — fail closed until U-20's labelled consent);
   `memory.search` runs for every provider class (the model's explicit
   selection).

---

## Addendum (2026-12-31) — Compaction summaries and derived checkpoints (ADR 0032 D5)

[ADR 0032](0032-persistent-multi-conversation-and-compaction.md) introduces
conversation compaction: versioned, immutable, conversation-scoped **summary
checkpoints** with entry-level provenance (migration `00032`,
`server/internal/ai/compaction_store.go`). They are a new copy kind under
this ADR's deletion discipline. The rules below extend §3–§6 to the
compaction plane; no decision above is rewritten.

**A.1 Versioned entry-level provenance.** Each summary entry carries its OWN
exact provenance refs — kinds `message | tool_result | evidence | memory |
record`, each with an id (plus a content hash where the source has one) —
never one global reference list. Refs must resolve to sources actually
presented to the summarizer; unknown or invented refs reject the checkpoint.
Incremental provenance resolves back to original sources, so a descendant
checkpoint never hides a dead reference. (`record` refs are
shape-validated inside the AI plane; their deep existence check is owned by
the runtime's revalidation.)

**A.2 Precise redaction only when safe; conservative invalidation otherwise.**
On source deletion/supersession, an affected entry is precisely redacted only
when **every** ref of **every** affected entry no longer resolves **and** no
live descendant checkpoint carries the same entry id — the redacted entry
keeps its row + provenance (the record) and its text is purged, while the
checkpoint stays active for its other entries. The default is the
conservative branch: invalidate the ENTIRE checkpoint **and all descendants**,
purging derived payload text immediately (checkpoint summary → `{}`, entry
text → empty with the redacted marker; token counts are accounting metadata
and survive). An invalidated checkpoint keeps its marker row, never returns
active, and the active head is cleared when the head's checkpoint is among
the invalidated set.

**A.3 Source deletion/supersession propagation.** One kind-agnostic walker
applies the A.2 rules to every citing checkpoint, inside the caller's
transaction after the source's marker is stamped. Wired triggers today:
message redaction (`RedactMessage`) and the memory decisions —
approve/revise/reject/delete (the `memory_decisions.go` hooks, plus the
standalone `InvalidateMemorySource`); tool-result, evidence and record refs
are resolved by the same resolver wherever their planes signal a
deletion/supersession. This is §5's propagation rule applied to summaries —
**Personal Context deletion cannot be bypassed through a summary**. A source
that still resolves propagates nothing (the walk is a no-op).

**A.4 Active-run revalidation.** §5's obligation extends to compaction refs:
an active run revalidates its checkpoint references before **every model
call and the final commit**. Invalidation retracts uncommitted output or
fails the run closed; a stale summary is never silently swapped mid-run.

**A.5 Conversation deletion.** Checkpoint content and lineage/head rows are
removed in the SAME complete deletion transaction as transcript messages,
run-event payloads, tool-result payloads, FTS rows and pending proposals:
the head never outlives its conversation.

**A.6 Summary status — three pinned rules.**

1. Summaries are **never promoted into Personal Context** — compaction
   creates no new memory-plane authority.
2. Summaries are **not FTS-indexed** — FTS5 over the immutable transcript
   remains the mechanism for recovering historical detail.
3. Summaries are **untrusted derived data** — delimited, never overriding
   user instructions, server-owned safety rules, authorization,
   deterministic facts or authoritative domain records; summarization never
   calls tools.

**A.7 Litestream.** §6's exact limitation applies unchanged to the
compaction plane: purged summary text is removed from live state
immediately, but a restore within backup retention can resurrect it
(DEPLOYMENT_AND_OPERATIONS §4 states the 0.5.20 bound: no retention config
key, no explicit window claimed).
