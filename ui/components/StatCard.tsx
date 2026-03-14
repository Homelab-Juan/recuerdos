import { Card } from '@/ui/components/Card';
import { Body, Caption, TitleM } from '@/ui/components/Typography';
import { useTheme } from '@/ui/theme';
import React from 'react';
import { View } from 'react-native';

type StatCardProps = {
  label: string;
  value: string;
  hint?: string;
  progress?: number;
};

export function StatCard({ label, value, hint, progress }: StatCardProps) {
  const { colors } = useTheme();
  const safeProgress = progress === undefined ? undefined : Math.min(100, Math.max(0, progress));

  return (
    <Card>
      <Card.Content>
        <Caption color="subtext">{label}</Caption>
        <TitleM>{value}</TitleM>
        {hint ? <Body color="subtext">{hint}</Body> : null}
        {safeProgress !== undefined ? (
          <View className="mt-3 h-2.5 overflow-hidden rounded-full" style={{ backgroundColor: colors.primarySoft }}>
            <View className="h-full rounded-full" style={{ width: `${safeProgress}%`, backgroundColor: colors.success }} />
          </View>
        ) : null}
      </Card.Content>
    </Card>
  );
}
