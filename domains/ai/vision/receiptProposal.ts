/**
 * The proposed transaction a receipt photo turns into.
 *
 * The extraction machinery already exists and is owned by finance
 * (`domains/finance/types/receiptExtraction.ts` for the schema,
 * `domains/finance/utils/receiptResolver.ts` for the fuzzy store/category match).
 * This module does NOT re-implement either. It maps an already-validated
 * `ReceiptExtraction` plus the reader's own categories/stores onto a **proposal**:
 * the thing a human confirms before anything is written.
 *
 * Three decisions are load-bearing here, and all three exist because a wrong
 * amount silently committed is worse than no feature at all:
 *
 *  1. **Nothing is invented.** Every field the model did not read is recorded in
 *     `assumptions` — a closed set of keys, not free text, so the UI can localize
 *     it and a test can assert it. A missing date becomes today *and says so*.
 *  2. **Auto-categorisation is advisory.** A category is only carried into the
 *     proposal when the finance resolver already cleared its threshold; the
 *     model's raw guess is kept separately as `categoryGuess` and is never the
 *     value written. No match means no category — not the nearest one.
 *  3. **The proposal is validated twice**: once when it is built, and again on
 *     every confirm (see `commitReceipt.ts`), so an edit cannot smuggle an
 *     invalid amount into the write path.
 */
import { z } from 'zod';

import {
  resolveReceiptExtraction,
  type CategoryCandidate,
  type StoreCandidate,
} from '@/domains/finance/utils/receiptResolver';
import type { ReceiptExtraction } from '@/domains/finance/types/receiptExtraction';
import { toDayKey } from '@/shared/utils/dateUtils';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
// Identical to the backend's HHMM_REGEX in convex/finance/validators.ts, and to
// the check in domains/finance/hooks/useTransactionForm.ts:25.
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * What the app filled in that the receipt did not state. A closed set so the
 * preview can localize each one and a test can assert the exact list.
 */
export const RECEIPT_ASSUMPTIONS = [
  'date_missing',
  'time_missing',
  'merchant_missing',
  'category_unmatched',
  'store_unmatched',
  'currency_missing',
] as const;

export type ReceiptAssumption = (typeof RECEIPT_ASSUMPTIONS)[number];

/** Only the two ledger kinds a receipt can produce. A receipt is not a transfer. */
export const receiptKindSchema = z.enum(['expense', 'income']);

export const receiptProposalSchema = z.object({
  /** The total, which the extraction schema already forced to be positive. */
  amount: z.number().finite().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  /** Local calendar day the transaction belongs to, `YYYY-MM-DD`. */
  dayKey: z.string().regex(ISO_DAY),
  /** Epoch ms consistent with `dayKey` (plus `transactionTime` when present). */
  occurredAt: z.number().int().positive(),
  transactionTime: z.string().regex(HHMM).optional(),
  kind: receiptKindSchema,
  /** What the receipt header read, used as the transaction name. */
  merchantName: z.string().min(1).max(200).optional(),
  /** Set ONLY when the resolver cleared its threshold. Written to the ledger. */
  categoryId: z.string().min(1).optional(),
  categoryName: z.string().min(1).max(200).optional(),
  storeId: z.string().min(1).optional(),
  storeName: z.string().min(1).max(200).optional(),
  /** The model's raw category wording, kept for the "guess" line, never written. */
  categoryGuess: z.string().min(1).max(100).optional(),
  /** Local URI of the processed image, stored on the transaction. */
  receiptPath: z.string().min(1),
  assumptions: z.array(z.enum(RECEIPT_ASSUMPTIONS)).max(RECEIPT_ASSUMPTIONS.length),
});

export type ReceiptProposal = z.infer<typeof receiptProposalSchema>;

/** Fallback currency when neither the receipt nor the account states one. */
export const FALLBACK_CURRENCY = 'EUR';

// ── Dates ──────────────────────────────────────────────────────────────────────

/**
 * Epoch ms for a `dayKey`, optionally shifted to a wall-clock time.
 *
 * Built from local-time constructor parts on purpose: the ledger's `dayKey` is a
 * *local* calendar day (`toDayKey` in `shared/utils/dateUtils.ts`), so deriving
 * `occurredAt` with `new Date('2026-03-07')` would silently shift the day for
 * anyone west of UTC. Round-tripping `toDayKey(new Date(occurredAt))` back to the
 * same `dayKey` is the invariant a test asserts.
 */
export function occurredAtFor(dayKey: string, time?: string): number {
  const [year, month, day] = dayKey.split('-').map(Number);
  const date = new Date(year, (month ?? 1) - 1, day ?? 1);
  if (time) {
    const [hours, minutes] = time.split(':').map(Number);
    date.setHours(hours ?? 0, minutes ?? 0, 0, 0);
  }
  return date.getTime();
}

/** A `dayKey` the schema above will accept, derived from a real date. */
function isRealDayKey(dayKey: string): boolean {
  if (!ISO_DAY.test(dayKey)) return false;
  const [year, month, day] = dayKey.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
  );
}

// ── Building ───────────────────────────────────────────────────────────────────

export type ProposalContext = {
  /** URI of the already-preprocessed image. */
  imageUri: string;
  /** Injected for determinism in tests; defaults to now. */
  now?: Date;
  /** The reader's own stores/categories, for the fuzzy match. */
  stores?: StoreCandidate[];
  categories?: CategoryCandidate[];
  /** The account the write will land in; fixes the currency when the receipt does not. */
  currency?: string;
};

export type ProposalResult =
  | { ok: true; proposal: ReceiptProposal }
  | { ok: false; issues: string[] };

/**
 * Map a validated extraction onto a proposal. Returns issues rather than
 * throwing so the caller can render the failure without a try/catch, and so a
 * malformed proposal can never reach the reducer as a half-built object.
 */
export function buildReceiptProposal(
  extraction: ReceiptExtraction,
  context: ProposalContext,
): ProposalResult {
  const now = context.now ?? new Date();
  const assumptions: ReceiptAssumption[] = [];

  const dayKey = extraction.date ?? toDayKey(now);
  if (!isRealDayKey(dayKey)) {
    return { ok: false, issues: [`dayKey: ${dayKey}`] };
  }
  if (!extraction.date) assumptions.push('date_missing');

  const currency = extraction.currency ?? context.currency ?? FALLBACK_CURRENCY;
  if (!extraction.currency && !context.currency) assumptions.push('currency_missing');

  const merchantName = extraction.merchantName?.trim() || undefined;
  if (!merchantName) assumptions.push('merchant_missing');
  if (!extraction.time) assumptions.push('time_missing');

  // The finance resolver owns the match thresholds; this module only reports
  // what it decided. Reusing it is the point: a second matcher here would be a
  // second, quietly different set of thresholds.
  const resolution = resolveReceiptExtraction(extraction, context.stores ?? [], context.categories ?? []);

  const categoryId = resolution.category.categoryId ?? undefined;
  const categoryName = resolution.category.matchedCategoryName ?? undefined;
  const categoryGuess = categoryId
    ? undefined
    : resolution.category.suggestedCategoryName ?? undefined;
  if (!categoryId) assumptions.push('category_unmatched');

  const storeId = resolution.store.storeId ?? undefined;
  const storeName = resolution.store.matchedStoreName ?? undefined;
  if (!storeId) assumptions.push('store_unmatched');

  const candidate = {
    amount: extraction.amount,
    currency,
    dayKey,
    occurredAt: occurredAtFor(dayKey, extraction.time),
    ...(extraction.time ? { transactionTime: extraction.time } : {}),
    kind: extraction.transactionType ?? 'expense',
    ...(merchantName ? { merchantName } : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(categoryName ? { categoryName } : {}),
    ...(storeId ? { storeId } : {}),
    ...(storeName ? { storeName } : {}),
    ...(categoryGuess ? { categoryGuess } : {}),
    receiptPath: context.imageUri,
    assumptions,
  };

  const parsed = receiptProposalSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.slice(0, 6).map((issue) => {
        const path = issue.path.join('.') || '(root)';
        return `${path}: ${issue.message}`;
      }),
    };
  }
  return { ok: true, proposal: parsed.data };
}

// ── Validation and editing ─────────────────────────────────────────────────────

/** Re-validate a proposal. Returns the issues so the caller can surface them. */
export function parseReceiptProposal(input: unknown): ProposalResult {
  const parsed = receiptProposalSchema.safeParse(input);
  if (parsed.success) return { ok: true, proposal: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.slice(0, 6).map((issue) => {
      const path = issue.path.join('.') || '(root)';
      return `${path}: ${issue.message}`;
    }),
  };
}

export type ReceiptEdits = { amountText: string; nameText: string };

/**
 * Apply the reader's corrections to a proposal.
 *
 * The only two editable fields are the amount and the name, because those are
 * the two a vision model actually misreads; the date, kind and the resolved ids
 * are re-read from the receipt or left alone. The result is re-validated, so a
 * blank or non-positive amount is refused here rather than at the repository.
 */
export function withReceiptEdits(
  proposal: ReceiptProposal,
  edits: ReceiptEdits,
): ProposalResult {
  const amount = Number.parseFloat(edits.amountText.replace(',', '.').trim());
  const name = edits.nameText.trim();

  const candidate: Record<string, unknown> = { ...proposal };
  if (edits.amountText.trim().length > 0) {
    if (!Number.isFinite(amount) || amount <= 0) {
      return { ok: false, issues: ['amount: must be a positive number'] };
    }
    candidate.amount = amount;
  }
  if (edits.nameText.length > 0) {
    if (!name) return { ok: false, issues: ['merchantName: must not be empty'] };
    candidate.merchantName = name;
  }
  return parseReceiptProposal(candidate);
}
