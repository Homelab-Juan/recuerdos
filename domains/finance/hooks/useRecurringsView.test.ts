import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The savings-goal-recurrings read was folded into `useRecurringsView`
// (rebuild finance 02-entities B). Its reactivity is the shared
// query-runtime pattern scoped to recurring + transactions + grants.
const SOURCE = fs.readFileSync(path.resolve(__dirname, 'useRecurringsView.ts'), 'utf8');

describe('goal-recurrings read in useRecurringsView: local-first reactivity', () => {
  it('subscribes to recurring, transaction, and grant writes', () => {
    expect(SOURCE).toContain("const RECURRING_TX_SCOPES = ['finance_recurring', 'finance_transactions', 'share_grants'] as const;");
    expect(SOURCE).toContain('useSwipeableTab([...RECURRING_TX_SCOPES])');
  });

  it('invalidates the goal-recurrings read on tab changes and scoped writes', () => {
    expect(SOURCE).toContain('const goalWriteCount = useWriteCount([...RECURRING_TX_SCOPES]);');
    expect(SOURCE).toMatch(/previousGoalRefreshKey\.current !== goalRefreshKey \|\| previousGoalWriteCount\.current !== goalWriteCount[\s\S]*?queryRuntime\.invalidate\(\{ key: goalKey \}\)/);
  });

  it('derives eligible goal recurrings from upcoming + manual reads', () => {
    expect(SOURCE).toContain('recurringRepository.listUpcoming(userId)');
    expect(SOURCE).toContain('recurringRepository.listManual(userId)');
    expect(SOURCE).toContain("const goalKey = userId");
  });
});
