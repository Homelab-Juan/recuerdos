# 07 — Deterministic Store/Category Resolver

> **NEW in v3** (decision #2). The vision model emits a **neutral**
> `ReceiptExtraction` with `merchantName` and `suggestedCategory` as plain
> strings (subtask 03) — never internal ids. This subtask maps those strings to
> the user's existing `finance_stores` / `finance_categories` rows (which are
> keyed by Convex ids in the form) using normalization + fuzzy matching. On no
> good match, it returns `null` for the id **and preserves the suggested name**
> so the UI can show it. **No model, no DB writes — pure functions.**

## Files to create / modify

| Path | Action |
|---|---|
| `domains/finance/utils/receiptResolver.ts` | **CREATE.** `resolveStore`, `resolveCategory`, `resolveReceiptExtraction` + normalization helpers. |
| `domains/finance/utils/receiptResolver.test.ts` | **CREATE.** Unit tests — this is the most valuable test surface in the whole plan (pure, no model, no Convex). |
| `domains/finance/utils/index.ts` (or existing utils barrel) | **MODIFY.** Re-export `./receiptResolver`. |

> Per AGENTS.md, domain utils live under `domains/<feature>/utils/`. This is
> finance-domain logic (it knows about categories/stores), so it lives here —
> NOT in `lib/ai/`.

## Dependencies

- **`03-receipt-extraction-schema.md`** — the neutral `ReceiptExtraction` type (input to the resolver).
- **None else at the type level.** The resolver takes the user's category/store lists as plain array arguments (see signatures) — it does not import repositories or Convex. The caller (subtask 09) fetches the lists via the existing form data and passes them in.

## The key fact that makes this work

`useTransactionForm` is constructed with `parentCategories: { id: Id<'finance_categories'>; name; ... }[]` and `stores: { id: Id<'finance_stores'>; name }[]`. Those `id` values are **Convex ids**, and `transactionRepository.create()` writes `categoryId`/`storeId` straight through. So the resolver matches the model's strings against those same lists and returns the Convex ids — exactly the id space the form already uses. **This is why v3 resolves open question A by design:** the model never emits ids, and the resolver returns the same id space the manual picker uses.

## Normalization

Receipts print merchant names inconsistently ("MERCADONA S.A.", "mercadona",
"Supermercados Mercadona"). Categories appear in varied case/diacritics
("Supermercado", "SUPERMERCADO", "supermercado"). Normalize before matching:

```ts
/**
 * Normalize a store/category/merchant name for matching:
 *  - lowercase
 *  - strip diacritics (NFD + remove combining marks)
 *  - collapse whitespace
 *  - strip common legal suffixes/prefixes: S.A., S.L., S.L.U., S.A.U.,
 *    S.A.S., Ltd, Inc, Corp, Co., "Supermercados", "Supermercado"
 *    (strip these only as whole-word tokens, not substrings — "Supermercado"
 *    as a prefix is noise for store matching but the word itself shouldn't be
 *    deleted from a category name like "Supermercado").
 *
 * The legal-suffix stripping applies to STORE matching only (merchants have
 * them; categories don't). `normalizeForStore` vs `normalizeForCategory`
 * differ in the suffix list — see below.
 */
function normalizeBase(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')   // strip diacritics
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const STORE_SUFFIX_TOKENS = ['sa', 'sl', 'slu', 'sau', 'sas', 'ltd', 'inc', 'corp', 'co', 'sa de cv'];
const STORE_PREFIX_TOKENS = ['supermercados', 'supermercado', 'hipermercado', 'hiper'];

function normalizeForStore(s: string): string {
  let n = normalizeBase(s);
  // Drop whole-word suffix/prefix tokens. Word-boundary safe.
  for (const tok of [...STORE_SUFFIX_TOKENS, ...STORE_PREFIX_TOKENS]) {
    n = n.replace(new RegExp(`\\b${escapeRegex(tok)}\\b`, 'g'), '');
  }
  return n.replace(/\s+/g, ' ').trim();
}

function normalizeForCategory(s: string): string {
  // Categories don't get legal-suffix stripping; just base normalization.
  return normalizeBase(s);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
```

## Fuzzy matching

Use a similarity score with a threshold. The project has no existing
string-similarity dependency (confirm before adding one). Two options:

1. **No new dependency (preferred for MVP):** a token-based Jaccard / substring
   containment score computed inline. Lightweight, no dep, "good enough" for
   receipt merchant/category matching against a small user catalog.
2. **A library** (e.g. `fuse.js`, `string-similarity`): more robust but adds a
   dependency. Only choose this if the inline scorer proves insufficient in
   testing.

**Pick option 1 for the MVP.** The user's category/store lists are typically
small (dozens, not thousands), so a simple scorer is adequate and avoids a new
dependency.

```ts
/**
 * Token-Jaccard similarity between two normalized strings, with a bonus for
 * substring containment (catches "mercadona" inside "mercadona express").
 * Returns 0..1.
 */
function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const tokensA = new Set(a.split(' ').filter(Boolean));
  const tokensB = new Set(b.split(' ').filter(Boolean));
  const all = new Set([...tokensA, ...tokensB]);
  let intersection = 0;
  for (const t of tokensA) if (tokensB.has(t)) intersection++;
  const jaccard = all.size ? intersection / all.size : 0;
  const substringBonus = a.includes(b) || b.includes(a) ? 0.15 : 0;
  return Math.min(1, jaccard + substringBonus);
}

/** Min similarity to accept a match. Below this → return null + preserve name. */
const STORE_MATCH_THRESHOLD = 0.6;
const CATEGORY_MATCH_THRESHOLD = 0.65;  // categories are stricter (fewer, more specific)
```

## The resolver functions

```ts
import type { ReceiptExtraction } from '../types/receiptExtraction';
import type { Id } from '@/lib/convex/queries';

export interface StoreCandidate { id: Id<'finance_stores'>; name: string; }
export interface CategoryCandidate { id: Id<'finance_categories'>; name: string; }

/** Result of matching a store name against the user's stores. */
export interface StoreResolution {
  /** Convex id if a good match was found, else null. */
  storeId: Id<'finance_stores'> | null;
  /** The model's original suggested name, preserved for the UI either way. */
  suggestedStoreName: string | null;
  /** The matched store's display name when storeId is set (for UI confirmation). */
  matchedStoreName: string | null;
  /** Similarity score of the match (0 if none). Useful for debugging/UI hint. */
  score: number;
}

export interface CategoryResolution {
  categoryId: Id<'finance_categories'> | null;
  suggestedCategoryName: string | null;
  matchedCategoryName: string | null;
  score: number;
}

export function resolveStore(
  merchantName: string | undefined,
  stores: StoreCandidate[],
): StoreResolution {
  if (!merchantName?.trim()) {
    return { storeId: null, suggestedStoreName: null, matchedStoreName: null, score: 0 };
  }
  const target = normalizeForStore(merchantName);
  let best: { id: Id<'finance_stores'>; name: string; score: number } | null = null;
  for (const s of stores) {
    const score = similarity(target, normalizeForStore(s.name));
    if (!best || score > best.score) best = { id: s.id, name: s.name, score };
  }
  if (best && best.score >= STORE_MATCH_THRESHOLD) {
    return { storeId: best.id, suggestedStoreName: merchantName, matchedStoreName: best.name, score: best.score };
  }
  // No good match — preserve the suggested name; the UI shows it for manual pick/create.
  return { storeId: null, suggestedStoreName: merchantName, matchedStoreName: null, score: best?.score ?? 0 };
}

export function resolveCategory(
  suggestedCategory: string | undefined,
  categories: CategoryCandidate[],
): CategoryResolution {
  if (!suggestedCategory?.trim()) {
    return { categoryId: null, suggestedCategoryName: null, matchedCategoryName: null, score: 0 };
  }
  const target = normalizeForCategory(suggestedCategory);
  let best: { id: Id<'finance_categories'>; name: string; score: number } | null = null;
  for (const c of categories) {
    const score = similarity(target, normalizeForCategory(c.name));
    if (!best || score > best.score) best = { id: c.id, name: c.name, score };
  }
  if (best && best.score >= CATEGORY_MATCH_THRESHOLD) {
    return { categoryId: best.id, suggestedCategoryName: suggestedCategory, matchedCategoryName: best.name, score: best.score };
  }
  return { categoryId: null, suggestedCategoryName: suggestedCategory, matchedCategoryName: null, score: best?.score ?? 0 };
}

/**
 * Resolve both store + category for a ReceiptExtraction in one call. This is
 * the function the UI (subtask 09) calls after extraction. It does NOT map
 * amount/date/etc — those flow straight through to the form. Only the
 * string→id resolution happens here.
 */
export interface ReceiptResolution {
  store: StoreResolution;
  category: CategoryResolution;
}

export function resolveReceiptExtraction(
  extraction: ReceiptExtraction,
  stores: StoreCandidate[],
  categories: CategoryCandidate[],
): ReceiptResolution {
  return {
    store: resolveStore(extraction.merchantName, stores),
    category: resolveCategory(extraction.suggestedCategory, categories),
  };
}
```

## What the resolver does NOT do

- **No amount/date validation.** v3 removed `needsReview` (decision #3); the modal is the review step and the form already validates `amount > 0` + time format.
- **No DB writes.** It returns ids + suggested names; the form's `onSubmit` calls the repository.
- **No "create missing store/category."** On no match, it preserves the suggested name; the user decides whether to pick an existing one or create a new one via the existing inline-creation flow in `FinanceTransactionEditorModal` (the `handleAddNewStore` / `handleAddNewCategory` handlers).
- **No category-tree traversal.** It matches against the flat list the form already has (`parentCategories`). Parent/child relationships are preserved by the form's existing picker.

## Acceptance criteria

- [ ] `domains/finance/utils/receiptResolver.ts` exists with `resolveStore`, `resolveCategory`, `resolveReceiptExtraction`, and the normalization/similarity helpers.
- [ ] All resolver functions are **pure** (no I/O, no React, no Convex calls) — they take arrays of candidates as arguments.
- [ ] On a match above threshold: returns the Convex `Id<...>` + the matched name + the score.
- [ ] On no match (or empty input): returns `null` for the id **and preserves the suggested name** in `suggestedStoreName`/`suggestedCategoryName`.
- [ ] `receiptResolver.test.ts` covers, at minimum:
  - exact match (after normalization) → id returned, score 1
  - diacritic/case-insensitive match ("SUPERMERCADO" vs "Supermercado") → id returned
  - legal-suffix stripped for stores ("MERCADONA S.A." vs "Mercadona") → id returned
  - low-similarity / unrelated name → `storeId: null`, `suggestedStoreName` preserved
  - empty input → `null` + `null` suggested name
  - threshold boundary (just above → match; just below → null)
- [ ] No new runtime dependency (inline similarity scorer) unless the implementing agent proves it's insufficient.
- [ ] `npx tsc --noEmit` passes; `npm run test -- --run domains/finance/utils/receiptResolver.test.ts` passes.

## Notes for the implementing agent

- These are the **most valuable tests in the whole plan** because they're pure, fast, and don't depend on the model or Convex. Spend extra effort here. Add edge cases you encounter during real receipt testing.
- The thresholds (`STORE_MATCH_THRESHOLD = 0.6`, `CATEGORY_MATCH_THRESHOLD = 0.65`) are starting defaults — tune after testing with real receipts + the user's actual category/store names. Keep them as named constants.
- The `Id<'finance_...'>` type comes from `@/lib/convex/queries` (the same import the form uses). The resolver is type-correct against the form's data without needing a Convex import at runtime — `Id` is a branded string type.
- If the user has zero stores or zero categories, the loops are no-ops and the result is `null` + preserved name. Handle the empty-list case explicitly in tests.
- Do NOT auto-create stores/categories on no match. That's a user decision in the modal. The resolver's job is match-or-preserve.
- The `substringBonus` in `similarity` is intentionally small (0.15) so it doesn't overpower Jaccard for short names. Test that "Mercadona" matches "Mercadona Express" but "A" doesn't match "Arandomstore".
