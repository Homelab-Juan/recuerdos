import { z } from 'zod';

function normalizeAmount(val: unknown): unknown {
  return typeof val === 'string' ? parseFloat(val) : val;
}

function normalizeDate(val: unknown): unknown {
  if (typeof val === 'string') {
    const m = val.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  }
  return val;
}

function normalizeTxType(val: unknown): unknown {
  const s = typeof val === 'string' ? val.toLowerCase() : val;
  if (s === 'purchase' || s === 'receipt') return 'expense';
  if (s === 'sale' || s === 'earning') return 'income';
  return val;
}

export const ReceiptExtraction = z.object({
  merchantName: z.string().min(1).max(200).optional(),
  suggestedCategory: z.string().min(1).max(100).optional(),
  amount: z.preprocess(normalizeAmount, z.number().positive()),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  date: z.preprocess(normalizeDate, z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  transactionType: z.preprocess(normalizeTxType, z.enum(['expense', 'income'])).optional(),
});

export type ReceiptExtraction = z.infer<typeof ReceiptExtraction>;
