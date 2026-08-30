import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = readFileSync(
  fileURLToPath(new URL('./ResumenMovimientosScreen.tsx', import.meta.url)),
  'utf8',
);

describe('ResumenMovimientosScreen bottom sections contract', () => {
  it('imports the cross-domain activity aggregator and shared UI primitives', () => {
    expect(source).toMatch(/from\s+['"]@\/domains\/activity['"]/);
    expect(source).toMatch(/useActivityOverview/);
    expect(source).toMatch(/DataCardSection/);
    expect(source).toMatch(/from\s+['"]@\/shared\/ui\/theme['"]/);
    expect(source).toMatch(/from\s+['"]@\/shared\/hooks['"]/);
    expect(source).toMatch(/getTodayKey/);
  });

  it('renders <OverviewScreen /> alongside the new sections', () => {
    expect(source).toContain('<OverviewScreen');
  });

  it('renders the ACTIVIDAD section header via i18n', () => {
    expect(source).toContain('finance.activity_title');
  });

  it('renders the ACCIONES RÁPIDAS section header via i18n', () => {
    expect(source).toContain('finance.quick_actions_title');
  });

  it('opens the new-transaction modal via the existing transactionsRef', () => {
    expect(source).toContain('transactionsRef.current?.openNewTransaction');
    expect(source).toMatch(/router\.push\(['"]\/finance\/transactions/);
  });

  it('uses the home-tab scope-isolation pattern for activity metrics', () => {
    expect(source).toMatch(/activeScopeUserId/);
    expect(source).toMatch(/scopeIsCurrent/);
    expect(source).toContain("'—'");
  });

  it('has no hardcoded Spanish literals', () => {
    expect(source).not.toContain('"ACTIVIDAD"');
    expect(source).not.toContain('"ACCIONES RÁPIDAS"');
    expect(source).not.toContain('"Añadir transacción"');
  });
});