import { describe, it, expect } from 'vitest';
import path from 'path';
import fs from 'fs';

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

describe('Module structure', () => {
  it('useViewer hook lives in lib/auth (auth identity, not a shared hook)', () => {
    expect(fs.existsSync(path.join(PROJECT_ROOT, 'lib/auth/useViewer.ts'))).toBe(true);
  });

  it('useHomeData hook exists in domain', () => {
    expect(fs.existsSync(path.join(PROJECT_ROOT, 'domains/home/hooks/useHomeData.ts'))).toBe(true);
  });

  it('useUserSettings hook exists in domain', () => {
    expect(fs.existsSync(path.join(PROJECT_ROOT, 'domains/settings/hooks/useUserSettings.ts'))).toBe(true);
  });

  it('Domain registry exists', () => {
    expect(fs.existsSync(path.join(PROJECT_ROOT, 'domains/index.ts'))).toBe(true);
  });

  it('ExerciseForm exists in workouts domain', () => {
    expect(fs.existsSync(path.join(PROJECT_ROOT, 'domains/workouts/components/ExerciseForm.tsx'))).toBe(true);
  });
});

describe('Domain registry exports', () => {
  it('domains/index.ts exports getDomain', () => {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, 'domains/index.ts'), 'utf-8');
    expect(content).toContain('export function getDomain');
  });

  it('domains/index.ts exports getAllDomains', () => {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, 'domains/index.ts'), 'utf-8');
    expect(content).toContain('export function getAllDomains');
  });

  it('domains/index.ts has workouts config', () => {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, 'domains/index.ts'), 'utf-8');
    expect(content).toContain("id: 'workouts'");
    expect(content).toContain("route: '/workouts'");
  });

  it('domains/index.ts has health config', () => {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, 'domains/index.ts'), 'utf-8');
    expect(content).toContain("id: 'health'");
    expect(content).toContain("route: '/health'");
  });

  it('domains/index.ts has finance config', () => {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, 'domains/index.ts'), 'utf-8');
    expect(content).toContain("id: 'finance'");
    expect(content).toContain("route: '/finance'");
  });
});

describe('Hook exports', () => {
  it('useHomeData exports DomainCard type from domain', () => {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, 'domains/home/hooks/useHomeData.ts'), 'utf-8');
    expect(content).toContain('export type DomainCard');
    expect(content).toContain('export function useHomeData');
  });

  it('useUserSettings exports useUserSettings function from domain', () => {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, 'domains/settings/hooks/useUserSettings.ts'), 'utf-8');
    expect(content).toContain('export function useUserSettings');
  });

  it('hooks/index exports only generic shared hooks (no domain leakage)', () => {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, 'shared/hooks/index.ts'), 'utf-8');
    expect(content).toContain("export { useFontScale }");
    // The responsive-layout barrel is a generic shared module (DA2/XA2
    // renditions depend on `useWideLayout` + `useResponsiveLayout`).
    expect(content).toContain("export { isWideLayoutWidth, useResponsiveLayout, useWideLayout, WIDE_LAYOUT_BREAKPOINT } from './useResponsiveLayout'");
    // The shared barrel must not re-export feature/domain hooks.
    expect(content).not.toContain('useHomeData');
    expect(content).not.toContain('useUserSettings');
    expect(content).not.toContain('@/domains/');
  });
});

describe('Route patterns', () => {
  it('app/workouts/index.tsx wraps WorkoutsRoutinesScreen (merged workouts + routines)', () => {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, 'app/workouts/index.tsx'), 'utf-8');
    expect(content).toContain("import { WorkoutsRoutinesScreen } from '@/domains/activity'");
  });

  it('app/health/index.tsx wraps HealthScreen (merged dashboard + history + settings)', () => {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, 'app/health/index.tsx'), 'utf-8');
    expect(content).toContain("import { HealthScreen } from '@/domains/health'");
  });

  it('FinanceShell owns the persistent finance overview screen', () => {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, 'app/finance/index.tsx'), 'utf-8');
    const shell = fs.readFileSync(path.join(PROJECT_ROOT, 'domains/finance/FinanceShell.tsx'), 'utf-8');
    expect(content).toContain('return null');
    expect(shell).toContain('ResumenMovimientosScreen');
  });

  it('app/finance/transactions.tsx no longer exists (merged into SwipeableTabs)', () => {
    expect(fs.existsSync(path.join(PROJECT_ROOT, 'app/finance/transactions.tsx'))).toBe(false);
  });

  it('app/routines/ no longer exists (merged into WorkoutsRoutinesScreen)', () => {
    expect(fs.existsSync(path.join(PROJECT_ROOT, 'app/routines/index.tsx'))).toBe(false);
  });

  it('app/health/history.tsx no longer exists (merged into HealthScreen)', () => {
    expect(fs.existsSync(path.join(PROJECT_ROOT, 'app/health/history.tsx'))).toBe(false);
  });

  it('app/health/settings.tsx no longer exists (merged into HealthScreen)', () => {
    expect(fs.existsSync(path.join(PROJECT_ROOT, 'app/health/settings.tsx'))).toBe(false);
  });
});

describe('Screen complexity', () => {
  it('app/workouts/index.tsx is thin (under 15 lines)', () => {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, 'app/workouts/index.tsx'), 'utf-8');
    const lines = content.split('\n').filter(l => l.trim()).length;
    expect(lines).toBeLessThan(15);
  });

  it('app/routines/ no longer has a standalone route (merged into WorkoutsRoutinesScreen)', () => {
    expect(fs.existsSync(path.join(PROJECT_ROOT, 'app/routines/index.tsx'))).toBe(false);
  });
});
