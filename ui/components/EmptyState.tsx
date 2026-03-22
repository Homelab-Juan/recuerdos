import { Button } from '@/ui/components/Button';
import { Caption, TitleM } from '@/ui/components/Typography';
import { useTheme } from '@/ui/theme';
import React from 'react';
import { View } from 'react-native';

type EmptyStateProps = {
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: React.ReactNode;
};

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  icon,
}: EmptyStateProps) {
  const { colors, tokens } = useTheme();

  return (
    <View
      className="items-center gap-3 px-5 py-6"
      style={{
        borderRadius: tokens.radius.lg,
        borderWidth: 2,
        borderStyle: 'dashed',
        borderColor: colors.border,
        backgroundColor: colors.card,
      }}
    >
      {icon}
      <TitleM align="center">{title}</TitleM>
      {description ? <Caption color="subtext" align="center">{description}</Caption> : null}
      {actionLabel && onAction ? (
        <View className="self-center">
          <Button label={actionLabel} variant="secondary" onPress={onAction} fullWidth={false} />
        </View>
      ) : null}
    </View>
  );
}
