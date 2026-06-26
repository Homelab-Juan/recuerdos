import type { FinanceTransactionKind } from '../types/finance.types';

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

export function getFinanceTransactionIcon(categoryName: string | undefined, kind: FinanceTransactionKind): string {
  return FINANCE_TRANSACTION_ICONS[categoryName ?? ''] ?? FINANCE_TRANSACTION_ICONS[kind] ?? '💳';
}
