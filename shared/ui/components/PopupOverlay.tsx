import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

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
    backdropOpacity: 0.3,
  },
  'bottom-sheet': {
    align: 'bottom',
    horizontalPadding: 0,
    verticalPadding: 0,
    backdropOpacity: 0.3,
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
    : { width: '100%' as const, maxWidth: 720, alignSelf: 'center' as const, alignItems: 'center' as const };

  return (
    <View
      style={{
        // height: '100%' + flex: 1 ensures the overlay fills the Modal
        // portal on every platform. On native, the Modal is a native
        // full-screen view, so flex: 1 alone works. On web, the Modal
        // renders a <div> portal that is not necessarily a flex
        // container, so flex: 1 alone collapses to 0 height and the
        // sheet surface overflows the viewport. height: '100%' is a
        // belt-and-suspenders fallback that works regardless of the
        // parent's display type.
        height: '100%',
        flex: 1,
        justifyContent: resolvedAlign === 'bottom' ? 'flex-end' : 'center',
        alignItems: resolvedAlign === 'bottom' ? 'stretch' : 'center',
        paddingHorizontal: resolvedHorizontalPadding,
        paddingVertical: resolvedVerticalPadding,
      }}
    >
      {/* Absolute fill backdrop that catches outer clicks */}
      <Pressable
        className="bg-on-surface"
        style={{
          ...StyleSheet.absoluteFill,
          zIndex: 0,
          // Per-instance opacity prop stays in style; the scrim color itself
          // resolves through the var bridge (equivalent to the old hex+alpha).
          opacity: resolvedBackdropOpacity,
        }}
        onPress={onClose}
      />
      
      {/* Keep the sheet above the backdrop on web, where sibling stacking is not
          guaranteed by the native Modal implementation. */}
      <View style={[contentWrapperStyle, { zIndex: 1, pointerEvents: 'auto' }]}>
        <View style={{ pointerEvents: 'none', width: '100%', alignItems: isBottomSheet ? 'stretch' : 'center' }}>
          {isBottomSheet ? (
            <View style={{ pointerEvents: 'none', alignItems: 'center', paddingTop: 8, paddingBottom: 6 }}>
              <View
                className="bg-subtext"
                style={{
                  width: 40,
                  height: 5,
                  borderRadius: 999,
                  opacity: 0.92,
                }}
              />
            </View>
          ) : null}
          {children}
        </View>
      </View>
    </View>
  );
}
