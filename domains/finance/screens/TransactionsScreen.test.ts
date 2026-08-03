import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SCREEN = path.resolve(__dirname, 'TransactionsScreen.tsx');

const source = fs.readFileSync(SCREEN, 'utf-8');

describe('TransactionsScreen: shift cycle boundary write (doc 19, Component 3)', () => {
  it('invokes the shift with a plain { cycleId, deltaDays } argument (no Convex Id cast)', () => {
    expect(source).toContain('await shiftCycleBoundary({ cycleId, deltaDays })');
  });

  it('does not cast cycleId to any for the shift call', () => {
    expect(source).not.toContain('cycleId: cycleId as any');
  });

  it('does not reference the Convex cycleBoundaryShift mutation anywhere', () => {
    expect(source).not.toContain('api.finance.cycleBoundaryShift');
    expect(source).not.toContain('useConvexMutation');
  });

  it('receives shiftCycleBoundary from the local useFinanceTransactions hook', () => {
    expect(source).toContain('shiftCycleBoundary,');
    expect(source).toContain('} = useFinanceTransactions();');
  });

  it('renders boundary dates as standalone timeline sections without transactions', () => {
    expect(source).toContain('const boundarySections = [...cycleEndDayMap.keys()]');
    expect(source).toContain("!visibleDayKeys.has(dayKey)");
    expect(source).toContain('section.data.length > 0');
  });
});
