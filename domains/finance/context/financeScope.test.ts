import { describe, expect, it } from 'vitest';

import {
  normalizeStoredState,
  normalizeWithGroups,
  toScopeQueryParams,
} from './financeScopeUtils';

describe('finance scope persistence', () => {
  it('normalizes shared scope to personal (scope retired)', () => {
    expect(normalizeStoredState({ scope: 'shared' })).toEqual({
      scope: 'personal',
    });
  });

  it('keeps shared scope out of query params (maps to personal)', () => {
    expect(toScopeQueryParams({ scope: 'shared' })).toEqual({
      scope: 'personal',
    });
  });

  it('normalizes stored all scope correctly', () => {
    expect(normalizeStoredState({ scope: 'all' })).toEqual({
      scope: 'all',
    });
  });

  it('leaves shared scope untouched when groups change', () => {
    expect(normalizeWithGroups({ scope: 'shared' }, [])).toEqual({
      scope: 'shared',
    });
  });
});
