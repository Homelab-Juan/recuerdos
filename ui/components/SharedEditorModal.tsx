import { useTheme } from '@/ui/theme';
import { X } from 'lucide-react-native';
import React from 'react';
import { Keyboard, Modal, Platform, ScrollView, StyleProp, Text, View, ViewStyle, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from './IconButton';
import { PopupOverlay } from './PopupOverlay';

type SharedEditorModalProps = {
  visible: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width: number;
  maxHeight: number;
  horizontalPadding?: number;
  verticalPadding?: number;
  onSheetLayout?: (height: number) => void;
  animatedStyle?: StyleProp<ViewStyle>;
  bodyContentContainerStyle?: StyleProp<ViewStyle>;
};

export function SharedEditorModal({
  visible,
  title,
  subtitle,
  onClose,
  children,
  footer,
  width,
  maxHeight,
  horizontalPadding = 24,
  verticalPadding = 24,
  onSheetLayout,
  animatedStyle,
  bodyContentContainerStyle,
}: SharedEditorModalProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  const [sheetHeight, setSheetHeight] = React.useState(300);
  const [keyboardHeight, setKeyboardHeight] = React.useState(0);

  const keyboardTranslateY = useSharedValue(0);
  const ACCESSORY_BAR_HEIGHT = 48;
  const actualKeyboardHeight = keyboardHeight > 0 ? keyboardHeight + ACCESSORY_BAR_HEIGHT : 0;
  const keyboardAwareMaxHeight = Math.max(
    240,
    windowHeight - insets.top - insets.bottom - actualKeyboardHeight - 20,
  );
  const effectiveSheetWidth = Math.min(width, Math.max(0, windowWidth - horizontalPadding * 2));

  React.useEffect(() => {
    if (!visible) {
      setKeyboardHeight(0);
      keyboardTranslateY.value = 0;
      return;
    }

    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [visible, keyboardTranslateY]);

  React.useEffect(() => {
    const effectiveSheetHeight = Math.min(sheetHeight, Math.min(maxHeight, keyboardAwareMaxHeight));
    const targetTop = insets.top + 10;
    const originalTop = (windowHeight - effectiveSheetHeight) / 2;
    const offset = targetTop - originalTop;
    const finalTranslate = keyboardHeight > 0 ? Math.min(0, offset) : 0;
    keyboardTranslateY.value = withTiming(finalTranslate, { duration: 250 });
  }, [
    sheetHeight,
    maxHeight,
    keyboardAwareMaxHeight,
    keyboardHeight,
    insets.top,
    windowHeight,
    keyboardTranslateY,
  ]);

  const animatedKeyboardStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: keyboardTranslateY.value }],
  }));

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <PopupOverlay
        onClose={onClose}
        preset="center"
        horizontalPadding={horizontalPadding}
        verticalPadding={verticalPadding}
      >
        <Animated.View
          onLayout={(event) => {
            const h = Math.ceil(event.nativeEvent.layout.height);
            if (Math.abs(sheetHeight - h) > 3) {
              setSheetHeight(h);
            }
            if (!onSheetLayout) return;
            onSheetLayout(h);
          }}
          style={[
            {
              width: effectiveSheetWidth,
              maxHeight: Math.min(maxHeight, keyboardAwareMaxHeight),
              borderRadius: 18,
              borderWidth: 1.5,
              borderColor: colors.border,
              backgroundColor: colors.card,
              overflow: 'hidden',
            },
            animatedKeyboardStyle,
            animatedStyle,
          ]}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              borderBottomWidth: 1,
              borderColor: colors.border,
              paddingHorizontal: 14,
              paddingVertical: 10,
            }}
          >
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text
                style={{
                  marginBottom: 0,
                  fontSize: 28,
                  lineHeight: 32,
                  fontWeight: '700',
                  color: colors.text,
                }}
                numberOfLines={2}
              >
                {title}
              </Text>
              {subtitle ? (
                <Text
                  style={{
                    marginTop: 4,
                    fontSize: 14,
                    lineHeight: 18,
                    fontWeight: '500',
                    color: colors.subtext,
                  }}
                  numberOfLines={1}
                >
                  {subtitle}
                </Text>
              ) : null}
            </View>
            <IconButton icon={<X size={18} color={colors.subtext} />} tone="neutral" onPress={onClose} />
          </View>

          <ScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="none"
            bounces={false}
            style={{ flexShrink: 1 }}
            contentContainerStyle={[{ padding: 16, paddingBottom: 32, gap: 10 }, bodyContentContainerStyle]}
            showsVerticalScrollIndicator={false}
          >
            <View>{children}</View>
          </ScrollView>

          {footer ? (
            <View
              style={{
                borderTopWidth: 1,
                borderTopColor: colors.border,
                paddingHorizontal: 16,
                paddingTop: 10,
                paddingBottom: Math.max(10, insets.bottom + 2),
                backgroundColor: colors.card,
              }}
            >
              {footer}
            </View>
          ) : null}
        </Animated.View>
      </PopupOverlay>
    </Modal>
  );
}
