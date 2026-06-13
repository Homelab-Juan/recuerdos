import type { Id } from '@/convex/_generated/dataModel';
import { describe, expect, it } from 'vitest';

import {
    normalizeStoredState,
    normalizeWithGroups,
    toScopeQueryParams,
} from './financeScopeUtils';

const groupId = 'finance_group_1' as Id<'finance_groups'>;

describe('finance scope persistence', () => {
  it('preserves shared scope through storage normalization', () => {
    expect(normalizeStoredState({ scope: 'shared', groupId })).toEqual({
      scope: 'shared',
      groupId,
    });
  });

  it('keeps shared scope out of query params', () => {
    expect(toScopeQueryParams({ scope: 'shared', groupId })).toEqual({
      scope: 'shared',
    });
  });

  it('keeps backwards compatibility for stored all scope group ids', () => {
    expect(normalizeStoredState({ scope: 'all', groupId })).toEqual({
      scope: 'all',
      groupId,
    });
  });

  it('leaves shared scope untouched when groups change', () => {
    expect(normalizeWithGroups({ scope: 'shared' }, [])).toEqual({
      scope: 'shared',
    });
  });
});
