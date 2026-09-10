import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const hook = fs.readFileSync(path.resolve(__dirname, 'useSplitChildren.ts'), 'utf8');
const row = fs.readFileSync(path.resolve(__dirname, '../components/transactions/ExpandableSplitRow.tsx'), 'utf8');
const barrel = fs.readFileSync(path.resolve(__dirname, 'index.ts'), 'utf8');

describe('useSplitChildren (split-children read behind a hook)', () => {
  it('subscribes via useSwipeableTab and reads through queryRuntime', () => {
    expect(hook).toContain("useSwipeableTab(['finance_split_items'])");
    expect(hook).toContain('useQueryRuntime');
    expect(hook).toContain('splitRepository.listByTransaction');
  });

  it('loads lazily on expand with a per-transaction cache key', () => {
    expect(hook).toContain('enabled');
    expect(hook).toContain('finance.splits:v1:tx=${transactionId}');
  });

  it('is exported from the finance hooks barrel', () => {
    expect(barrel).toContain("export { useSplitChildren } from './useSplitChildren'");
  });

  it('keeps ExpandableSplitRow free of subscriptions and repository reads', () => {
    expect(row).toContain('useSplitChildren(');
    expect(row).not.toContain('useWriteCount');
    expect(row).not.toContain('splitRepository');
  });
});
