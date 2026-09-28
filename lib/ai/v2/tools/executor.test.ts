import { beforeEach, describe, expect, it, vi } from 'vitest';

const accountList = vi.fn();
const categoryList = vi.fn();
const transactionCreate = vi.fn();
const workoutImport = vi.fn();

vi.mock('@/lib/repositories/finance/accountRepository', () => ({ accountRepository: { list: accountList } }));
vi.mock('@/lib/repositories/finance/categoryRepository', () => ({ categoryRepository: { list: categoryList } }));
vi.mock('@/lib/repositories/finance/transactionRepository', () => ({ transactionRepository: { create: transactionCreate } }));
vi.mock('@/lib/repositories/fitness/workoutRepository', () => ({ workoutRepository: { importWorkout: workoutImport, listWorkouts: vi.fn(async () => []) } }));

import { commitToolProposal, executeToolCall } from './executor';
import { formatToolResult } from './executor';
import { formatToolsPrompt } from './prompt';
import { listTools } from './registry';

const ctx = { userId: 'user-1' as never };

beforeEach(() => {
  accountList.mockReset().mockResolvedValue([{ id: 'a1', userId: 'user-1', name: 'Cash' }]);
  categoryList.mockReset().mockResolvedValue([{ id: 'c1', userId: 'user-1', name: 'Food' }]);
  transactionCreate.mockReset().mockResolvedValue({ id: 'tx1' });
  workoutImport.mockReset().mockResolvedValue({ data: { id: 'w1' } });
});

describe('assistant tool safety', () => {
  it('prepares a valid transaction proposal without invoking the write repository', async () => {
    const result = await executeToolCall({
      name: 'addTransaction',
      arguments: { amount: 5, category: 'Food', description: 'Coffee', type: 'expense' },
    }, ctx);

    expect(result.ok).toBe(true);
    expect(transactionCreate).not.toHaveBeenCalled();
  });

  it('requires unique owned account and category matches', async () => {
    accountList.mockResolvedValueOnce([
      { id: 'a1', userId: 'user-1', name: 'Cash' },
      { id: 'a2', userId: 'user-1', name: 'Bank' },
    ]);
    const result = await executeToolCall({
      name: 'addTransaction',
      arguments: { amount: 5, category: 'Food', description: 'Coffee', type: 'expense' },
    }, ctx);
    expect(result).toEqual({ ok: false, error: expect.stringContaining('Ask the user which account') });
    expect(transactionCreate).not.toHaveBeenCalled();
  });

  it('commits only a confirmed, still-owned proposal through the repository', async () => {
    const result = await commitToolProposal('addTransaction', {
      amount: 5,
      categoryId: 'c1',
      categoryName: 'Food',
      description: 'Coffee',
      type: 'expense',
      accountId: 'a1',
      accountName: 'Cash',
      dayKey: '2026-09-28',
    }, ctx);

    expect(result).toEqual({ ok: true, data: { id: 'tx1', amount: 5, dayKey: '2026-09-28' } });
    expect(transactionCreate).toHaveBeenCalledTimes(1);
    expect(transactionCreate.mock.calls[0]?.[0]).toMatchObject({ userId: 'user-1', accountId: 'a1', categoryId: 'c1', amount: 5, source: 'assistant' });
  });

  it('refuses a proposal if ownership changed after preview', async () => {
    accountList.mockResolvedValueOnce([]);
    const result = await commitToolProposal('addTransaction', {
      amount: 5, categoryId: 'c1', description: 'Coffee', type: 'expense', accountId: 'a1', dayKey: '2026-09-28',
    }, ctx);
    expect(result).toEqual({ ok: false, error: 'The selected account is no longer available to this user.' });
    expect(transactionCreate).not.toHaveBeenCalled();
  });

  it('formats bounded read-tool results and only advertises registered schemas', async () => {
    const result = await executeToolCall({ name: 'getBalance', arguments: {} }, ctx);
    expect(formatToolResult({ name: 'getBalance', arguments: {} }, result)).toContain('Cash');
    const prompt = formatToolsPrompt(listTools());
    expect(prompt).toContain('addTransaction');
    expect(prompt).toContain('getWorkouts');
    expect(prompt).toContain('[TOOL_CALL]');
  });
});
