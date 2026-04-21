import { t } from '@/i18n';
import { V, VFont } from '@/ui/theme/victorianTokens';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { Wainscoting } from './Wainscoting';

type OrnateNavItem = {
  href: '/workouts' | '/routines' | '/health' | '/health/history' | '/finance';
  label: 'tabs.workouts' | 'tabs.routines' | 'tabs.health' | 'tabs.finance' | 'common.day_today' | 'health.history_title';
};

type OrnateBottomNavProps = {
  items: readonly OrnateNavItem[];
  activePath: string;
  onPress: (href: OrnateNavItem['href']) => void;
};

export function OrnateBottomNav({ items, activePath, onPress }: OrnateBottomNavProps) {
  return (
    <Wainscoting>
      {items.map((item) => {
        const isActive = activePath === item.href || activePath.startsWith(`${item.href}/`);

        return (
          <TouchableOpacity
            key={item.href}
            style={styles.tab}
            onPress={() => {
              if (!isActive) {
                onPress(item.href);
              }
            }}
            disabled={isActive}
            activeOpacity={0.85}
          >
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
    </Wainscoting>
  );
}

const styles = StyleSheet.create({
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: 15,
    textAlign: 'center',
    includeFontPadding: false,
  },
});
