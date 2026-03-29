import { useTheme } from '@/ui/theme';
import React from 'react';
import { Pressable, View } from 'react-native';

type PopupPreset = 'center' | 'bottom-sheet';

type PopupOverlayProps = {
  onClose: () => void;
  children: React.ReactNode;
  preset?: PopupPreset;
  align?: 'center' | 'bottom';
  horizontalPadding?: number;
  verticalPadding?: number;
  backdropOpacity?: number;
};

const PRESETS: Record<PopupPreset, { align: 'center' | 'bottom'; horizontalPadding: number; verticalPadding: number; backdropOpacity: number }> = {
  center: {
    align: 'center',
    horizontalPadding: 24,
    verticalPadding: 24,
    backdropOpacity: 0.5,
  },
  'bottom-sheet': {
    align: 'bottom',
    horizontalPadding: 0,
    verticalPadding: 0,
    backdropOpacity: 0.5,
  },
};

function withAlpha(hex: string, opacity: number): string {
  const alpha = Math.round(Math.min(1, Math.max(0, opacity)) * 255)
    .toString(16)
    .padStart(2, '0');
  return `${hex}${alpha}`;
}

export function PopupOverlay({
  onClose,
  children,
  preset = 'center',
  align,
  horizontalPadding,
  verticalPadding,
  backdropOpacity,
}: PopupOverlayProps) {
  const { colors } = useTheme();
  const defaults = PRESETS[preset];
  const resolvedAlign = align ?? defaults.align;
  const resolvedHorizontalPadding = horizontalPadding ?? defaults.horizontalPadding;
  const resolvedVerticalPadding = verticalPadding ?? defaults.verticalPadding;
  const resolvedBackdropOpacity = backdropOpacity ?? defaults.backdropOpacity;
  const isBottomSheet = resolvedAlign === 'bottom';
  const contentWrapperStyle = isBottomSheet
    ? { width: '100%' as const }
    : { width: '100%' as const, maxWidth: 720, alignSelf: 'center' as const };

  return (
    <Pressable
      onPress={onClose}
      style={{
        flex: 1,
        justifyContent: resolvedAlign === 'bottom' ? 'flex-end' : 'center',
        alignItems: resolvedAlign === 'bottom' ? 'stretch' : 'center',
        backgroundColor: withAlpha(colors.onSurface ?? colors.text, resolvedBackdropOpacity),
        paddingHorizontal: resolvedHorizontalPadding,
        paddingVertical: resolvedVerticalPadding,
      }}
    >
      <Pressable onPress={(event) => event.stopPropagation()} style={contentWrapperStyle}>
        <View style={{ width: '100%' }}>
          {isBottomSheet ? (
            <View style={{ alignItems: 'center', paddingTop: 8, paddingBottom: 6 }} pointerEvents="none">
              <View
                style={{
                  width: 40,
                  height: 5,
                  borderRadius: 999,
                  backgroundColor: colors.subtext,
                  opacity: 0.92,
                }}
              />
            </View>
          ) : null}
          {children}
        </View>
      </Pressable>
    </Pressable>
  );
}
