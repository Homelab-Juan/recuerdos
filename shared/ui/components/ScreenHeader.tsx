import React from 'react';
import { View, type ViewStyle } from 'react-native';
import { TitleL, Micro, Body } from './Typography';

type ScreenHeaderProps = {
  title: string;
  subtitle?: string;
  variant?: 'title' | 'label';
  style?: ViewStyle;
};

export function ScreenHeader({ title, subtitle, variant = 'title', style }: ScreenHeaderProps) {
  return (
    <View style={[{ paddingHorizontal: 20, marginBottom: 16, gap: 4 }, style]}>
      {variant === 'title' ? (
        <TitleL accessibilityRole="header">{title}</TitleL>
      ) : (
        <Micro color="subtext" style={{ letterSpacing: 1 }}>{title}</Micro>
      )}
      {subtitle ? (
        <Body color="subtext" style={{ maxWidth: 340 }}>{subtitle}</Body>
      ) : null}
    </View>
  );
}