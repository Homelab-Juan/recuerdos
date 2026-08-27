import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'FinanceShell.tsx'), 'utf8');

describe('FinanceShell persistent routing contract', () => {
  it('mounts each finance tab once and toggles visibility from the URL', () => {
    expect(SOURCE).toContain('PersistentFinanceTabs');
    expect(SOURCE).toContain("display: pathname === path ? 'flex' : 'none'");
    expect(SOURCE).toContain('ResumenMovimientosScreen');
    expect(SOURCE).toContain('BudgetScreen');
    expect(SOURCE).toContain('WealthScreen');
    expect(SOURCE).toContain('RecurrentesScreen');
    expect(SOURCE).toContain('ConfigurationScreen');
  });

  it('uses Slot only for non-tab finance routes', () => {
    expect(SOURCE).toContain('isFinanceSecondaryPath(pathname) ? <Slot /> : null');
    expect(SOURCE).not.toContain('return <Slot />;');
    expect(SOURCE).toContain('FinanceScopeProvider');
    expect(SOURCE).toContain('useFinanceSetupStatus');
  });
});
