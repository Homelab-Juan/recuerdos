import { t } from '@/i18n';

import type { FinanceCategoryType } from '../types/finance.types';

const CATEGORY_TYPE_LABEL_KEYS: Record<FinanceCategoryType, string> = {
  income: 'finance.category_type_income',
  expense: 'finance.category_type_expense',
  saving: 'finance.category_type_saving',
  loan: 'finance.category_type_loan',
  investment: 'finance.category_type_investment',
};

export function getFinanceCategoryTypeLabel(type: FinanceCategoryType) {
  return t(CATEGORY_TYPE_LABEL_KEYS[type]);
}
