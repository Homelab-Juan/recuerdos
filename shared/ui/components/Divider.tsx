import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { View } from 'react-native';

export function Divider() {
  const { colors } = useTheme();
  return <View style={{ height: 1, width: '100%', backgroundColor: colors.border, opacity: 0.4 }} />;
}
