import { Card } from '@/ui/components/Card';
import { Body, Caption, TitleM } from '@/ui/components/Typography';
import { useTheme } from '@/ui/theme';
import React from 'react';
import { Pressable, View } from 'react-native';

type ListItemProps = {
  title: string;
  subtitle?: string;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  onPress?: () => void;
};

export function ListItem({ title, subtitle, leading, trailing, onPress }: ListItemProps) {
  const content = (
    <View className="flex-row items-center gap-3">
      {leading ? <View>{leading}</View> : null}
      <View className="flex-1">
        <TitleM numberOfLines={1}>{title}</TitleM>
        {subtitle ? <Caption color="subtext">{subtitle}</Caption> : null}
      </View>
      {trailing ? <View>{trailing}</View> : null}
    </View>
  );

  if (!onPress) {
    return <Card>{content}</Card>;
  }

  return (
    <Card>
      <Pressable onPress={onPress} className="min-h-11 justify-center">
        {content}
      </Pressable>
    </Card>
  );
}

type QuickActionCardProps = {
  icon: React.ReactNode;
  label: string;
  description?: string;
  onPress: () => void;
};

export function QuickActionCard({ icon, label, description, onPress }: QuickActionCardProps) {
  const { colors, tokens } = useTheme();

  return (
    <Pressable
      onPress={onPress}
      className="min-h-24 rounded-xl border p-4"
      style={{
        backgroundColor: colors.primarySoft,
        borderColor: colors.border,
        borderRadius: tokens.radius.lg,
      }}
    >
      <View className="mb-2 self-start">{icon}</View>
      <Body style={{ fontWeight: '600' }}>{label}</Body>
      {description ? <Caption color="subtext">{description}</Caption> : null}
    </Pressable>
  );
}
