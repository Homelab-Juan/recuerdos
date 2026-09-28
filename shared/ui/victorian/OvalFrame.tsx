import { useTheme } from '@/shared/ui/theme';
import { shadow } from '@/shared/ui/theme/shadow';
import { V, VDepth } from '@/shared/ui/theme/victorianTokens';
import React from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

type OvalFrameProps = ViewProps & {
  size?: number;
};

export function OvalFrame({ size = 72, children, style, ...props }: OvalFrameProps) {
  const { colors, themeName } = useTheme();
  const width = size;
  const height = size * 1.3;

  return (
    <View
      style={[
        styles.outer,
        {
          width,
          height,
          borderRadius: size,
          // The frame interior is the backdrop text renders on; the Victorian
          // cream fails AA under modern-dark primary, so non-cupcake themes
          // use the token card surface (cupcake pixels unchanged).
          backgroundColor: themeName !== 'cupcake' ? colors.card : V.creamDark,
        },
        style,
      ]}
      {...props}
    >
      <View style={styles.content}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    borderWidth: VDepth.outerBorder,
    borderColor: V.creamLight,
    backgroundColor: V.creamDark,
    position: 'relative',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow({ color: VDepth.shadowColor, opacity: 0.16, offsetY: 3, radius: 7, elevation: 4 }),
  },
  ring: {
    position: 'absolute',
    top: VDepth.layerInset1,
    right: VDepth.layerInset1,
    bottom: VDepth.layerInset1,
    left: VDepth.layerInset1,
    borderWidth: VDepth.midBorder,
    borderColor: V.gold,
    opacity: 0.7,
  },
  fill: {
    position: 'absolute',
    top: VDepth.layerInset2 + 1,
    right: VDepth.layerInset2 + 1,
    bottom: VDepth.layerInset2 + 1,
    left: VDepth.layerInset2 + 1,
    borderWidth: VDepth.innerBorder,
    borderColor: V.creamDark,
    backgroundColor: V.cream,
  },
  content: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    height: '100%',
    padding: 8,
  },
});
