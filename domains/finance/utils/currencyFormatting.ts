import type { FinanceTransactionKind } from '../types/finance.types';

const FINANCE_AMOUNT_FORMATTER = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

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

/**
 * Renders a signed value preserving the sign, using es-ES locale.
 * Negative values render as `-1.500,00 €`. Zero renders as `0,00 €`.
 */
export function formatFinanceSignedAmount(value: number): string {
  return `${FINANCE_AMOUNT_FORMATTER.format(value)} €`;
}

export function formatFinanceTransactionAmount(amount: number, kind: FinanceTransactionKind): string {
  return `${formatFinanceAbsoluteAmount(amount)} €`;
}

export function formatEUR(value: number): string {
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 2,
  }).format(value);
}
