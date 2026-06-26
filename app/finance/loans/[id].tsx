import { useLocalSearchParams } from 'expo-router';

import { LoanDetailScreen } from '@/domains/finance';
import type { Id } from '@/lib/convex/queries';

export default function LoanDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  if (!id) return null;
  return <LoanDetailScreen loanId={id as Id<'finance_loans'>} />;
}
