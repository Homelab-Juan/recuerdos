import { getLocale, t } from '@/i18n';

import type { FinanceTransactionKind } from './types/finance.types';

export const FINANCE_TRANSACTION_ICONS: Record<string, string> = {
  income: '💼',
  expense: '🛒',
  transfer: '↔️',
  initial_balance: '🏁',
  Alimentación: '🛒',
  Transporte: '⛽',
  Nómina: '💼',
  Gasolina: '⛽',
};

const FINANCE_AMOUNT_FORMATTER = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatFinanceDateParts(dayKey: string): Date | null {
  const [year, month, day] = dayKey.split('-').map((part) => Number.parseInt(part, 10));
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null;
  }

  return new Date(year, month - 1, day);
}

function formatFinanceAbsoluteAmount(value: number): string {
  return FINANCE_AMOUNT_FORMATTER.format(Math.abs(value));
}

export function formatFinanceAmount(value: number): string {
  const abs = formatFinanceAbsoluteAmount(value);
  const sign = value < 0 ? '-' : '';
  return `${sign}${abs} €`;
}

export function formatFinanceSignedAmount(value: number): string {
  const abs = formatFinanceAbsoluteAmount(value);
  if (value > 0) return `+${abs} €`;
  if (value < 0) return `-${abs} €`;
  return `0,00 €`;
}

export function formatFinanceTransactionAmount(amount: number, kind: FinanceTransactionKind): string {
  const abs = formatFinanceAbsoluteAmount(amount);
  if (kind === 'income') return `+${abs} €`;
  if (kind === 'expense') return `-${abs} €`;
  return `${abs} €`;
}

export function formatFinanceMonthLabel(monthKey: string, format: 'short' | 'long' | 'picker' = 'long'): string {
  const [year, monthNumber] = monthKey.split('-').map((part) => Number.parseInt(part, 10));
  if (!Number.isFinite(year) || !Number.isFinite(monthNumber)) return monthKey;

  const date = new Date(year, monthNumber - 1, 1);
  const locale = getLocale();
  const yearStr = new Intl.DateTimeFormat(locale, { year: 'numeric' }).format(date);
  const yearShort = String(year).slice(-2);

  if (format === 'picker') {
    // Compact picker format: "Junio" for the current year, "Dic/25" for
    // any other year. Month name uses a capitalised first letter; we use
    // the short (3-letter) form for past / future years so they fit in
    // the picker's narrow pill.
    const currentYear = new Date().getFullYear();
    if (year === currentYear) {
      const raw = new Intl.DateTimeFormat(locale, { month: 'long' }).format(date);
      return raw.charAt(0).toLocaleUpperCase(locale) + raw.slice(1);
    }
    const raw = new Intl.DateTimeFormat(locale, { month: 'short' }).format(date);
    const short = raw.charAt(0).toLocaleUpperCase(locale) + raw.slice(1);
    return `${short}/${yearShort}`;
  }

  const monthName = new Intl.DateTimeFormat(locale, { month: format }).format(date);

  return locale === 'es' && format === 'long'
    ? `${monthName} de ${yearStr}`
    : `${monthName} ${yearStr}`;
}

export function formatFinanceRelativeDay(dayKey: string): string {
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

  if (dayKey === today) return t('common.day_today');
  if (dayKey === yesterday) return t('finance.yesterday');

  const date = formatFinanceDateParts(dayKey);
  if (!date) return dayKey;

  return new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short' }).format(date);
}

export function formatFinanceDayHeaderLabel(dayKey: string): string {
  const date = formatFinanceDateParts(dayKey);
  if (!date) return dayKey;

  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const shortDate = new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short' }).format(date);

  if (dayKey === today || dayKey === yesterday) {
    return `${formatFinanceRelativeDay(dayKey).toUpperCase()} · ${shortDate}`;
  }

  return shortDate;
}

export function getFinanceTransactionIcon(categoryName: string | undefined, kind: FinanceTransactionKind): string {
  return FINANCE_TRANSACTION_ICONS[categoryName ?? ''] ?? FINANCE_TRANSACTION_ICONS[kind] ?? '💳';
}

export function toDayKey(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function formatEUR(value: number): string {
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 2,
  }).format(value);
}
