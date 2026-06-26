import { PopupOverlay } from '@/shared/ui/components/PopupOverlay';
import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { Keyboard, Platform, Modal as RNModal, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { getModalSurfaceStyle, MODAL_BODY_CONTENT_STYLE } from './modalStyles';

/**
 * @deprecated Use `Sheet` from `@/shared/ui/components/sheets` instead. This
 * minimal Modal is kept for backward compatibility; new code should use the
 * Sheet primitive (see docs/implementation/finance-sheet-redesign.md).
 */

type ModalProps = {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
};

export function Modal({ visible, onClose, children }: ModalProps) {
  const { colors } = useTheme();
  const keyboardShift = useSharedValue(0);
  const keyboardWrapStyle = useAnimatedStyle(() => ({
    alignSelf: 'stretch',
    width: '100%',
    maxWidth: 720,
    transform: [{ translateY: keyboardShift.value }],
  }));

  React.useEffect(() => {
    if (!visible) {
      keyboardShift.value = 0;
      return;
    }

    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (event) => {
      const height = event.endCoordinates?.height ?? 0;
      const target = -Math.min(210, Math.max(88, height * 0.42));
      keyboardShift.value = withTiming(target, {
        duration: event.duration ?? 170,
        easing: Easing.out(Easing.cubic),
      });
    });

    const hideSub = Keyboard.addListener(hideEvent, (event) => {
      keyboardShift.value = withTiming(0, {
        duration: event.duration ?? 150,
        easing: Easing.out(Easing.cubic),
      });
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [keyboardShift, visible]);

  return (
    <RNModal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <PopupOverlay onClose={onClose} preset="center" horizontalPadding={12} verticalPadding={20}>
        <Animated.View style={keyboardWrapStyle}>
          <View style={[getModalSurfaceStyle(colors), { minWidth: 280 }]}>
            <View style={MODAL_BODY_CONTENT_STYLE}>{children}</View>
          </View>
        </Animated.View>
      </PopupOverlay>
    </RNModal>
  );
}
