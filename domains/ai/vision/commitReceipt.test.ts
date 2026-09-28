/**
 * The write, and the three ways it is refused.
 *
 * The repository module is doubled so the assertions can be about *what was
 * written* — the property ADR 0005 turns on. A raw statement cannot appear here:
 * the flow has no SQL surface at all, and the only thing it can call is
 * `transactionRepository.create`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const createMock = vi.fn(async (_data: unknown) => ({ id: 'tx-1' }));
vi.mock('@/lib/repositories/finance/transactionRepository', () => ({
  transactionRepository: { create: (data: unknown) => createMock(data) },
}));

const { commitReceiptProposal, receiptWritePayload, ReceiptCommitError, RECEIPT_ROUTE } =
  await import('./commitReceipt');
type ReceiptTarget = import('./commitReceipt').ReceiptTarget;

const TARGET: ReceiptTarget = { id: 'acc-1' as ReceiptTarget['id'], userId: 'user-1' as ReceiptTarget['userId'] };

const PROPOSAL = {
  amount: 24.75,
  currency: 'EUR',
  dayKey: '2026-03-07',
  occurredAt: new Date(2026, 2, 7, 21, 45).getTime(),
  transactionTime: '21:45',
  kind: 'expense' as const,
  merchantName: 'Mercadona',
  categoryId: 'cat-groceries',
  categoryName: 'Supermercado',
  storeId: 'store-mercadona',
  receiptPath: 'file:///receipt.jpg',
  assumptions: [] as never[],
};

beforeEach(() => createMock.mockClear());

describe('receiptWritePayload', () => {
  it('maps a confirmed proposal onto the ledger fields, and nothing else', () => {
    expect(receiptWritePayload(PROPOSAL, TARGET)).toEqual({
      userId: 'user-1',
      accountId: 'acc-1',
      name: 'Mercadona',
      amount: 24.75,
      categoryId: 'cat-groceries',
      kind: 'expense',
      storeId: 'store-mercadona',
      receiptPath: 'file:///receipt.jpg',
      transactionTime: '21:45',
      dayKey: '2026-03-07',
      occurredAt: new Date(2026, 2, 7, 21, 45).getTime(),
    });
  });

  it('omits the category entirely when the model only guessed', () => {
    const { categoryId: _dropped, ...withoutCategory } = PROPOSAL;
    const { categoryName: _also, ...rest } = withoutCategory;
    const payload = receiptWritePayload(rest as never, TARGET);
    expect('categoryId' in payload).toBe(false);
  });

  it('omits the merchant when the receipt did not state one', () => {
    const { merchantName: _dropped, ...rest } = PROPOSAL;
    expect('name' in receiptWritePayload(rest as never, TARGET)).toBe(false);
  });
});

describe('commitReceiptProposal', () => {
  it('writes through the repository and reports the id and the route to check it', async () => {
    const saved = await commitReceiptProposal(PROPOSAL, TARGET);

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock).toHaveBeenCalledWith(receiptWritePayload(PROPOSAL, TARGET));
    expect(saved).toEqual({
      id: 'tx-1',
      dayKey: '2026-03-07',
      amount: 24.75,
      currency: 'EUR',
      kind: 'expense',
      name: 'Mercadona',
      route: RECEIPT_ROUTE,
    });
  });

  it('refuses with no account and never touches the repository', async () => {
    await expect(commitReceiptProposal(PROPOSAL, null)).rejects.toMatchObject({
      code: 'no_account',
    });
    expect(createMock).not.toHaveBeenCalled();
  });

  it.each([
    ['a zero amount', { amount: 0 }],
    ['a negative amount', { amount: -5 }],
    ['a bad day key', { dayKey: '07/03/2026' }],
    ['a bad time', { transactionTime: '99:99' }],
  ])('refuses %s and never touches the repository', async (_label, patch) => {
    await expect(commitReceiptProposal({ ...PROPOSAL, ...patch } as never, TARGET)).rejects.toMatchObject({
      code: 'invalid_proposal',
    });
    expect(createMock).not.toHaveBeenCalled();
  });

  it('reports a repository failure as a write failure, not as a success', async () => {
    createMock.mockRejectedValueOnce(new Error('disk full'));
    await expect(commitReceiptProposal(PROPOSAL, TARGET)).rejects.toBeInstanceOf(ReceiptCommitError);
    expect(createMock).toHaveBeenCalledTimes(1);
  });
});
