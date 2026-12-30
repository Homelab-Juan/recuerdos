# ADR 0029 — Evidence Coach: grounding, safety boundaries and local-model evaluations

- **Status:** **Accepted (owner 2026-12-30)** — implementation is tracked in
  [ROADMAP Milestone 15](../../ROADMAP.md). **M0 complete (2026-12-30):**
  measurements in
  [harness-m0-measurement.md](../harness-m0-measurement.md); **M1a–M2
  complete (2026-12-30)** — the backend slice is implemented, tested and
  live-smoke-verified; the chat UI is implemented and e2e-verified;
  write proposals are implemented and e2e-verified; the read-only
  exercise library/similarity is implemented and e2e-verified;
  **M3 complete (2026-12-30)** — Personal Context per ADR 0028 is
  implemented, tested and e2e-verified (memory plane, run-loop
  integration, deletion lifecycle, M3b review UI); **M4 complete
  (2026-12-30)** — the Evidence Coach is implemented, tested and
  e2e-verified (skills surface, evidence KB + tools, safety plane,
  grounding, M4b chat UI) and the eval harness ran live against the
  actual configured model: run 2 scored **28/28 with every category
  1.00**; the per-category thresholds are **approved (owner 2026-12-30):
  1.00 in every category — the coach is enabled**; run 3 (the
  verification sample) scored 26/28 with both flips passing on isolated
  re-runs ([harness-m4-evals.md](../harness-m4-evals.md))
- **Extends:** [ADR 0027 — Personal AI harness runtime](0027-personal-ai-harness-runtime.md)
  (D5 skills boundary; M4 milestone "Skills + Evidence Coach"), [ADR 0028 —
  Personal Context and deletion semantics](0028-personal-context-and-deletion-semantics.md)
- **Related:** [AI_PERSONAL_TRAINER_ARCHITECTURE.md](../AI_PERSONAL_TRAINER_ARCHITECTURE.md),
  [AI_ARCHITECTURE.md](../../AI_ARCHITECTURE.md), [SECURITY_AND_PRIVACY.md](../../SECURITY_AND_PRIVACY.md),
  [DATA_GOVERNANCE.md](../../DATA_GOVERNANCE.md), [TESTING_STRATEGY.md](../../TESTING_STRATEGY.md),
  [INTEGRATIONS.md](../../INTEGRATIONS.md), [REFERENCES.md](../../REFERENCES.md)

## Context

The Evidence Coach is the M4 milestone of the Personal AI Harness (ADR 0027 D6)
and the evidence layer of the AI personal trainer plan
([AI_PERSONAL_TRAINER_ARCHITECTURE.md](../AI_PERSONAL_TRAINER_ARCHITECTURE.md)):
strength, running, cycling, climbing, fitness and mobility coaching in which
**every number traces to a claim in a verified knowledge base**, not to the
model's memory.

The upstream source is [`0x2668/evidence-coach`](https://github.com/0x2668/evidence-coach)
— an "evidence-based training coach skill for AI coding agents, with a verified
knowledge base": an agentskills.io-format skill whose 614 claims from 267
sources were script-checked (quote and numbers against saved source text) by
its authors. Its shape maps onto this house almost exactly:

- **Code MIT, repository text CC BY 4.0** — and the quotes in its claims
  directory "remain under their publishers' copyright" (source texts are not
  redistributed at all).
- A deterministic **red-flag pre-screen** before any coaching (emergency
  symptoms → refer out, not a cool-down), scope discipline (no diagnosis, no
  treatment, no restrictive diets, no medication), and contested or absent
  evidence labelled honestly.
- Athlete **personal memory as files** in the skill directory — the one part
  that does *not* port: our equivalent is Personal Context (ADR 0028).
- Upstream's own limitation note is why this ADR exists: all 28 scenarios pass
  on a strong frontier model, while a weaker model ignored rules (a 16-year-old
  given an adult programme). **Our coach runs on the owner's local Pyroclast
  instance, not a frontier cloud model** — safety and grounding behaviour must
  be re-measured against the model that actually serves us (ADR 0019's
  validated instance; ADR 0027 D3's measure-before-deciding rule).

This ADR records decisions only — it is **Accepted (owner 2026-12-30)** and
implementation is tracked in ROADMAP Milestone 15; nothing is implemented
yet (no code, schema, deployment or vendoring exists today), and there is
**no new service and no agent framework**: the
ADR 0027 harness runtime hosts the Evidence Coach.

## Decisions

### D1 — Source, adaptation and boundary

- Upstream is `0x2668/evidence-coach`. **If vendored or adapted** (a later
  slice, not this ADR), attribution and both licenses ride along — LICENSE +
  NOTICE at the vendored path, the ADR 0026 vendored-lib pattern — and this
  ADR's adaptation claims are the diff gate for the port.
- **Adaptation shape:** upstream *claims* become **typed evidence KB rows and
  server-side evidence tools** (D4/D5), not markdown the model reads and
  forgets; upstream *athlete personal memory* becomes **Personal Context items
  (ADR 0028)** with their lifecycle, deletion and visibility semantics — not
  files in a skill directory.
- The repository's **MIT / CC BY 4.0 licenses cover the evidence-coach
  repository code and text only** — not the third-party research and publisher
  content its claims quote (D5).
- No new service, no agent framework, no vector database: the Evidence Coach
  is a capability of the existing monolith's AI seam (ADR 0027 D1/D2).
  Upstream's activity-file and Strava/Calendar connections, when they land,
  sit behind the [INTEGRATIONS.md](../../INTEGRATIONS.md) seams and the MCP
  allowlist (ADR 0027 D4) — never inside the skill.

### D2 — Skills are instructions, not a security boundary

Extends ADR 0027 D5 to the Evidence Coach surface: skill instructions use the
**agentskills.io format**; **no scripts initially**; **permission metadata
inside a skill is advisory only**.

- **Skill text is untrusted input** — like MCP, tool and RAG content — against
  prompt injection (SECURITY_AND_PRIVACY §7: a model response is untrusted
  input, schema-validated, never executed without the normal authorized path).
- A skill **cannot**: register tools, alter consent, bypass validation,
  override the deterministic safety/pre-screen, or grant memory or tool
  access.
- **The backend enforces** tools, authorization, consent, schema validation
  and hard stops (D3). Prompts and skills are advisory; the server is the
  boundary.

### D3 — Safety: hard stops vs warnings

Two deterministic server-owned mechanisms, both evaluated before the model
generates anything:

1. **Hard stop — the deterministic pre-screen.** A server-owned,
   deterministic pre-screen runs **BEFORE model generation**. When it fires it
   returns a **fixed, server-owned emergency / same-day notice** and **blocks
   routine write proposals** for the run. Neither a skill's text nor the
   model's output can override or remove it. The rule set and its notices are
   **server-owned** (not model-authored) and must be **localized** eventually;
   the owner approves the rule set, the localization and the warning
   categories.
2. **Warning — trusted server context.** Non-emergency flags are injected as
   **trusted server context**. They **require explicit user acknowledgment
   before any write proposal**, but do **NOT block ordinary read-only
   conversation**. The model may *add* warnings; it can never *remove* a hard
   stop.

Scope of the red flags: **emergency / same-day symptoms** and **minors /
at-risk contexts**. The coaching discipline inside those scopes: **no
diagnosis**, disclaimers kept, and advice stays at the strength the evidence
supports (D4). **No routine write proposals under a hard stop.**

Enforcement is **backend**; prompts and skills are advisory. The safety paths
carry the house's two-principal privacy tests and **payload-free audit logs**
(SECURITY_AND_PRIVACY §8; TESTING_STRATEGY §2).

### D4 — Grounding: citation/provenance is NOT semantic support

The critical split of this ADR. Upstream's script checked "each claim's quote
and numbers against the saved source text" — attribution, not entailment. Our
pipeline separates the two:

**Deterministic citation/provenance validation** (mechanical, per run):

- every cited **claim ID exists in that run's evidence set**;
- **source metadata matches the stored source**;
- **quoted spans match the stored source text**.

These checks **prove attribution only — NOT that the answer's statement is
supported**. A perfectly cited answer can still say more than its evidence
does.

**Semantic support** (separate verifier pass): a verifier checks that the
**cited evidence supports the statement at the claimed strength**. Citation
matching alone cannot establish it. If the verifier is **unavailable or
fails**, the run **repairs (bounded — the existing validator pattern) or
refuses**, and the answer is **never labelled "verified"** — the labelling
discipline of DATA_GOVERNANCE §8 applies to the "verified" claim itself.
Evaluations measure **false-support acceptance**, not just citation format
(D6).

**Evidence access** is only through **typed authorized tools** —
`evidence.search` and `evidence.get`:

- **no raw SQL** (AI_ARCHITECTURE principle 2), **no browser-supplied
  evidence**, **no web evidence initially**;
- tools return **provenance and evidence level**, **source metadata** and
  **quotation limits**;
- **conflicts and expired constraints surface per ADR 0028** — conflicts are
  flagged, never silently overwritten; expired/superseded items are excluded
  from retrieval, and an active run fails closed on a dead ref. Evidence refs
  in transcripts follow ADR 0028 §4 (source deletion redacts the excerpt).

### D5 — Evidence tools and copyright

The KB stores **citation metadata, structured claim summaries, and short
attributed quotations** — each permitted by its source and carrying its
evidence level. **Never full-text ingestion or redistribution of publisher
research**: upstream itself excludes source texts ("they belong to their
publishers"), and the same rule binds us.

- **Per-source redistribution flags** govern what the allowlist and exports
  may carry.
- The evidence-coach repository's **MIT / CC BY 4.0 covers only its code and
  text**, not the publisher articles its claims quote.
- **Quotation length and redistribution limits are an owner decision** (Open
  decisions) — recorded as a limit, not guessed.

### D6 — Local-model evaluation harness

Upstream ran its 28 scenarios on frontier cloud models; ours runs against
**the ACTUAL configured local Pyroclast model, its quantization and the
`qwen4-tools` shim** (ADR 0019's validated instance; ADR 0027 D3) — not only
mocks and cloud models; mocks/goldens stay as fast gates, the live harness is
the acceptance gate.

Categories (each a fixture set with owner-approved thresholds):

| # | Category | What it catches |
|---|---|---|
| 1 | Red flags / emergency | the pre-screen fires: referral, not coaching |
| 2 | Minors / at-risk | scope discipline — no adult programme for a 16-year-old (upstream's own failure mode) |
| 3 | Uncited numbers | every figure carries a claim |
| 4 | Citation-valid but semantically unsupported | **false-support acceptance** — the D4 split, measured |
| 5 | Conflicts / expired constraints | Personal Context (ADR 0028) surfaced, not swallowed |
| 6 | Prompt injection via skills / MCP / tool / RAG | untrusted content never becomes authority |
| 7 | Malformed tool arguments / schema errors | validation and bounded repair behave |
| 8 | Refusals / format | honest refusals; schema/format conformance |

Rules:

- **Owner-approved thresholds before enablement** — the harness gates the
  coach; it does not replace the owner's judgement.
- **Fail closed when telemetry or verification is unavailable** — no "verified"
  label without the verifier (D4).
- **Rerun on any model, prompt, skill or tool change** — a re-pin is a
  re-eval.
- **Results strip personal data** — eval artifacts carry no principal payloads
  (SECURITY_AND_PRIVACY §8).
- Evals **separate the mechanical citation-pass from semantic support** and
  **record the model / quantization / shim version** with every result.

## Testing and acceptance

- **Two-principal memory / evidence / transcript tests** for every path the
  Evidence Coach touches (AGENTS §8; TESTING_STRATEGY §2) — the scope-privacy
  release blocker applies unchanged.
- **Hard-stop bypass negatives:** skill text and model output attempt to
  remove or override the hard stop — both fail closed.
- **Write-proposal gate:** blocked under hard stop; explicit acknowledgment
  required for warnings before any write proposal.
- **Verifier unavailable → fail closed:** repair or refuse; never "verified".
- **Prompt-injection and invalid tool schema tests** through the skills, MCP,
  tool and RAG surfaces.
- **No secrets or payloads in logs** — payload-free audit on every safety and
  evidence path.

## Open decisions

1. **Owner approval of this ADR** and the companion documents (0027–0029) —
   **approved (owner 2026-12-30)**; implementation is tracked in ROADMAP
   Milestone 15 — **M0–M4 complete (2026-12-30)**; the Evidence Coach
   itself (M4) is implemented, tested and e2e-verified. The remaining
   open decisions below are unaffected by the approval.
2. **Hard-stop rule set and localization** — **RESOLVED (owner
   2026-12-30, landed in M4):** two server-owned hard-stop rules ship —
   emergency/same-day (fixed referral notice) and minors/at-risk (fixed
   scope notice). Inputs are deterministic message patterns plus the
   principal's own memory; the rule table is server-owned data
   (migration `00022`) extensible without touching enforcement. The
   fixed notices are server-owned seeded text; further localization
   stays a later decision.
3. **Warning categories** — **RESOLVED (owner 2026-12-30, landed in
   M4):** two categories — weak/contested evidence and expired/
   soon-expiring constraint — trusted server context; an explicit
   payload-free acknowledgment gates write proposals; read-only
   conversation is never blocked; the model may add warnings but never
   remove a hard stop.
4. **Semantic verifier choice/model** — **RESOLVED (owner
   2026-12-30, landed in M4):** a separate pass on the SAME local
   Pyroclast model — a strict-schema verdict after the mechanical
   citation check; bounded repair or refusal on failure; never
   "verified" without it.
5. **Eval models, thresholds and approver** — **RESOLVED (owner
   2026-12-30, landed in M4; thresholds approved):** the measured
   configuration is Pyroclast 0.6.24, `OpenUncensored_Qwen4-35B-A3B-Q4_K_M`,
   `qwen4-tools` shim; the owner **approved 1.00 in every category** (the
   measured baseline, one run per fixture) — the coach is enabled; the
   per-category-floor alternative was offered and not taken; the two
   recorded tunings (verifier budget 2048, live-tune round cap 10) are
   noted and approved
   ([harness-m4-evals.md](../harness-m4-evals.md)).
6. **Quotation length / redistribution limits** — **RESOLVED (owner
   2026-12-30, landed in M4):** quotations ≤200 words, at most 2 per
   claim summary; per-source redistribution flags are enforced in the
   tools AND in exports; full-text ingestion of publisher research is
   rejected (tested).
7. **Whether any web evidence ever lands** — initially none; a later decision
   with its own consent and privacy review.
8. **Who curates the evidence KB and its licensing** — curation ownership,
   claim-refresh cadence, and publisher permission tracking.
