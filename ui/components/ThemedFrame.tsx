import { useTheme } from '@/ui/theme';
import { V, VDepth } from '@/ui/theme/victorianTokens';
import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

type ThemedFrameProps = ViewProps & {
  contentStyle?: StyleProp<ViewStyle>;
};

export function ThemedFrame({ children, style, contentStyle, ...props }: ThemedFrameProps) {
  const { themeName, colors, tokens } = useTheme();
  const isModern = themeName === 'modern';

  if (isModern) {
    const outerBorder = colors.outlineVariant ?? colors.border;
    const innerBorder = colors.outline ?? colors.border;

    return (
      <View
        style={[
          modernStyles.outer,
          {
            borderColor: outerBorder,
            backgroundColor: colors.card,
            borderRadius: tokens.radius.lg,
          },
          style,
        ]}
        {...props}
      >
        <View
          style={[
            modernStyles.inner,
            {
              borderColor: innerBorder,
              borderRadius: tokens.radius.lg - 3,
            },
            contentStyle,
          ]}
        >
          {children}
        </View>
      </View>
    );
  }

  return (
    <View style={[victorianStyles.outer, style]} {...props}>
      <View style={victorianStyles.midToneReveal}>
        <View style={[victorianStyles.inner, contentStyle]}>
          <View pointerEvents="none" style={victorianStyles.innerInsetGlow} />
          <View style={victorianStyles.content}>{children}</View>
        </View>
      </View>
      <View style={[victorianStyles.rosette, victorianStyles.topLeft]} />
      <View style={[victorianStyles.rosette, victorianStyles.topRight]} />
      <View style={[victorianStyles.rosette, victorianStyles.bottomLeft]} />
      <View style={[victorianStyles.rosette, victorianStyles.bottomRight]} />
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
    borderWidth: 1,
    margin: 3,
    paddingVertical: 20,
    paddingHorizontal: 12,
  },
});

const victorianStyles = StyleSheet.create({
  outer: {
    borderWidth: VDepth.outerBorder,
    borderColor: V.goldDark,
    borderRadius: VDepth.radiusMd,
    backgroundColor: V.creamLight,
    elevation: 8,
    shadowColor: VDepth.shadowColor,
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 2, height: 3 },
    position: 'relative',
  },
  midToneReveal: {
    borderWidth: VDepth.midBorder,
    borderColor: V.gold,
    borderRadius: VDepth.radiusSm,
    margin: 3,
    backgroundColor: V.cream,
    padding: 2,
  },
  inner: {
    borderWidth: VDepth.innerBorder,
    borderColor: V.creamDark,
    borderRadius: 6,
    margin: 0,
    paddingVertical: 20,
    paddingHorizontal: 12,
    backgroundColor: V.creamLight,
    overflow: 'hidden',
    position: 'relative',
  },
  innerInsetGlow: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: VDepth.innerBorder,
    borderColor: V.goldDark,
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
    backgroundColor: V.goldDark,
    opacity: 0.55,
    borderWidth: 1,
    borderColor: V.gold,
  },
  topLeft: { top: 3, left: 3 },
  topRight: { top: 3, right: 3 },
  bottomLeft: { bottom: 3, left: 3 },
  bottomRight: { bottom: 3, right: 3 },
});
