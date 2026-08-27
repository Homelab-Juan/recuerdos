import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'useSavingsGoalRecurrings.ts'), 'utf8');

describe('useSavingsGoalRecurrings: local-first reactivity', () => {
  it('subscribes to recurring, transaction, and grant writes', () => {
    expect(SOURCE).toContain("useSwipeableTab(['finance_recurring', 'finance_transactions', 'share_grants'])");
  });

  it('refreshes on tab changes and scoped writes', () => {
    expect(SOURCE).toContain('const { refreshKey, writeCount } = useSwipeableTab');
    expect(SOURCE).toContain('useEffect(() => { void load() }, [load, refreshKey, writeCount])');
  });

  it('preserves the public manual reload API', () => {
    expect(SOURCE).toContain('return { recurrings, isLoading, reload: load }');
  });
});
