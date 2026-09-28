# ADR 0006 — Confirmed assistant tools over repository writes

- **Status:** accepted (2026-09-28).
- **Related:** `docs/decisions/0005-ai-chat-view-generation.md`,
  `docs/architecture/finance.md`, `docs/architecture/cross-cutting/state-management.md`.
- **Supersedes nothing.** The assistant's existing guarded read-query path remains
  the default for analytical questions.

## Context

The assistant can answer questions with deterministic planning or model-generated
read-only SQL. It cannot perform actions such as adding a transaction. The finance
and fitness repositories already own the local SQLite write path, derived-data
triggers and sync enqueue. Letting a model write SQL or calling repositories
directly from a screen would bypass those guarantees. Model output is untrusted,
and an accidental or misunderstood financial write must not happen without the
user seeing what will be saved.

## Decision

1. Preserve deterministic planning as the first path. For explicit action requests
   that reach inference, a separate optional text-generation capability may return
   tagged, JSON tool calls. Local models and configured cloud endpoints implement
   that capability; providers without it keep the existing behavior.
2. Tool names and argument schemas are a closed registry validated with Zod.
   Reads may execute immediately. A write tool only prepares a proposal; the
   assistant renders the proposal and performs no write until the user explicitly
   confirms it. Cancellation discards it.
3. Transaction account and category resolution must be unambiguous: match an
   explicitly named account/category exactly, or use a sole account where the
   request omitted it. Missing or ambiguous required matches ask for clarification;
   the assistant never creates a category or silently chooses among accounts.
4. Confirmed writes go through the existing domain repositories. The model never
   receives raw SQL write access, repository access, or authority to supply a user
   id. The authenticated user id is injected by the app. Read tools remain
   user-scoped and bounded.
5. Bound tool turns and tool-call loops. Unknown tools, invalid arguments, and
   failed writes do not execute; the user receives a clear response.

## Consequences

- Tool calling is an optional provider capability and does not replace
  `generateQuery`, the deterministic planner, guarded SQL, or `ViewSpec` rendering.
- Proposed writes require a confirmation interaction and accessible, localized
  preview controls. A confirmed transaction immediately follows the ordinary
  SQLite, trigger and sync-queue path.
- Small local models may fail to produce a valid tool call; invalid output is
  safely declined and can be retried by rephrasing.
- The initial tool registry is deliberately limited to transaction/workout writes
  and bounded finance/workout reads.
