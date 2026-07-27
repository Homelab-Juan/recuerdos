# Bootstrap: Local Model Driver Layer (On-Device AI for Recuerdos/Bitácora)

## Context for the agent

This document scopes a new abstraction layer for on-device AI inference in the
Recuerdos/Bitácora app. The immediate use case is **receipt OCR → structured
JSON** for the finance domain, but the interface must also support a **future
local chatbot** without requiring a redesign. This mirrors the existing
`SyncProvider` abstraction pattern already used in this codebase (see
`wa-sqlite-async.ts` for the precedent of a platform-specific driver behind a
common interface).

**Do not treat this as a green-field feature.** Before writing any code:
1. Locate the existing `SyncProvider` interface/implementation and read it in
   full — the new `LocalModelDriver` interface should follow the same
   structural conventions (naming, file layout, error handling style,
   dependency injection pattern).
2. Locate the finance domain schema (Drizzle tables for transactions/expenses)
   to confirm field names the extraction output must map to.
3. Confirm whether Zod is already a dependency; if not, it needs to be added
   (single new dependency, no other SDK).

## Goals

- Define a single `LocalModelDriver` interface with multiple interchangeable
  backend implementations (llama.rn now, Apple Foundation Models and Gemini
  Nano later).
- Support two capability modes from day one, even if only one is implemented
  now:
  - **Structured extraction** (image or text in → typed JSON out, validated
    with Zod) — for receipt OCR.
  - **Chat** (message history in → text out, streaming or not) — stubbed now,
    implemented later for the in-app assistant.
- No dependency on the Vercel AI SDK or any other multi-provider SDK. Zod is
  the only new external dependency, used purely for schema validation, not as
  a framework.
- Runtime backend selection with graceful fallback (mirrors the `SyncProvider`
  resolver pattern): prefer a native platform backend if available and
  capable, otherwise fall back to `llama.rn`.

## Interface design (starting point — adjust to match existing conventions)

```typescript
// src/services/localModel/types.ts

export interface DriverCapabilities {
  vision: boolean;
  streaming: boolean;
  contextWindowTokens: number;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LocalModelDriver {
  readonly id: string; // e.g. 'llama-rn', 'apple-foundation', 'gemini-nano'

  isAvailable(): Promise<boolean>;
  capabilities(): DriverCapabilities;

  extractStructured<T>(
    input: { imageUri?: string; text?: string },
    schema: import('zod').ZodSchema<T>
  ): Promise<T>;

  // Stub for now — throw NotImplementedError in llama.rn driver until
  // the chat feature is scoped. Interface exists so the resolver and
  // call sites don't need to change later.
  chat(
    messages: ChatMessage[],
    options?: { stream?: boolean }
  ): AsyncIterable<string> | Promise<string>;
}
```

```typescript
// src/services/localModel/resolver.ts

// Mirrors the SyncProvider resolver pattern. Platform.OS check first,
// availability check second, fallback to llama.rn always last.
export async function getLocalModelDriver(): Promise<LocalModelDriver> {
  // if iOS and AppleFoundationDriver.isAvailable() -> return it
  // if Android and GeminiNanoDriver.isAvailable() -> return it
  // else return LlamaRnDriver (always available, ships in the app bundle)
}
```

## Implementation order

1. **Define `ReceiptExtraction` Zod schema** in the finance domain module —
   this is the contract every driver must satisfy regardless of backend.
   Fields should map directly to existing Drizzle transaction/expense table
   columns (confirm exact field names before writing the schema — do not
   guess). Include at minimum: merchant name, total amount, currency, date,
   line items (optional/best-effort), confidence/raw-text fallback field for
   cases where extraction is partial.

2. **Implement `LlamaRnDriver`** wrapping Qwen3-VL-2B-Instruct via llama.rn
   (already evaluated previously in this project for receipt scanning with
   Cloudflare R2 + on-device VLM — reuse that prior research/config rather
   than re-selecting a model).
   - `extractStructured` builds a prompt instructing the model to return only
     JSON matching the schema, parses the response, validates with
     `schema.parse()`, throws a typed error on validation failure (do not
     silently coerce).
   - `chat` can throw `NotImplementedError` for now — do not implement
     conversational memory/RAG in this pass, that's a separate future task.

3. **Stub `AppleFoundationDriver` and `GeminiNanoDriver`** with
   `isAvailable()` returning `false` unconditionally, and a `// TODO` comment
   linking to this doc. Do not implement their internals yet — Apple
   Foundation Models has no image input support as of this writing (text
   generation, embeddings, transcription, and speech synthesis only), so
   `extractStructured` with an image cannot be backed by it yet. Gemini Nano
   / AICore has no confirmed React Native binding at this time either. These
   stubs exist only so the resolver's shape is final and call sites never
   need to change when real implementations land.

4. **Wire the resolver into the receipt-scanning flow** — replace whatever
   placeholder/manual step currently exists for receipt image → transaction
   record with a call to `getLocalModelDriver().extractStructured(...)`,
   followed by the existing write path into SQLite/Drizzle (and sync to
   Convex via the existing sync engine — do not bypass it).

## Explicit non-goals for this pass

- No Telegram bot integration yet (separate future task, out of scope here).
- No homelab/desktop queue-and-fallback worker (separate future task).
- No chat UI or conversational memory/RAG (interface stub only).
- No Vercel AI SDK, no LangChain, no other multi-provider framework.
- No changes to the sync engine itself — this layer only produces structured
  data that flows into the existing write path.

## Open questions to confirm with the user before implementing

- Exact Drizzle schema/field names for the finance domain transaction table
  the extraction should map to.
- Where receipt images are captured/stored temporarily before extraction
  (camera roll URI, app-private storage, etc.) and whether they should be
  deleted after successful extraction or retained for audit/re-processing.
- Expected behavior on partial/low-confidence extraction: auto-save with a
  flag for manual review, or always require user confirmation before commit.
