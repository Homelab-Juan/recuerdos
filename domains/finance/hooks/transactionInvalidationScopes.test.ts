import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const transactionsSource = fs.readFileSync(
  path.resolve(__dirname, 'useTransactions.ts'),
  'utf8',
);
const screenDataSource = fs.readFileSync(
  path.resolve(__dirname, 'useFinanceScreenData.ts'),
  'utf8',
);

describe('finance transaction invalidation scopes', () => {
  it('does not invalidate transaction queries for category writes', () => {
    expect(transactionsSource).toMatch(
      /useSwipeableTab\(\['finance_transactions', 'finance_split_items', 'finance_accounts', 'finance_stores'\]\)/,
    );
    expect(transactionsSource).not.toMatch(/finance_transactions[^\n]*finance_categories/);
  });

  it('keeps category loading independently subscribed to category writes', () => {
    expect(screenDataSource).toContain("const categoryWriteCount = useWriteCount(['finance_categories']);");
    expect(screenDataSource).toMatch(/categoryRepository\.list\(userId\)[\s\S]*?\}, \[userId, categoryWriteCount\]\)/);
  });
});
