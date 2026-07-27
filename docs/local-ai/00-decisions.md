# 00 — Decisions: Local Model Driver Layer

> Captured 2026-07-27. Answers to open questions from
> `bootstrap-local-model-driver.md`. No planning or code here — just
> decisions on disk so they don't get lost.

---

## 1. llama.rn package

**Decision:** Use `mybigday/llama.rn` — https://github.com/mybigday/llama.rn

No substitutes. The package has been evaluated previously for this project.
Install as a direct dependency.

---

## 2. Model delivery

**Decision:** Qwen3-VL-2B-Instruct is downloaded from Hugging Face on first
use. Not bundled in the app binary.

---

## 3. Receipt image origin & storage (this phase)

**Decision (capture):** Both camera and photo library are supported as
capture sources.

**Decision (storage):** Local filesystem only for now. `receiptPath` stays a
local filesystem URI (e.g. `file:///...`). Uploading to Cloudflare R2 (with
tiered retention by user plan) is explicitly out of scope for this phase —
future work, not to be designed now.

**Design consequence:** Keep `receiptPath` as a plain `string` type so its
meaning can change later (local URI → R2 key/URL) without a schema
migration.

---

## 4. Low-confidence extraction

**Decision:** Auto-save the transaction with a `needsReview` boolean flag.
No blocking confirmation dialog. The user can review flagged items later.

---

## 5. Module location & naming

**Decision:** `lib/ai/` — not `lib/localModel/`.

Rationale: the layer will eventually scale to cloud model backends (Claude,
GPT-4V, etc.) and `lib/ai/` reads correctly for that future without
implying on-device-only. Update all paths from the initial proposal:

| Old path | New path |
|---|---|
| `lib/localModel/types.ts` | `lib/ai/types.ts` |
| `lib/localModel/resolver.ts` | `lib/ai/resolver.ts` |
| `lib/localModel/schemas.ts` | `lib/ai/schemas.ts` |
| `lib/localModel/drivers/LlamaRnDriver.ts` | `lib/ai/drivers/LlamaRnDriver.ts` |
| `lib/localModel/drivers/AppleFoundationDriver.ts` | `lib/ai/drivers/AppleFoundationDriver.ts` |
| `lib/localModel/drivers/GeminiNanoDriver.ts` | `lib/ai/drivers/GeminiNanoDriver.ts` |

---

## Still open (need input before implementation)

These were identified during exploration but not resolved. Each requires a
quick confirmation before the build phase.

### A. Exact Drizzle transaction field names

The `ReceiptExtraction` Zod schema must map to the existing
`finance_transactions` Drizzle table. Fields identified during exploration
(`lib/db/schema/finance.ts`):

```
id, userId, accountId, name, amount, categoryId, kind, toAccountId,
loanId, loanAmortizationEventId, savingId, recurringId, storeId,
splitGroupId, splitStatus, pillar, isSplit, goalAllocations, externalRef,
participants, tags, receiptPath, occurredAt, dayKey, transactionTime,
source, createdAt, updatedAt, excludeFromBudget,
creditCardPaymentCreditAccountId, cycleAttributionStatus,
syncedAt, convexId
```

Need confirmation that these are the correct set to map extraction output
to (especially `name` as merchant name, `storeId` as resolved store FK,
and what date we write into `occurredAt` vs `dayKey`).

### B. `expo-file-system` dependency

`expo-file-system` is **not** currently a project dependency. It will be
needed to save receipt image data locally and generate a stable URI for
`receiptPath`. Confirm it should be added, or whether a different
filesystem abstraction is preferred.

### C. Image compression convention

No existing convention found. No `ImageManipulator`, `manipulateAsync`, or
any compression library usage exists in the codebase. A choice is still
needed:

- Which library to use (`expo-image-manipulator`, `expo-image`, or direct
  llama.rn input sizing)?
- Target quality / max dimensions for receipt images before passing to
  the model?
