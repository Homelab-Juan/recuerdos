import { describe, expect, it } from 'vitest';
import { resolvePathname } from './router';
import type { DomainKey } from './registry';

function matched(pathname: string, last: DomainKey | null = null) {
  const resolved = resolvePathname(pathname, last);
  if (resolved.kind !== 'match') throw new Error(`expected match for ${pathname}`);
  return resolved.match;
}

describe('resolvePathname', () => {
  it('matches registry sections exactly', () => {
    const m = matched('/finance/transactions');
    expect(m.path).toBe('/finance/transactions');
    expect(m.domainKey).toBe('finance');
    expect(m.section.key).toBe('transactions');
    expect(m.redirectedFrom).toBeUndefined();
    expect(matched('/health/trends').domainKey).toBe('health');
    expect(matched('/training/workouts').domainKey).toBe('training');
    expect(matched('/training/workouts').section.key).toBe('workouts');
    expect(matched('/settings').domainKey).toBe('global');
    expect(matched('/finance/settings').section.key).toBe('settings');
  });

  it('redirects / to the last-used domain summary, else finance', () => {
    expect(matched('/').path).toBe('/finance/summary');
    expect(matched('/', 'health').path).toBe('/health/summary');
    expect(matched('/', 'training').path).toBe('/training/summary');
    expect(matched('/').redirectedFrom).toBe('/');
  });

  it('redirects bare domain roots to their summary', () => {
    expect(matched('/finance').path).toBe('/finance/summary');
    expect(matched('/health').path).toBe('/health/summary');
    expect(matched('/training').path).toBe('/training/summary');
  });

  it('redirects unknown paths to the finance summary', () => {
    const m = matched('/nope/deep');
    expect(m.path).toBe('/finance/summary');
    expect(m.redirectedFrom).toBe('/nope/deep');
  });

  it('normalizes trailing slashes', () => {
    expect(matched('/health/trends/').path).toBe('/health/trends');
    expect(matched('/finance/').path).toBe('/finance/summary');
  });

  it('never swallows /invite/:token (pre-match sentinel)', () => {
    expect(resolvePathname('/invite/abc123', null)).toEqual({ kind: 'invite' });
    expect(resolvePathname('/invite', 'health')).toEqual({ kind: 'invite' });
  });
});
