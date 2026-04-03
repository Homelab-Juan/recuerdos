import React from 'react';
import { ScrollView, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Edge, SafeAreaView } from 'react-native-safe-area-context';

type ScreenProps = {
  children: React.ReactNode;
  padded?: boolean;
  scrollable?: boolean;
  keyboardAware?: boolean;
  bottomOffset?: number;
  safeAreaEdges?: Edge[];
  className?: string;
  contentClassName?: string;
};

export function Screen({
  children,
  padded = true,
  scrollable = false,
  keyboardAware = false,
  bottomOffset,
  safeAreaEdges = ['top', 'bottom', 'left', 'right'],
  className,
  contentClassName,
}: ScreenProps) {
  if (scrollable) {
    const contentContainerClassName = `${padded ? 'px-4 pb-8 pt-4' : ''} ${contentClassName ?? ''}`;

    if (keyboardAware) {
      return (
        <SafeAreaView edges={safeAreaEdges} className={`flex-1 ${className ?? ''}`} style={{ backgroundColor: 'transparent' }}>
          <KeyboardAwareScrollView
            className="flex-1"
            style={{ backgroundColor: 'transparent' }}
            contentContainerClassName={contentContainerClassName}
            keyboardShouldPersistTaps="handled"
            bottomOffset={bottomOffset}
          >
            {children}
          </KeyboardAwareScrollView>
        </SafeAreaView>
      );
    }

    return (
      <SafeAreaView edges={safeAreaEdges} className={`flex-1 ${className ?? ''}`} style={{ backgroundColor: 'transparent' }}>
        <ScrollView
          className="flex-1"
          style={{ backgroundColor: 'transparent' }}
          contentContainerClassName={contentContainerClassName}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={safeAreaEdges} className={`flex-1 ${className ?? ''}`} style={{ backgroundColor: 'transparent' }}>
      <View className={`flex-1 ${padded ? 'px-4 pb-8 pt-4' : ''} ${contentClassName ?? ''}`}>{children}</View>
    </SafeAreaView>
  );
}
