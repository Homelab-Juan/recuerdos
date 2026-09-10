import { ConvexError } from 'convex/values';
import { afterEach, describe, expect, it } from 'vitest';

import { setLocale, t } from '@/i18n';
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';

afterEach(() => {
  setLocale('es');
});

describe('resolveErrorMessage', () => {
  it('maps a known ConvexError code to the active locale', () => {
    setLocale('es');
    expect(resolveErrorMessage(new ConvexError({ code: 'unauthenticated' }))).toBe(
      t('errors.unauthenticated'),
    );

    setLocale('en');
    expect(resolveErrorMessage(new ConvexError({ code: 'unauthenticated' }))).toBe(
      t('errors.unauthenticated'),
    );
  });

  it('falls back to a localized generic message for unknown codes and raw errors', () => {
    setLocale('es');
    expect(resolveErrorMessage(new ConvexError({ code: 'not_a_real_code' }))).toBe(t('errors.generic'));

    setLocale('en');
    expect(resolveErrorMessage(new Error('raw Convex stack trace'))).toBe(t('errors.generic'));
  });
});
