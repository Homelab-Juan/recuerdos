import { describe, expect, it } from 'vitest';
import { NonRetriableError } from '@tanstack/offline-transactions';
import { isNonRetriableStatus, toMutationError } from './classify';

describe('PoC retry classification', () => {
  it('treats conflicts and validation failures as permanent', () => {
    expect(isNonRetriableStatus(409)).toBe(true);
    expect(isNonRetriableStatus(422)).toBe(true);
    expect(toMutationError(409)).toBeInstanceOf(NonRetriableError);
    expect(toMutationError(422)).toBeInstanceOf(NonRetriableError);
  });

  it('treats transient statuses as retriable', () => {
    for (const status of [408, 429, 500, 503]) {
      expect(isNonRetriableStatus(status)).toBe(false);
      expect(toMutationError(status)).not.toBeInstanceOf(NonRetriableError);
    }
  });

  it('treats other 4xx as permanent for this contract', () => {
    expect(isNonRetriableStatus(400)).toBe(true);
    expect(isNonRetriableStatus(404)).toBe(true);
  });
});
