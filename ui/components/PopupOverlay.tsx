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

export function PopupOverlay({
  onClose,
  children,
  preset = 'center',
  align,
  horizontalPadding,
  verticalPadding,
  backdropOpacity,
}: PopupOverlayProps) {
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
        backgroundColor: `rgba(18, 24, 38, ${resolvedBackdropOpacity})`,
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
                  backgroundColor: 'rgba(235, 240, 252, 0.92)',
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
