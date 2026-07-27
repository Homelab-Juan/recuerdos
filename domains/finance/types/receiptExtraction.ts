import { z } from 'zod';

export const ReceiptExtraction = z.object({
  merchantName: z.string().min(1).max(200).optional(),
  suggestedCategory: z.string().min(1).max(100).optional(),
  amount: z.number().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  transactionType: z.enum(['expense', 'income']).optional(),
});

export type ReceiptExtraction = z.infer<typeof ReceiptExtraction>;
