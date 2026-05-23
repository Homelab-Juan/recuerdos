import { t } from '@/i18n';
import { V, VFont } from '@/ui/theme/victorianTokens';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { Wainscoting } from './Wainscoting';

type OrnateNavItem = {
  href: string;
  label: string;
};

type OrnateBottomNavProps = {
  items: readonly OrnateNavItem[];
  activePath: string;
  onPress: (href: string) => void;
};

function isItemActive(itemHref: string, activePath: string): boolean {
  if (activePath === itemHref) return true;
  // Only match sub-paths if the item href itself ends with a segment boundary
  // e.g. /finance should NOT match /finance/movimientos — use exact match only for root tabs
  // A sub-path match is valid only when the item is NOT a direct parent of another nav item
  // Simple rule: exact match, or activePath starts with `${itemHref}/` but ONLY when
  // itemHref has a trailing path that wouldn't clash (i.e., not a bare prefix like /finance)
  const trailingSlash = `${itemHref}/`;
  return activePath.startsWith(trailingSlash) && itemHref.split('/').length > 2;
}

export function OrnateBottomNav({ items, activePath, onPress }: OrnateBottomNavProps) {
  return (
    <Wainscoting scrollable={items.length > 2}>
      {items.map((item) => {
        const isActive = isItemActive(item.href, activePath);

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
