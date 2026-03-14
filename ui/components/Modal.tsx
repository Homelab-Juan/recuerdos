import { Card } from '@/ui/components/Card';
import { PopupOverlay } from '@/ui/components/PopupOverlay';
import React from 'react';
import { Keyboard, Platform, Modal as RNModal } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

type ModalProps = {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
};

export function Modal({ visible, onClose, children }: ModalProps) {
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
          <Card style={{ width: '100%', minWidth: 280 }}>{children}</Card>
        </Animated.View>
      </PopupOverlay>
    </RNModal>
  );
}
