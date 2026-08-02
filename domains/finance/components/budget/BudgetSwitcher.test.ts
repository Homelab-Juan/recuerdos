import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

const SRC = 'BudgetSwitcher.tsx';

describe('BudgetSwitcher (doc 21, Component 5 — local-first sync write)', () => {
  it('no longer imports useConvexMutation or the api object', () => {
    const src = read(SRC);
    expect(src).not.toMatch(/useConvexMutation/);
    expect(src).not.toMatch(/@\/lib\/convex\/mutations/);
    expect(src).not.toMatch(/@\/lib\/convex\/queries/);
  });

  it('no longer references the Convex budgets api / syncBudgetWithRecurrings mutation', () => {
    const src = read(SRC);
    expect(src).not.toMatch(/api\s*\[\s*['"]finance\/budgets['"]\s*\]/);
    expect(src).not.toMatch(/api\.finance\.budgets/);
    expect(src).not.toMatch(/syncBudgetWithRecurrings/);
  });

  it('imports and calls the local useSyncBudgetWithRecurrings hook with active._id', () => {
    const src = read(SRC);
    expect(src).toMatch(/useSyncBudgetWithRecurrings/);
    expect(src).toMatch(/const syncBudget = useSyncBudgetWithRecurrings\(\)/);
    expect(src).toMatch(/syncBudget\(\{\s*budgetId: active\._id\s*\}\)/);
  });

  it('preserves the success/failure alert UX on sync', () => {
    const src = read(SRC);
    expect(src).toMatch(/finance\.budget_sync_title/);
    expect(src).toMatch(/finance\.budget_sync_success/);
    expect(src).toMatch(/common\.error/);
  });

  it('keeps the local switch + setActiveBudget path and the guard on active', () => {
    const src = read(SRC);
    expect(src).toMatch(/useSetActiveBudget/);
    expect(src).toMatch(/handleSelect/);
    expect(src).toMatch(/if \(syncing \|\| !active\) return;/);
  });
});
