import { describe, expect, it } from 'vitest';

import {
    normalizeStoredState,
    normalizeWithGroups,
    toScopeQueryParams,
} from './financeScopeUtils';

describe('finance scope persistence', () => {
  it('preserves shared scope through storage normalization', () => {
    expect(normalizeStoredState({ scope: 'shared', groupId: 'finance_group_1' })).toEqual({
      scope: 'shared',
      groupId: 'finance_group_1',
    });
  });

  it('keeps shared scope out of query params', () => {
    expect(toScopeQueryParams({ scope: 'shared', groupId: 'finance_group_1' })).toEqual({
      scope: 'shared',
    });
  });

  it('keeps backwards compatibility for stored all scope group ids', () => {
    expect(normalizeStoredState({ scope: 'all', groupId: 'finance_group_1' })).toEqual({
      scope: 'all',
      groupId: 'finance_group_1',
    });
  });

  it('leaves shared scope untouched when groups change', () => {
    expect(normalizeWithGroups({ scope: 'shared' }, [])).toEqual({
      scope: 'shared',
    });
  });
});
