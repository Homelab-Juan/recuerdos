/**
 * Locale-aware formatting for the diary.
 *
 * Kept apart from `journal.ts` and `planning.ts` so a stored entry carries data
 * and never a formatted string: the user can switch language and the whole
 * journal re-reads in the new one without being re-synthesised. The locale
 * mapping matches `lib/ai/v2/conversation/replies.ts` so the diary and the coach
 * never disagree about how a figure looks.
 */
import { getLocale } from '@/i18n';

export type DiaryLocale = 'es' | 'en';

export function diaryLocale(): DiaryLocale {
  return getLocale();
}

function numberLocaleOf(locale: DiaryLocale): string {
  return locale === 'en' ? 'en-GB' : 'es-ES';
}

export function formatDiaryNumber(value: number, locale: DiaryLocale = diaryLocale()): string {
  return new Intl.NumberFormat(numberLocaleOf(locale), { maximumFractionDigits: 1 }).format(value);
}

export function formatDiaryMoney(value: number, locale: DiaryLocale = diaryLocale()): string {
  return new Intl.NumberFormat(numberLocaleOf(locale), {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 2,
  }).format(value);
}
