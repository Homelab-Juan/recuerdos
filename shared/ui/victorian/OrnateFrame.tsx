import { shadow } from '@/shared/ui/theme/shadow';
import { V, VDepth } from '@/shared/ui/theme/victorianTokens';
import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

type OrnateFrameProps = ViewProps & {
  contentStyle?: StyleProp<ViewStyle>;
};

export function OrnateFrame({ children, style, contentStyle, ...props }: OrnateFrameProps) {
  return (
    <View style={[styles.outer, style]} {...props}>
      <View style={styles.midToneReveal}>
        <View style={[styles.inner, contentStyle]}>
          <View style={[styles.innerInsetGlow, { pointerEvents: 'none' }]} />
          <View style={styles.content}>{children}</View>
        </View>
      </View>
      <View style={[styles.rosette, styles.topLeft]} />
      <View style={[styles.rosette, styles.topRight]} />
      <View style={[styles.rosette, styles.bottomLeft]} />
      <View style={[styles.rosette, styles.bottomRight]} />
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    borderWidth: VDepth.outerBorder,
    borderColor: V.goldDark,
    borderRadius: VDepth.radiusMd,
    backgroundColor: V.creamLight,
    ...shadow({ color: VDepth.shadowColor, opacity: 0.2, offsetX: 2, offsetY: 3, radius: 6, elevation: 8 }),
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
    ...StyleSheet.absoluteFill,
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
  topLeft: {
    top: 3,
    left: 3,
  },
  topRight: {
    top: 3,
    right: 3,
  },
  bottomLeft: {
    bottom: 3,
    left: 3,
  },
  bottomRight: {
    bottom: 3,
    right: 3,
  },
});
