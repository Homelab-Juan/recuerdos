import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'FinanceShell.tsx'), 'utf8');

describe('FinanceShell persistent routing contract', () => {
  it('warms one exact next-route data contract without mounting hidden screens', () => {
    expect(SOURCE).toContain('PersistentFinanceTabs');
    expect(SOURCE).toContain('const [mountedPaths, setMountedPaths]');
    expect(SOURCE).toContain('createNextRouteWarmJobs');
    expect(SOURCE).toContain('queryRuntime.prewarm(jobs, { concurrency: 1 })');
    expect(SOURCE).toContain('createBudgetTreePrewarmJob');
    expect(SOURCE).toContain('createWealthManagementPrewarmJob');
    expect(SOURCE).toContain('createPlanningPrewarmJobs');
    expect(SOURCE).toContain('createVisibleAccountsPrewarmJob');
    expect(SOURCE).toContain('Do not mount an invisible route');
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

  it('keeps the Slot navigator mounted and hides it on persistent tabs', () => {
    // Unmounting the Slot during secondary <-> persistent transitions makes
    // expo-router rewrite the URL to the parent route and can loop
    // ("Maximum update depth exceeded", F-R5).
    expect(SOURCE).toContain('<Slot />');
    expect(SOURCE).not.toContain('return <Slot />;');
    expect(SOURCE).not.toContain('? <Slot /> : null');
    expect(SOURCE).toContain('persistentTab ?');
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
