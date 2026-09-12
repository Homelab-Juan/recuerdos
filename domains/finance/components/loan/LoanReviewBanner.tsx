import { getLocale, t } from '@/i18n';
import { Body, Button } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { AlertTriangle, Bell } from 'lucide-react-native';
import React from 'react';
import { View } from 'react-native';

type LoanReviewBannerKind = 'loan_rate_review' | 'loan_rate_overdue';

type LoanReviewBannerProps = {
  kind: LoanReviewBannerKind;
  dayKey: string;
  onAccept?: () => void;
  onDismiss?: () => void;
};

function daysUntil(dayKey: string): number {
  const today = new Date();
  const target = new Date(`${dayKey}T00:00:00Z`);
  const diffMs = target.getTime() - today.getTime();
  return Math.round(diffMs / 86_400_000);
}

export function LoanReviewBanner({ kind, dayKey, onAccept, onDismiss }: LoanReviewBannerProps) {
  // useTheme remainder: lucide icon color props take strings, not vars;
  // radius tokens are structural, not colors.
  const { colors, tokens } = useTheme();
  const days = daysUntil(dayKey);

  const isOverdue = kind === 'loan_rate_overdue' || days < 0;
  const label = isOverdue
    ? t('finance.loan_review_overdue', { days: Math.abs(days) })
    : t('finance.loan_review_due_in', { days });

  const tint = isOverdue
    ? colors.danger ?? colors.border
    : colors.actionEdit;
  const toneClass = isOverdue
    ? 'border-danger bg-danger-soft'
    : 'border-action-edit bg-primary-soft';

  return (
    <View
      className={toneClass}
      style={{
        borderRadius: tokens.radius.md,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderWidth: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
      }}
    >
      {isOverdue ? (
        <AlertTriangle size={18} color={tint} />
      ) : (
        <Bell size={18} color={tint} />
      )}
      <View style={{ flex: 1 }}>
        <Body style={{ fontWeight: '600' }}>{t('finance.loan_rate_review')}</Body>
        <Body style={{ fontSize: 12, opacity: 0.85 }}>{label}</Body>
      </View>
      {onAccept ? (
        <Button label={t('finance.loan_rate_review')} onPress={onAccept} variant="secondary" />
      ) : null}
      {onDismiss ? (
        <Button
          label={isOverdue ? t('common.save') : t('common.cancel')}
          onPress={onDismiss}
          variant="secondary"
        />
      ) : null}
    </View>
  );
}
