import { V } from '@/ui/theme/victorianTokens';
import React from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

type WainscotingProps = ViewProps & {
  children: React.ReactNode;
};

export function Wainscoting({ style, children, ...rest }: WainscotingProps) {
  const childArray = React.Children.toArray(children);

  return (
    <View style={[styles.container, style]} {...rest}>
      <View style={styles.topRail}>
        <View style={styles.railDark} />
        <View style={styles.railLight} />
        <View style={styles.railDark} />
      </View>

      <View style={styles.panelRow}>
        {childArray.map((child, index) => (
          <React.Fragment key={index}>
            {index > 0 && <View style={styles.divider} />}
            <View style={styles.panelOuter}>
              <View style={styles.panelMiddle}>
                <View style={styles.panelInner}>
                  {child}
                </View>
              </View>
            </View>
          </React.Fragment>
        ))}
      </View>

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
    alignItems: 'stretch',
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 8,
  },
  panelOuter: {
    flex: 1,
    borderWidth: 2,
    borderColor: V.goldDark,
    borderRadius: 4,
    padding: 3,
    minHeight: 52,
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
    justifyContent: 'center',
    alignItems: 'center',
  },
  divider: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: V.goldDark,
    opacity: 0.7,
    alignSelf: 'center',
  },
  baseMolding: {
    height: 8,
    backgroundColor: V.goldDark,
    opacity: 0.4,
  },
});
