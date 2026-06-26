import { ConvexError } from 'convex/values';

import { t } from '@/i18n';

/**
 * Resolves a thrown error into a localized, user-facing message.
 *
 * Backend functions throw stable error codes via
 * `ConvexError({ code: '<code>' })`. This helper maps that code to
 * `errors.<code>` in the active locale, falling back to a generic
 * localized message for unknown or uncoded errors. It never surfaces a
 * raw (potentially untranslated) backend string to the user.
 */
export function resolveErrorMessage(error: unknown): string {
  const data = error instanceof ConvexError ? (error.data as unknown) : undefined;

  if (data && typeof data === 'object' && 'code' in data) {
    const code = String((data as { code: unknown }).code);
    const key = `errors.${code}`;
    const message = t(key);
    // `t` returns the path itself when the key is missing.
    if (message !== key) return message;
  }

  return t('errors.generic');
}
