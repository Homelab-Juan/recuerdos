import { useTheme } from '@/shared/ui/theme';
import { shadow } from '@/shared/ui/theme/shadow';
import { VDepth } from '@/shared/ui/theme/victorianTokens';
import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

type ThemedFrameProps = ViewProps & {
  contentStyle?: StyleProp<ViewStyle>;
};

export function ThemedFrame({ children, style, contentStyle, ...props }: ThemedFrameProps) {
  // useTheme remainder: themeName branch + radius tokens are structural, not colors.
  const { themeName, tokens } = useTheme();
  const isModern = themeName !== 'cupcake';

  if (isModern) {
    return (
      <View
        className="bg-card border-border"
        style={[
          modernStyles.outer,
          {
            borderRadius: tokens.radius.lg,
          },
          style,
        ]}
        {...props}
      >
        <View style={[modernStyles.inner, contentStyle]}>
          {children}
        </View>
      </View>
    );
  }

  return (
    <View className="bg-card border-border" style={[victorianStyles.outer, style]} {...props}>
      <View className="bg-background border-border" style={[victorianStyles.midToneReveal, { flex: style ? undefined : 1 }]}>
        <View className="bg-card border-outline-variant" style={[victorianStyles.inner, contentStyle]}>
          <View className="border-border" style={[victorianStyles.innerInsetGlow, { pointerEvents: 'none' }]} />
          <View style={victorianStyles.content}>{children}</View>
        </View>
      </View>
      <View className="bg-border border-outline-variant" style={[victorianStyles.rosette, victorianStyles.topLeft]} />
      <View className="bg-border border-outline-variant" style={[victorianStyles.rosette, victorianStyles.topRight]} />
      <View className="bg-border border-outline-variant" style={[victorianStyles.rosette, victorianStyles.bottomLeft]} />
      <View className="bg-border border-outline-variant" style={[victorianStyles.rosette, victorianStyles.bottomRight]} />
    </View>
  );
}

const modernStyles = StyleSheet.create({
  outer: {
    borderWidth: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  inner: {
    paddingVertical: 20,
    paddingHorizontal: 12,
  },
});

const victorianStyles = StyleSheet.create({
  outer: {
    borderWidth: VDepth.outerBorder,
    borderRadius: VDepth.radiusMd,
    ...shadow({ color: VDepth.shadowColor, opacity: 0.2, offsetX: 2, offsetY: 3, radius: 6, elevation: 8 }),
    position: 'relative',
  },
  midToneReveal: {
    borderWidth: VDepth.midBorder,
    borderRadius: VDepth.radiusSm,
    margin: 3,
    padding: 2,
  },
  inner: {
    borderWidth: VDepth.innerBorder,
    borderRadius: 6,
    margin: 0,
    paddingVertical: 20,
    paddingHorizontal: 12,
    overflow: 'hidden',
    position: 'relative',
  },
  innerInsetGlow: {
    ...StyleSheet.absoluteFill,
    borderWidth: VDepth.innerBorder,
    opacity: 0.3,
    margin: 2,
    borderRadius: 4,
  },
  content: {
    position: 'relative',
  },
  rosette: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderRadius: 6,
    opacity: 0.55,
    borderWidth: 1,
  },
  topLeft: { top: 3, left: 3 },
  topRight: { top: 3, right: 3 },
  bottomLeft: { bottom: 3, left: 3 },
  bottomRight: { bottom: 3, right: 3 },
});
