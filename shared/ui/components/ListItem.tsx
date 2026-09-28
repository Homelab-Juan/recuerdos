import { Card } from '@/shared/ui/components/Card';
import { Body, Caption, TitleM } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { Pressable, type StyleProp, View, type ViewStyle } from 'react-native';

type ListItemProps = {
  title: string;
  subtitle?: string;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  onPress?: () => void;
  testID?: string;
  /** Overrides the announced name; defaults to title + subtitle. */
  accessibilityLabel?: string;
};

export function ListItem({
  title,
  subtitle,
  leading,
  trailing,
  onPress,
  testID,
  accessibilityLabel,
}: ListItemProps) {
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
      <Pressable
        onPress={onPress}
        className="min-h-11 justify-center"
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? (subtitle ? `${title}. ${subtitle}` : title)}
        testID={testID}
      >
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
  cardStyle?: StyleProp<ViewStyle>;
};

export function QuickActionCard({ icon, label, description, onPress, cardStyle }: QuickActionCardProps) {
  const { colors, tokens } = useTheme();

  return (
    <Card style={[{ backgroundColor: colors.primarySoft, borderColor: colors.border }, cardStyle]}>
      <Pressable
        onPress={onPress}
        className="flex-row items-center justify-center gap-4 px-4 py-0.5"
        style={({ pressed }) => ({
          opacity: pressed ? 0.75 : 1,
        })}
      >
        <View>{icon}</View>
        <View>
          <Body numberOfLines={1} style={{ fontWeight: '600', textAlign: 'center', fontSize: tokens.fontSizes.body }}>
            {label}
          </Body>
          {description ? <Caption color="subtext">{description}</Caption> : null}
        </View>
      </Pressable>
    </Card>
  );
}
