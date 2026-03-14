import { useTheme } from '@/ui/theme';
import React from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type ScreenProps = {
  children: React.ReactNode;
  padded?: boolean;
  scrollable?: boolean;
  className?: string;
  contentClassName?: string;
};

export function Screen({
  children,
  padded = true,
  scrollable = false,
  className,
  contentClassName,
}: ScreenProps) {
  const { colors } = useTheme();

  if (scrollable) {
    return (
      <SafeAreaView className={`flex-1 ${className ?? ''}`} style={{ backgroundColor: colors.background }}>
        <ScrollView
          className="flex-1"
          contentContainerClassName={`${padded ? 'px-4 pb-8 pt-4' : ''} ${contentClassName ?? ''}`}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className={`flex-1 ${className ?? ''}`} style={{ backgroundColor: colors.background }}>
      <View className={`flex-1 ${padded ? 'px-4 pb-8 pt-4' : ''} ${contentClassName ?? ''}`}>{children}</View>
    </SafeAreaView>
  );
}
