import { t } from '@/src/i18n';
import { V, VDepth, VFont } from '@/ui/theme/victorianTokens';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Wainscoting } from './Wainscoting';

type OrnateNavItem = {
  href: '/workouts' | '/routines' | '/health';
  label: 'tabs.workouts' | 'tabs.routines' | 'tabs.health';
};

type OrnateBottomNavProps = {
  items: readonly OrnateNavItem[];
  activePath: string;
  onPress: (href: OrnateNavItem['href']) => void;
};

export function OrnateBottomNav({ items, activePath, onPress }: OrnateBottomNavProps) {
  return (
    <Wainscoting>
      <View style={styles.tabBar}>
        {items.map((item) => {
          const isActive = activePath === item.href;

          return (
            <TouchableOpacity
              key={item.href}
              style={styles.tab}
              onPress={() => onPress(item.href)}
              activeOpacity={0.85}
            >
              <View style={styles.indicatorArea}>
                <View style={[styles.activeOvalOuter, !isActive && styles.inactiveOvalOuter]}>
                  <View style={styles.activeOvalInner} />
                </View>
              </View>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
                style={[styles.label, VFont.label, { color: isActive ? V.text : V.textMuted }]}
              >
                {t(item.label)}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </Wainscoting>
  );
}

const styles = StyleSheet.create({
  tabBar: {
    flexDirection: 'row',
    flex: 1,
    height: '100%',
    backgroundColor: 'transparent',
    paddingBottom: 0,
    paddingTop: 0,
    paddingHorizontal: 6,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 3,
  },
  indicatorArea: {
    minHeight: 40,
    justifyContent: 'center',
    alignItems: 'center',
  },
  activeOvalOuter: {
    width: 36,
    height: 46,
    borderRadius: 999,
    borderWidth: VDepth.outerBorder,
    borderColor: V.goldDark,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: V.creamLight,
    shadowColor: VDepth.shadowColor,
    shadowOffset: { width: 1, height: 2 },
    shadowOpacity: 0.14,
    shadowRadius: 3,
    elevation: 2,
  },
  activeOvalInner: {
    width: 28,
    height: 38,
    borderRadius: 999,
    borderWidth: VDepth.midBorder,
    borderColor: V.gold,
    backgroundColor: V.cream,
  },
  inactiveOvalOuter: {
    opacity: 0.2,
  },
  label: {
    fontSize: 13,
    lineHeight: 16,
    textAlign: 'center',
    width: '100%',
    paddingHorizontal: 4,
    marginTop: -2,
  },
});
