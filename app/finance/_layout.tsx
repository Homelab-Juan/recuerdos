import { FinanceScopeProvider } from '@/domains/finance/context/FinanceScopeProvider';
import { ProtectedRoute } from '@/lib/auth/authClient';
import { Slot } from 'expo-router';

export default function FinanceLayout() {
  return (
    <ProtectedRoute>
      <FinanceScopeProvider>
        <Slot />
      </FinanceScopeProvider>
    </ProtectedRoute>
  );
}
