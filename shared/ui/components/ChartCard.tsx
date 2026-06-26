import { Card } from '@/shared/ui/components/Card';
import { Caption, TitleM } from '@/shared/ui/components/Typography';
import React from 'react';
import { View } from 'react-native';

type ChartCardProps = {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
};

export function ChartCard({ title, subtitle, children }: ChartCardProps) {
  return (
    <Card>
      <Card.Header>
        <TitleM>{title}</TitleM>
        {subtitle ? <Caption color="subtext">{subtitle}</Caption> : null}
      </Card.Header>
      <Card.Content>
        <View className="min-h-24">{children}</View>
      </Card.Content>
    </Card>
  );
}
