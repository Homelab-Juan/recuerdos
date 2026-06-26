import { useTheme } from '@/shared/ui/theme';
import { VDepth } from '@/shared/ui/theme/victorianTokens';
import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

type ThemedFrameProps = ViewProps & {
  contentStyle?: StyleProp<ViewStyle>;
};

export function ThemedFrame({ children, style, contentStyle, ...props }: ThemedFrameProps) {
  const { themeName, colors, tokens } = useTheme();
  const isModern = themeName === 'modern';

  if (isModern) {
    return (
      <View
        style={[
          modernStyles.outer,
          {
            borderColor: colors.border,
            backgroundColor: colors.card,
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

  const innerBorderColor = colors.outlineVariant ?? colors.border;

  return (
    <View style={[victorianStyles.outer, { borderColor: colors.border, backgroundColor: colors.card }, style]} {...props}>
      <View style={[victorianStyles.midToneReveal, { borderColor: colors.border, backgroundColor: colors.background, flex: style ? undefined : 1 }]}>
        <View style={[victorianStyles.inner, { borderColor: innerBorderColor, backgroundColor: colors.card }, contentStyle]}>
          <View pointerEvents="none" style={[victorianStyles.innerInsetGlow, { borderColor: colors.border }]} />
          <View style={victorianStyles.content}>{children}</View>
        </View>
      </View>
      <View style={[victorianStyles.rosette, { backgroundColor: colors.border, borderColor: innerBorderColor }, victorianStyles.topLeft]} />
      <View style={[victorianStyles.rosette, { backgroundColor: colors.border, borderColor: innerBorderColor }, victorianStyles.topRight]} />
      <View style={[victorianStyles.rosette, { backgroundColor: colors.border, borderColor: innerBorderColor }, victorianStyles.bottomLeft]} />
      <View style={[victorianStyles.rosette, { backgroundColor: colors.border, borderColor: innerBorderColor }, victorianStyles.bottomRight]} />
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
    elevation: 8,
    shadowColor: VDepth.shadowColor,
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 2, height: 3 },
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
