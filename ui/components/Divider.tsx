import { useTheme } from '@/ui/theme';
import { V } from '@/ui/theme/victorianTokens';
import React from 'react';
import { View } from 'react-native';

export function Divider() {
  useTheme();
  return <View style={{ height: 1, width: '100%', backgroundColor: V.gold, opacity: 0.4 }} />;
}
