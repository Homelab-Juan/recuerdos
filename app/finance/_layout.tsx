import { FinanceShell } from '@/domains/finance/FinanceShell';
import { ProtectedRoute } from '@/lib/auth/authClient';

export default function FinanceLayout() {
  return (
    <ProtectedRoute>
      <FinanceShell />
    </ProtectedRoute>
  );
}
