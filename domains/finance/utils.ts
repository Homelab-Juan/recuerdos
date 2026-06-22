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
  // Render the magnitude only — the sign is implied by the
  // context (P vs R, income vs expense, budget vs realized,
  // etc.) and the bare number reads cleaner in a dense list /
  // bubble / pillar card. Use `formatFinanceSignedAmount` or
  // `formatFinanceTransactionAmount` when the sign is
  // semantically required (e.g. ledger rows, inline ±delta).
  return `${formatFinanceAbsoluteAmount(value)} €`;
}

/**
 * Renders a budgeted amount for a year-grid cell. Zero is
 * rendered as the em-dash sentinel (consistent with
 * `PillarCardsView`'s count-meta empty handling) — the
 * year-grid spec says "0,00 €" is too loud for a sparse
 * matrix. Non-zero values use the standard
 * `formatFinanceAmount` formatter.
 */
export function formatCellAmount(value: number): string {
  return value === 0 ? '—' : formatFinanceAmount(value);
}

export function formatFinanceSignedAmount(value: number): string {
  return `${formatFinanceAbsoluteAmount(value)} €`;
}

export function formatFinanceTransactionAmount(amount: number, kind: FinanceTransactionKind): string {
  return `${formatFinanceAbsoluteAmount(amount)} €`;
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

// ── Category tree helpers ────────────────────────────────────────────────
//
// The category list is a flat array of rows (each carries its own
// `parentIds: Id[]`). For the picker UI we want a depth-first
// traversal so subcategories render visually nested under their
// parent.

export type FlatCategoryNode<T> = T & { depth: number };

const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

/**
 * Walks the flat category list as a depth-first tree.
 *
 *   Coche              (depth 0)
 *   ├ Gasolina         (depth 1)
 *   └ ITV              (depth 1)
 *   Alquiler           (depth 0)
 *   Nómina             (depth 0)
 *
 * Roots (no parentIds, or whose parent is missing from the list) come
 * first, sorted by name; siblings are sorted by name too. Cycles and
 * orphans are defensively guarded so the picker never gets stuck in a
 * loop on bad data.
 */
export function flattenCategoryTree<
  T extends { id: K; name: string; parentIds?: readonly K[] | null | undefined },
  K = string,
>(categories: readonly T[]): FlatCategoryNode<T>[] {
  const byId = new Map<K, T>();
  for (const c of categories) byId.set(c.id, c);

  const childrenByParent = new Map<K, T[]>();
  for (const c of categories) {
    const parents = c.parentIds ?? [];
    if (parents.length === 0) continue;
    const parentId = parents[0];
    if (!byId.has(parentId)) continue;
    const list = childrenByParent.get(parentId) ?? [];
    list.push(c);
    childrenByParent.set(parentId, list);
  }
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => collator.compare(a.name, b.name));
  }

  const roots = categories
    .filter((c) => {
      const parents = c.parentIds ?? [];
      if (parents.length === 0) return true;
      return !byId.has(parents[0]);
    })
    .slice()
    .sort((a, b) => collator.compare(a.name, b.name));

  const out: FlatCategoryNode<T>[] = [];
  const seen = new Set<K>();
  const visit = (node: T, depth: number) => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    out.push({ ...node, depth });
    const children = childrenByParent.get(node.id);
    if (!children) return;
    for (const child of children) visit(child, depth + 1);
  };
  for (const root of roots) visit(root, 0);

  // Defensive: append any rows the tree walk missed (e.g. a cycle root
  // that wasn't classified as a root because its parentId pointed back
  // at itself). They render as flat depth-0 rows so the user can still
  // pick them.
  for (const c of categories) {
    if (!seen.has(c.id)) {
      out.push({ ...c, depth: 0 });
    }
  }
  return out;
}
