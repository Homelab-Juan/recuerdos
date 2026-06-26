import React from 'react';
import { View, type ViewStyle } from 'react-native';

type StackProps = {
  children: React.ReactNode;
  space?: 4 | 8 | 12 | 16 | 24 | 32 | 40 | 48;
  className?: string;
  style?: ViewStyle;
};

export function Stack({ children, space = 16, className, style }: StackProps) {
  return (
    <View
      className={className}
      style={[
        {
          gap: space,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
