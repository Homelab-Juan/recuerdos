import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'FinanceShell.tsx'), 'utf8');

describe('FinanceShell persistent routing contract', () => {
  it('mounts only the visible route until a data-only warm registry exists', () => {
    expect(SOURCE).toContain('PersistentFinanceTabs');
    expect(SOURCE).toContain('const [mountedPaths, setMountedPaths]');
    expect(SOURCE).toContain('Do not mount an invisible route');
    expect(SOURCE).toContain('prewarm would have to duplicate that contract');
    expect(SOURCE).toContain("if (!mountedPaths.has(path) && path !== pathname) return null;");
    expect(SOURCE).toContain('InteractionManager.runAfterInteractions');
    expect(SOURCE).toContain('mount a hidden screen');
    expect(SOURCE).toContain("display: pathname === path ? 'flex' : 'none'");
    expect(SOURCE).toContain('ResumenMovimientosScreen');
    expect(SOURCE).toContain('BudgetScreen');
    expect(SOURCE).toContain('WealthScreen');
    expect(SOURCE).toContain('RecurrentesScreen');
    expect(SOURCE).toContain('ConfigurationScreen');
    expect(SOURCE).toContain('contextLabel: \'finance.dashboard\'');
    expect(SOURCE).toContain('contextLabel: \'finance.budget_title\'');
    expect(SOURCE).toContain('contextLabel: \'wealth.title\'');
    expect(SOURCE).toContain('contextLabel: \'finance.recurring\'');
    expect(SOURCE).toContain('contextLabel: \'finance.configuration\'');
    expect(SOURCE).toContain('<RouteErrorBoundary contextLabel={t(contextLabel)}>');
  });

  it('uses Slot only for non-tab finance routes', () => {
    expect(SOURCE).toContain('isFinanceSecondaryPath(pathname) ? <Slot /> : null');
    expect(SOURCE).not.toContain('return <Slot />;');
    expect(SOURCE).toContain('FinanceScopeProvider');
    expect(SOURCE).not.toContain('useFinanceSetupStatus');
    expect(SOURCE).toContain('<FinanceRouteContent />');
  });

  it('normalizes the selected pathname before rendering the mounted tabs', () => {
    expect(SOURCE).toContain('normalizeFinancePath(pathname)');
    expect(SOURCE).toContain('pathname === path');
    expect(SOURCE).toContain('<Slot />');
    expect(SOURCE.match(/<Screen \/>/g)).toHaveLength(1);
    expect(SOURCE).not.toMatch(/persistentTabs\.map[\s\S]*?return <Screen/);
  });
});
