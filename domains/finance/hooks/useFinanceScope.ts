import { useContext } from 'react';

import { FinanceScopeContext } from '../context/FinanceScopeProvider';

export function useFinanceScope() {
  const context = useContext(FinanceScopeContext);
  if (!context) {
    throw new Error('useFinanceScope must be used within FinanceScopeProvider');
  }

  return context;
}
