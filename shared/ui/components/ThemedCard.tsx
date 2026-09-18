import { ThemedFrame } from '@/shared/ui/components/ThemedFrame';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

type ThemedCardProps = ViewProps & {
  contentStyle?: StyleProp<ViewStyle>;
};

export function ThemedCard({ children, style, contentStyle, ...props }: ThemedCardProps) {
  // useTheme remainder: themeName branch selects structural inner padding only, not colors.
  const { themeName } = useTheme();
  const isModern = themeName !== 'cupcake';

  return (
    <ThemedFrame style={style} contentStyle={isModern ? modernFrameInner : victorianFrameInner} {...props}>
      <View
        className="bg-card"
        style={[
          { paddingHorizontal: 16, paddingVertical: 16, borderRadius: 6 },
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
