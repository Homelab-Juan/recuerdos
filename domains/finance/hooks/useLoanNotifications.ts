import { useCallback, useEffect, useMemo, useState } from 'react';

import { useCurrentUserId } from '@/lib/auth';
import { useWriteCount } from '@/lib/repositories/writeCounter';
import { loanNotificationRepository } from '@/lib/repositories';

import type { LoanNotificationLite } from './useLoanDetail';

export type LoanNotificationKind = 'loan_rate_review' | 'loan_rate_overdue';

export type UseLoanNotificationsResult = {
  isLoading: boolean;
  notifications: LoanNotificationLite[];
  unreadCount: number;
  overdueCount: number;
};

export function useLoanNotifications(): UseLoanNotificationsResult {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount(['finance_notifications', 'finance_loans']);
  const [notifications, setNotifications] = useState<LoanNotificationLite[] | undefined>(undefined);

  const load = useCallback(async () => {
    if (!userId) {
      setNotifications([]);
      return;
    }
    const rows = await loanNotificationRepository.listNotifications(userId, false);
    setNotifications(
      rows.map((n) => ({
        _id: n.id,
        kind: n.kind,
        dayKey: n.dayKey,
        ...(n.readAt != null ? { readAt: n.readAt } : {}),
        ...(n.dismissedAt != null ? { dismissedAt: n.dismissedAt } : {}),
      })),
    );
  }, [userId]);

  useEffect(() => {
    setNotifications(undefined);
    load();
  }, [load, writeCount]);

  const result = useMemo<UseLoanNotificationsResult>(() => {
    const list = notifications ?? [];
    return {
      isLoading: notifications === undefined,
      notifications: list,
      unreadCount: list.length,
      overdueCount: list.filter((n) => n.kind === 'loan_rate_overdue').length,
    };
  }, [notifications]);

  return result;
}

export function useDismissLoanNotification() {
  return useCallback(
    async (notificationId: string) => {
      await loanNotificationRepository.dismiss(notificationId);
    },
    [],
  );
}
