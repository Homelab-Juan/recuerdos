import { V } from '@/shared/ui/theme/victorianTokens';
import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { OrnateFrame } from './OrnateFrame';

type OrnateCardProps = ViewProps & {
  contentStyle?: StyleProp<ViewStyle>;
};

export function OrnateCard({ children, style, contentStyle, ...props }: OrnateCardProps) {
  return (
    <OrnateFrame style={style} contentStyle={styles.frameInner} {...props}>
      <View style={[styles.fill, contentStyle]}>{children}</View>
    </OrnateFrame>
  );
}

const styles = StyleSheet.create({
  frameInner: {
    paddingVertical: 0,
    paddingHorizontal: 0,
  },
  fill: {
    backgroundColor: V.creamLight,
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderRadius: 6,
  },
});
