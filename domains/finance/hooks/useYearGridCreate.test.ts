/// <reference types="vite/client" />

import { describe, expect, it } from 'vitest';

import { reduceYearGridCreate, type YearGridCreateStep } from './useYearGridCreate';

const IDLE: YearGridCreateStep = { kind: 'idle' };

function apply(
  start: YearGridCreateStep,
  steps: Array<Parameters<typeof reduceYearGridCreate>[1]>,
): YearGridCreateStep {
  let s = start;
  for (const action of steps) {
    s = reduceYearGridCreate(s, action);
  }
  return s;
}

describe('reduceYearGridCreate (year-grid + entry point)', () => {
  it('starts in the idle step', () => {
    expect(IDLE).toEqual({ kind: 'idle' });
  });

  it('openPillarScoped(income) lands directly in fixed-form (no type picker)', () => {
    const result = apply(IDLE, [{ type: 'openPillarScoped', pillar: 'income' }]);
    expect(result).toEqual({ kind: 'fixed-form', pillar: 'income' });
  });

  it('openPillarScoped(expense) lands directly in fixed-form (no type picker)', () => {
    const result = apply(IDLE, [{ type: 'openPillarScoped', pillar: 'expense' }]);
    expect(result).toEqual({ kind: 'fixed-form', pillar: 'expense' });
  });

  it('openPillarScoped(savings) lands in type (the user must choose recurring vs goal)', () => {
    const result = apply(IDLE, [{ type: 'openPillarScoped', pillar: 'savings' }]);
    expect(result).toEqual({ kind: 'type', pillar: 'savings' });
  });

  it('openPillarScoped(investment) lands directly in fixed-form', () => {
    const result = apply(IDLE, [{ type: 'openPillarScoped', pillar: 'investment' }]);
    expect(result).toEqual({ kind: 'fixed-form', pillar: 'investment' });
  });

  it('chooseType(fixed) advances savings type step to fixed-form', () => {
    const result = apply(IDLE, [
      { type: 'openPillarScoped', pillar: 'savings' },
      { type: 'chooseType', kind: 'fixed' },
    ]);
    expect(result).toEqual({ kind: 'fixed-form', pillar: 'savings' });
  });

  it('chooseType(goal) advances savings type step to goal-form', () => {
    const result = apply(IDLE, [
      { type: 'openPillarScoped', pillar: 'savings' },
      { type: 'chooseType', kind: 'goal' },
    ]);
    expect(result).toEqual({ kind: 'goal-form', pillar: 'savings' });
  });

  it('investment cannot transition to a goal form', () => {
    const result = reduceYearGridCreate(
      { kind: 'fixed-form', pillar: 'investment' },
      { type: 'chooseType', kind: 'goal' },
    );
    expect(result).toEqual({ kind: 'fixed-form', pillar: 'investment' });
  });

  it('chooseType is a no-op when not on the type step', () => {
    const result = apply(IDLE, [
      { type: 'openPillarScoped', pillar: 'income' },
      { type: 'chooseType', kind: 'goal' },
    ]);
    expect(result).toEqual({ kind: 'fixed-form', pillar: 'income' });
  });

  it('back from fixed-form (income) goes to idle (skipping type)', () => {
    const result = apply(IDLE, [
      { type: 'openPillarScoped', pillar: 'income' },
      { type: 'back' },
    ]);
    expect(result).toEqual({ kind: 'idle' });
  });

  it('back from fixed-form (savings) goes to type', () => {
    const result = apply(IDLE, [
      { type: 'openPillarScoped', pillar: 'savings' },
      { type: 'chooseType', kind: 'fixed' },
      { type: 'back' },
    ]);
    expect(result).toEqual({ kind: 'type', pillar: 'savings' });
  });

  it('back from goal-form (savings) goes to type', () => {
    const result = apply(IDLE, [
      { type: 'openPillarScoped', pillar: 'savings' },
      { type: 'chooseType', kind: 'goal' },
      { type: 'back' },
    ]);
    expect(result).toEqual({ kind: 'type', pillar: 'savings' });
  });

  it('back from type (savings) goes to idle', () => {
    const result = apply(IDLE, [
      { type: 'openPillarScoped', pillar: 'savings' },
      { type: 'back' },
    ]);
    expect(result).toEqual({ kind: 'idle' });
  });

  it('back from idle is a no-op (stays idle)', () => {
    expect(reduceYearGridCreate(IDLE, { type: 'back' })).toEqual(IDLE);
  });

  it('close() resets to idle from any step', () => {
    const result = apply(IDLE, [
      { type: 'openPillarScoped', pillar: 'savings' },
      { type: 'chooseType', kind: 'goal' },
      { type: 'close' },
    ]);
    expect(result).toEqual({ kind: 'idle' });
  });

  it('reopening after close picks up a fresh step (no stale state)', () => {
    const result = apply(IDLE, [
      { type: 'openPillarScoped', pillar: 'income' },
      { type: 'close' },
      { type: 'openPillarScoped', pillar: 'savings' },
    ]);
    expect(result).toEqual({ kind: 'type', pillar: 'savings' });
  });
});
