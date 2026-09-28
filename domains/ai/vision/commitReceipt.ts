/**
 * The only write in the receipt flow, and it goes through the repository.
 *
 * ADR 0005 makes the assistant's SQL path read-only by design: `lib/ai/v2/sql/`
 * refuses anything that is not a `SELECT`, so there is no statement to smuggle a
 * write through and no way to bypass the triggers, the sync queue or the FK
 * resolution. This module is the deliberate other side of that wall — it calls
 * `transactionRepository.create`, which resolves parent FKs, applies the local
 * balance triggers and enqueues the push. Raw SQL is not an option here and is not
 * used.
 *
 * It re-validates the proposal before writing, so an edited amount that no longer
 * parses is a refusal rather than a `NaN` in the ledger. `deps` exists so a test
 * can assert *what was written* without a database — the real repository is the
 * default and the only production path.
 */
import { transactionRepository } from '@/lib/repositories/finance/transactionRepository';
import type { AccountId, CategoryId, StoreId, UserId } from '@/lib/types/branded';

import { parseReceiptProposal, type ReceiptProposal } from './receiptProposal';

/** Where the saved transaction can be checked by the reader. */
export const RECEIPT_ROUTE = '/finance' as const;

export type ReceiptTarget = {
  /** The account the transaction is recorded against. */
  id: AccountId;
  /** The account owner, which is who the ledger row belongs to. */
  userId: UserId;
};

export type ReceiptCommitErrorCode = 'no_account' | 'invalid_proposal' | 'write_failed';

export class ReceiptCommitError extends Error {
  constructor(
    public readonly code: ReceiptCommitErrorCode,
    message: string,
    public readonly issues: string[] = [],
  ) {
    super(message);
    this.name = 'ReceiptCommitError';
  }
}

export type ReceiptSaved = {
  id: string;
  dayKey: string;
  amount: number;
  currency: string;
  kind: 'expense' | 'income';
  name: string | null;
  route: string;
};

/** The `Transaction` shape `transactionRepository.create` takes, minus its clock. */
export type ReceiptWritePayload = {
  userId: UserId;
  accountId: AccountId;
  name?: string;
  amount: number;
  categoryId?: CategoryId;
  kind: 'expense' | 'income';
  storeId?: StoreId;
  receiptPath?: string;
  transactionTime?: string;
  dayKey: string;
  occurredAt: number;
};

export type ReceiptCommitDeps = {
  create: (data: ReceiptWritePayload) => Promise<{ id: string }>;
};

const defaultDeps: ReceiptCommitDeps = {
  create: (data) => transactionRepository.create(data),
};

/**
 * Build the repository payload. Exported for the test that asserts the shape,
 * because "the write goes through the repository with these fields" is the
 * property worth pinning, not the call site.
 *
 * `categoryId` is present only when the resolver matched a real category. An
 * unmatched guess is deliberately dropped rather than written as a free-text
 * name: a wrong category silently mis-files the row, and a missing one is
 * visible and fixable.
 */
export function receiptWritePayload(
  proposal: ReceiptProposal,
  target: ReceiptTarget,
): ReceiptWritePayload {
  return {
    userId: target.userId,
    accountId: target.id,
    ...(proposal.merchantName ? { name: proposal.merchantName } : {}),
    amount: proposal.amount,
    ...(proposal.categoryId ? { categoryId: proposal.categoryId as CategoryId } : {}),
    kind: proposal.kind,
    ...(proposal.storeId ? { storeId: proposal.storeId as StoreId } : {}),
    ...(proposal.receiptPath ? { receiptPath: proposal.receiptPath } : {}),
    ...(proposal.transactionTime ? { transactionTime: proposal.transactionTime } : {}),
    dayKey: proposal.dayKey,
    occurredAt: proposal.occurredAt,
  };
}

/**
 * Write a confirmed proposal. Throws `ReceiptCommitError` for every refusal so
 * the state machine has one failure channel to render.
 */
export async function commitReceiptProposal(
  proposal: ReceiptProposal,
  target: ReceiptTarget | null,
  deps: ReceiptCommitDeps = defaultDeps,
): Promise<ReceiptSaved> {
  const validated = parseReceiptProposal(proposal);
  if (!validated.ok) {
    throw new ReceiptCommitError('invalid_proposal', 'invalid_proposal', validated.issues);
  }
  if (!target) {
    throw new ReceiptCommitError('no_account', 'no_account');
  }

  try {
    const result = await deps.create(receiptWritePayload(validated.proposal, target));
    return {
      id: result.id,
      dayKey: validated.proposal.dayKey,
      amount: validated.proposal.amount,
      currency: validated.proposal.currency,
      kind: validated.proposal.kind,
      name: validated.proposal.merchantName ?? null,
      route: RECEIPT_ROUTE,
    };
  } catch (error) {
    if (error instanceof ReceiptCommitError) throw error;
    throw new ReceiptCommitError('write_failed', (error as Error)?.message ?? 'write_failed');
  }
}
