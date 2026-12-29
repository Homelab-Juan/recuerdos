# ADR 0024 — Offline training working set (U-36): measure before build

## Status

**Proposed — measure before build; no code authorized by this ADR.**
U-36 stays Open until the sizing gate (P5) and the owner's scope choice
land. v1's online-only feedback posture (ADR 0012 D6, Accepted) is
unaffected: this ADR programmes the *optional* offline working set.

Origin: [docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md](../AI_PERSONAL_TRAINER_ARCHITECTURE.md)
§7 Slice 5; [SPECIFICATION_REVIEW.md](../SPECIFICATION_REVIEW.md) U-36;
[OFFLINE_AND_SYNC.md](../../OFFLINE_AND_SYNC.md); AGENTS.md §4/§7
(TanStack DB persistence + `@tanstack/offline-transactions`, separate
multi-tab coordinators, truthful states).

## Context

The PWA's TanStack DB collections are a scoped local working set, not an
authority (AGENTS §2.4). Training v1 ships online-only: reads and
feedback assume connectivity. U-36 asks whether the training working
set is sized for browser SQLite persistence with an offline outbox —
detail-on-demand vs nested — and Slice 5 programmes that decision rather
than pre-empting it.

**Measured evidence (2026-12-29):** the owner's GM2 verification dumps
(sibling agent's `speediance-verify` directory) put seven session detail
payloads at ≈ 430 KB total (≈ 61 KB average per session) and the exercise
library dumps at ≈ 268 KB across two device types. The whole training
working set is **≪ 1 MB** — years of history stay small at this scale.
Detail-on-demand vs nested is a non-issue at this magnitude; the binding
constraints are browser storage quota (iOS Safari) and multi-tab
coordination, not payload size.

## Proposal

- **P1. Persisted training collections.** Session/plan collections get
  TanStack DB browser SQLite persistence (stable collection IDs + schema
  version), scoped to the authenticated user; account switching never
  replays one user's rows or pending writes under another's session
  (AGENTS §6).
- **P2. Durable outbox for mutations.** Annotations, plan feedback and
  plan confirm/edit go through `@tanstack/offline-transactions` with
  stable idempotency keys; the backend stores the idempotency result
  atomically (the Slice-4 `ai_idempotency` pattern extends to training
  mutations). Truthful states only: saved locally / pending sync /
  synchronized / conflict / failed / offline storage unavailable — a
  write is durable only after the outbox acknowledges persistence.
- **P3. Retry classification.** Transient errors retry; validation,
  authorization and semantic conflicts are non-retriable until the user
  resolves them (AGENTS §7).
- **P4. Test bar (AGENTS §8).** Reload/restart, repeated delivery,
  multi-tab, stale edits, queue replay, and a server that applies a
  request but drops the response — all required before the working set
  is claimed offline-capable.
- **P5. Sizing gate.** Re-measure against the owner's live DB (the
  2026-12-29 estimate is from verification dumps, not the live store)
  and record the iOS Safari storage quota as the binding constraint
  before building.

## Owner decision points (open)

| Item | What closure needs |
|---|---|
| Working-set scope | Which collections persist: sessions (read-mostly), plans (writable), insights, health? |
| Conflict policy | Annotations under a revision guard (the plan pattern); feedback is append-only (no conflict) |
| Offline reads | Whether stale-while-offline reads are truthful enough for the training UI, or reads stay online-only |

## Non-decisions

- U-36 stays **Open** until P5's measurement + the owner's scope choice
  land; this ADR authorizes no migration, collection or outbox yet.
- The online-only v1 posture (ADR 0012 D6) is unchanged either way —
  the working set is an enhancement, not a v1 gate.

## Consequences

- **Positive:** the measured ≪ 1 MB working set makes the offline
  programme cheap *if* the owner wants it; the outbox/idempotency
  patterns already exist (finance, Slice-4 plans) to reuse.
- **Negative:** two separate multi-tab coordinators (collection
  persistence vs outbox) must both be tested — the AGENTS §4 warning
  stands until proven otherwise.
- **Risks:** Safari storage eviction under quota pressure; account
  switching mid-queue; an offline claim that outruns the outbox ack.

## Alternatives considered

- **Build the working set now (Slice 5):** rejected — the owner's scope
  choice and the live-store measurement are cheap inputs that could
  shrink the set (e.g. sessions read-only, feedback-only outbox).
- **Nested detail fetch (no persistence):** rejected as the default —
  at ≪ 1 MB the nested shape fits, but the offline *mutations* (the
  actual U-36 question) still need the outbox; persistence choice
  follows the owner's scope decision, not the other way round.