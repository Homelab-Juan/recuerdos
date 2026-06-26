import { ThemedFrame } from '@/shared/ui/components/ThemedFrame';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

type ThemedCardProps = ViewProps & {
  contentStyle?: StyleProp<ViewStyle>;
};

export function ThemedCard({ children, style, contentStyle, ...props }: ThemedCardProps) {
  const { themeName, colors } = useTheme();
  const isModern = themeName === 'modern';

  return (
    <ThemedFrame style={style} contentStyle={isModern ? modernFrameInner : victorianFrameInner} {...props}>
      <View
        style={[
          { backgroundColor: colors.card, paddingHorizontal: 16, paddingVertical: 16, borderRadius: 6 },
          contentStyle,
        ]}
      >
        {children}
      </View>
    </ThemedFrame>
  );
}

const victorianFrameInner = {
  paddingVertical: 0,
  paddingHorizontal: 0,
};

const modernFrameInner = {
  paddingVertical: 0,
  paddingHorizontal: 0,
};
