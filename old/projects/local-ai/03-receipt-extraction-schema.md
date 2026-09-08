# 03 — `ReceiptExtraction` Zod Schema (Neutral / Domain-Agnostic)

> Subtask: define the **neutral** structured-output contract every driver must
> satisfy for receipt OCR. **v3 decision #1:** the model understands the
> receipt and nothing more — it never emits `accountId`, `storeId`,
> `categoryId`, repository refs, or Convex ids. Mapping to the app's
> transaction model happens entirely in app code (the deterministic resolver,
> subtask 07, and the UI, subtask 09).

## Files to create / modify

| Path | Action |
|---|---|
| `domains/finance/types/receiptExtraction.ts` | **CREATE.** The neutral `ReceiptExtraction` Zod schema + inferred type. |
| `domains/finance/types/index.ts` (or existing finance types barrel) | **MODIFY.** Re-export `./receiptExtraction`. Follow the existing `finance.types.ts` export style. |

> Per AGENTS.md, domain types live under `domains/<feature>/types/`. Not in
> `lib/ai/` — `lib/ai/` only defines the generic `extractStructured<T>`
> signature (subtask 02).

## Dependencies

- **`02-types-interfaces.md`** — the driver's `extractStructured<T>` is generic over `ZodSchema<T>`. This subtask provides the concrete `T`.

## What changed from v2 (and why)

v2's schema had `storeId`, `categoryId`, `confidence`, `lineItems`, `rawText`,
and a big mapping table to Drizzle columns — all gated behind the (now
resolved) open question A. v3 **deletes all of that**:

- **No `storeId` / `categoryId`.** The model emits `suggestedCategory` (a
  string) and `merchantName` (a string). The deterministic resolver (subtask
  07) matches those strings against the user's existing categories/stores.
- **No `confidence`.** v3 removed `needsReview` (decision #3), so there's no
  consumer for a self-reported confidence number. The Add Transaction modal is
  the review step.
- **No `lineItems`.** The transaction row is a single amount; splitting is a
  manual user action via the existing `SplitTransactionSheet`. Line items
  added schema complexity with no MVP consumer.
- **No `rawText`.** No OCR-persistence table in the MVP (decision #7).
- **No Drizzle mapping table.** The mapping now lives in the deterministic
  resolver (subtask 07) + the UI (subtask 09), which is where app concepts
  belong. This file is pure receipt-understanding.

## The `ReceiptExtraction` Zod schema

Place in `domains/finance/types/receiptExtraction.ts`. Use `zod` (installed in subtask 02).

```ts
import { z } from 'zod';

/**
 * Neutral receipt-understanding contract. Every `LocalModelDriver`
 * implementation must return JSON that `ReceiptExtraction.parse()` accepts.
 *
 * v3 principles (do not regress):
 * - The model NEVER emits application ids (no accountId/storeId/categoryId,
 *   no Convex ids). It only describes what's on the receipt.
 * - Every field is optional except `amount`. A receipt that only yields a
 *   total is still usable — the user fills the rest in the modal.
 * - `suggestedCategory` is a free-form string (e.g. "Supermercado",
 *   "Gasolina"). The deterministic resolver (subtask 07) matches it to an
 *   existing category; on no match, the UI shows the suggestion so the user
 *   can pick or create one.
 * - `merchantName` is the payee/store name as printed. The deterministic
 *   resolver matches it to an existing store; on no match, it becomes the
 *   transaction `name` and the UI shows the suggestion for store selection.
 * - `currency` is an ISO 4217 code if the model can read it; the UI may
 *   ignore it (the account has its own currency) but it's useful signal.
 * - `transactionType` defaults to `'expense'` for receipts; the model may
 *   return `'income'` for credit-note-style receipts. The UI maps this to
 *   the form's `kind` field.
 */
export const ReceiptExtraction = z.object({
  /** Merchant / payee name as printed on the receipt. */
  merchantName: z.string().min(1).max(200).optional(),

  /** Free-form category suggestion (NOT an id). e.g. "Supermercado". */
  suggestedCategory: z.string().min(1).max(100).optional(),

  /** Total amount on the receipt, as a positive number. */
  amount: z.number().positive(),

  /** ISO 4217 currency code if readable (e.g. "EUR", "MXN"). Optional. */
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),

  /** ISO date from the receipt, `YYYY-MM-DD`. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),

  /** Time-of-day from the receipt, `HH:mm` (24h). Optional. */
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),

  /** Whether this looks like an expense or an income (credit note). */
  transactionType: z.enum(['expense', 'income']).optional(),
});

export type ReceiptExtraction = z.infer<typeof ReceiptExtraction>;
```

> Only `amount` is required. Everything else is optional so a 2B model that
> only reliably reads the total still produces a usable extraction. The
> modal + user fill the gaps.

## What the model must NOT return (enforced by the schema's absence)

The schema deliberately omits these. If a driver's prompt accidentally
instructs the model to return them, `ReceiptExtraction.parse()` will **not**
reject unknown keys by default (Zod's default is to strip unknown keys, not
error) — so the implementing agent should add `.strict()` to the object if
they want unknown-key rejection, OR (recommended) rely on the prompt + the
fact that the resolver ignores any id-like fields. The cleaner choice: keep
the schema permissive (strip unknowns) and ensure the **prompt** (subtask 04)
never asks for ids. The contract is "these are the fields we read"; anything
else is discarded.

Fields the schema must **not** contain:
`storeId`, `categoryId`, `accountId`, `userId`, `convexId`, `id`, `kind`
(the app maps `transactionType` → `kind`), `occurredAt`, `dayKey` (the app
derives these from `date`/`time`), `confidence`, `needsReview`, `lineItems`,
`rawText`.

## Acceptance criteria

- [ ] `domains/finance/types/receiptExtraction.ts` exists with the neutral schema above and the exported inferred type.
- [ ] The finance domain types barrel re-exports it.
- [ ] **No `storeId` / `categoryId` / `confidence` / `lineItems` / `rawText` / `needsReview` fields.** The schema is neutral.
- [ ] Only `amount` is required; all other fields optional.
- [ ] **No Drizzle mapping table** in this file (mapping is in subtask 07 + 09).
- [ ] **No `⚠️ PENDING CONFIRMATION (open Q A)` markers** — open Q A is resolved by the v3 design (the model emits no ids).
- [ ] A co-located `receiptExtraction.test.ts` (if domain test conventions allow) asserts: a minimal `{ amount: 12.34 }` payload parses; a payload with `storeId` still parses (unknown key stripped) but the field is not on the type.
- [ ] `npx tsc --noEmit` passes.

## Notes for the implementing agent

- This file imports `zod` only. No React Native, no Convex, no repository imports.
- The schema is intentionally minimal — it's the *receipt-understanding*
  contract, not the transaction contract. Resist the urge to add fields "the
  UI might want." If the UI needs something, derive it in the resolver (07) or
  the form (09).
- `transactionType` → `kind` mapping happens in the UI (subtask 09): `'expense'` → form `kind: 'expense'`, `'income'` → `kind: 'income'`. The form already supports both.
- `date` + `time` → `dayKey` + `occurredAt` + `transactionTime` mapping also happens in the UI (subtask 09), reusing the existing form's `toDayKey` + HH:mm logic. The model just provides the raw strings.
- Do not add `.refine()` validators for amount plausibility or date ranges. The modal is the review step (v3 decision #3); the existing form already validates `amount > 0`. Plausibility checks have no consumer.
