import { V } from '@/ui/theme/victorianTokens';
import React from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

export function Wainscoting({ style, ...props }: ViewProps) {
  const { children, ...rest } = props;

  return (
    <View style={[styles.container, style]} {...rest}>
      <View style={styles.topRail}>
        <View style={styles.railDark} />
        <View style={styles.railLight} />
        <View style={styles.railDark} />
      </View>

      <View style={styles.panelRow}>
        <View style={styles.panelOuter}>
          <View style={styles.panelMiddle}>
            <View style={styles.panelInner} />
          </View>
        </View>
        <View style={styles.divider} />
        <View style={styles.panelOuter}>
          <View style={styles.panelMiddle}>
            <View style={styles.panelInner} />
          </View>
        </View>
        <View style={styles.divider} />
        <View style={styles.panelOuter}>
          <View style={styles.panelMiddle}>
            <View style={styles.panelInner} />
          </View>
        </View>
      </View>

      {children ? <View style={styles.contentLayer}>{children}</View> : null}

      <View style={styles.baseMolding} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: V.creamLight,
    borderTopWidth: 2,
    borderTopColor: V.gold,
  },
  topRail: {
    height: 8,
  },
  railDark: {
    height: 3,
    backgroundColor: V.goldDark,
  },
  railLight: {
    height: 2,
    backgroundColor: V.creamLight,
  },
  panelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
    minHeight: 64,
  },
  contentLayer: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 8,
    bottom: 8,
  },
  panelOuter: {
    flex: 1,
    borderWidth: 2,
    borderColor: V.goldDark,
    borderRadius: 4,
    padding: 3,
    minHeight: 64,
    backgroundColor: V.creamDark,
  },
  panelMiddle: {
    flex: 1,
    borderWidth: 1,
    borderColor: V.gold,
    borderRadius: 3,
    padding: 3,
  },
  panelInner: {
    flex: 1,
    backgroundColor: V.cream,
    borderRadius: 2,
  },
  divider: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: V.goldDark,
    opacity: 0.7,
  },
  baseMolding: {
    height: 8,
    backgroundColor: V.goldDark,
    opacity: 0.4,
  },
});
