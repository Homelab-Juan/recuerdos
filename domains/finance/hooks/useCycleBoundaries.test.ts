import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const HOOK = path.resolve(__dirname, 'useCycleBoundaries.ts');

const source = fs.readFileSync(HOOK, 'utf-8');

describe('useCycleBoundaries: local-first shift write (doc 19, Component 3)', () => {
  it('no longer imports useConvexMutation', () => {
    expect(source).not.toContain('useConvexMutation');
  });

  it('no longer references the Convex cycleBoundaryShift mutation', () => {
    expect(source).not.toContain('api.finance.cycleBoundaryShift');
    expect(source).not.toContain('useConvexMutation');
  });

  it('no longer imports the api object from lib/convex/queries', () => {
    expect(source).not.toMatch(/import \{ [^}]*\bapi\b[^}]*\} from '@\/lib\/convex\/queries'/);
    expect(source).not.toMatch(/from '@\/lib\/convex\/mutations'/);
  });

  it('imports billingCycleRepository and calls shiftCycleEndDay through it', () => {
    expect(source).toContain("import { billingCycleRepository, type CycleBoundaryRow } from '@/lib/repositories/finance/billingCycleRepository'");
    expect(source).toContain('billingCycleRepository.shiftCycleEndDay(');
  });

  it('keeps the local reads on billingCycleRepository.listBoundaries', () => {
    expect(source).toContain('billingCycleRepository.listBoundaries(');
  });

  it('gates the shift write behind useCurrentUserId', () => {
    expect(source).toContain("import { useCurrentUserId } from '@/lib/auth'");
    expect(source).toContain("if (!userId) throw new Error('Not authenticated')");
  });
});
