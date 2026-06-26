// useLoanNotifications — wraps the listLoanNotifications query and
// the dismissLoanNotification mutation. The Planificacion banner
// and the Overview surface subscribe to this stream; dismissing a
// notification is via the returned callback.

import { useCallback, useMemo } from 'react';

import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api, type Id } from '@/lib/convex/queries';

export type LoanNotificationKind = 'loan_rate_review' | 'loan_rate_overdue';

export type LoanNotification = {
  _id: Id<'finance_notifications'>;
  userId: Id<'users'>;
  kind: LoanNotificationKind;
  loanId: Id<'finance_loans'>;
  dayKey: string;
  readAt?: number;
  dismissedAt?: number;
  createdAt: number;
};

export type UseLoanNotificationsResult = {
  isLoading: boolean;
  notifications: LoanNotification[];
  unreadCount: number;
  overdueCount: number;
};

export function useLoanNotifications(): UseLoanNotificationsResult {
  const data = useCachedQuery(api['finance/loans'].listLoanNotifications, {
    includeDismissed: false,
  });
  return useMemo<UseLoanNotificationsResult>(() => {
    const notifications = (data?.notifications ?? []) as LoanNotification[];
    return {
      isLoading: data === undefined,
      notifications,
      unreadCount: notifications.length,
      overdueCount: notifications.filter((n) => n.kind === 'loan_rate_overdue').length,
    };
  }, [data]);
}

export function useDismissLoanNotification() {
  const dismissMutation = useConvexMutation(api['finance/loans'].dismissLoanNotification);
  return useCallback(
    async (notificationId: Id<'finance_notifications'>) => {
      await dismissMutation({ notificationId });
    },
    [dismissMutation],
  );
}
