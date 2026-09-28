import { useTheme } from '@/shared/ui/theme';
import { t } from '@/i18n';
import React, { useEffect, useMemo } from 'react';
import {
  Animated,
  Dimensions,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { PanGestureHandler } from 'react-native-gesture-handler';

type SidebarItem = {
  id: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
};

type SidebarProps = {
  isOpen: boolean;
  onClose: () => void;
  items: readonly SidebarItem[];
};

const SCREEN_WIDTH = Dimensions.get('window').width;
const DRAWER_WIDTH = Math.min(320, SCREEN_WIDTH * 0.82);

export function Sidebar({ isOpen, onClose, items }: SidebarProps) {
  const { colors, tokens, themeName } = useTheme();
  const isModern = themeName !== 'cupcake';
  const translateX = useMemo(() => new Animated.Value(-DRAWER_WIDTH), []);
  const backdropOpacity = useMemo(() => new Animated.Value(0), []);

  useEffect(() => {
    Animated.parallel([
      Animated.timing(translateX, {
        toValue: isOpen ? 0 : -DRAWER_WIDTH,
        duration: 220,
        useNativeDriver: true,
      }),
      Animated.timing(backdropOpacity, {
        toValue: isOpen ? 1 : 0,
        duration: 220,
        useNativeDriver: true,
      }),
    ]).start();
  }, [isOpen, translateX, backdropOpacity]);

  const borderColor = colors.outlineVariant ?? colors.border;
  const dividerColor = colors.outlineVariant ?? colors.border;

  const containerStyle = useMemo(
    () => [
      styles.drawer,
      {
        width: DRAWER_WIDTH,
        backgroundColor: colors.card,
        borderRightColor: borderColor,
        borderRightWidth: isModern ? 1 : 2,
        transform: [{ translateX }],
      },
    ],
    [borderColor, colors.card, isModern, translateX],
  );

  return (
    <View style={[StyleSheet.absoluteFill, { pointerEvents: isOpen ? 'auto' : 'none' }]}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: backdropOpacity }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('accessibility.close_sidebar')}
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: tokens.overlay.backdrop }]}
        />
      </Animated.View>

      <PanGestureHandler
        onEnded={(event) => {
          const { translationX, velocityX } = event.nativeEvent as unknown as {
            translationX: number;
            velocityX: number;
          };
          if (translationX < -48 || velocityX < -600) {
            onClose();
          }
        }}
      >
        <Animated.View style={containerStyle}>
          <Text style={[styles.title, { color: colors.text }]}>{t('sidebar.sections')}</Text>

          <View style={[styles.divider, { backgroundColor: dividerColor }]} />

          {items.map((item) => (
            <TouchableOpacity
              key={item.id}
              activeOpacity={0.75}
              disabled={item.disabled}
              onPress={item.onPress}
              style={styles.itemButton}
            >
              <Text
                style={[
                  styles.itemLabel,
                  {
                    color: item.disabled ? colors.subtext : colors.text,
                    opacity: item.disabled ? 0.6 : 1,
                  },
                ]}
              >
                {item.label}
              </Text>
            </TouchableOpacity>
          ))}
        </Animated.View>
      </PanGestureHandler>
    </View>
  );
}

const styles = StyleSheet.create({
  drawer: {
    height: '100%',
    paddingTop: 72,
    paddingHorizontal: 18,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  divider: {
    marginTop: 14,
    marginBottom: 10,
    height: StyleSheet.hairlineWidth,
  },
  itemButton: {
    paddingVertical: 14,
  },
  itemLabel: {
    fontSize: 16,
    fontWeight: '600',
  },
});
