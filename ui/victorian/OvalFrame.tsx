import { V, VDepth } from '@/ui/theme/victorianTokens';
import React from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

type OvalFrameProps = ViewProps & {
  size?: number;
};

export function OvalFrame({ size = 72, children, style, ...props }: OvalFrameProps) {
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
        },
        style,
      ]}
      {...props}
    >
      <View
        style={[
          styles.ring,
          {
            borderRadius: size,
          },
        ]}
      />
      <View
        style={[
          styles.fill,
          {
            borderRadius: size,
          },
        ]}
      />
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
    shadowColor: VDepth.shadowColor,
    shadowOpacity: 0.16,
    shadowRadius: 7,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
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
