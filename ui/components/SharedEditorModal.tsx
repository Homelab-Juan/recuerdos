import { useTheme } from '@/ui/theme';
import { X } from 'lucide-react-native';
import React from 'react';
import { Keyboard, Modal, Platform, ScrollView, StyleProp, Text, View, ViewStyle, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from './IconButton';
import { PopupOverlay } from './PopupOverlay';
import {
    MODAL_BODY_CONTENT_STYLE,
    MODAL_FOOTER_HORIZONTAL_PADDING,
    MODAL_FOOTER_TOP_PADDING,
    MODAL_HEADER_HORIZONTAL_PADDING,
    MODAL_HEADER_VERTICAL_PADDING,
    MODAL_SUBTITLE_STYLE,
    MODAL_TITLE_STYLE,
    getModalSurfaceStyle,
} from './modalStyles';

/**
 * @deprecated Use `Sheet` from `@/ui/components/sheets` instead. This
 * shared base is kept as the implementation of Sheet and for any
 * backward-compat callers; new code should use the Sheet primitive (see
 * docs/implementation/finance-sheet-redesign.md).
 */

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
  /**
   * Title line limit. Defaults to 1 so the title doesn't wrap at large text
   * sizes; pass 2 to allow a second line for long titles.
   */
  titleNumberOfLines?: number;
  /**
   * Custom node rendered in the header's right side. When provided, the
   * default close IconButton is replaced by this node.
   */
  headerRight?: React.ReactNode;
  /**
   * Preset for the overlay positioning. 'center' (default) renders a centered
   * modal; 'bottom' renders a bottom-anchored sheet (used for list pickers).
   */
  sheetPosition?: 'center' | 'bottom';
  /**
   * Disable the internal scroll view (used when the body itself is a list).
   */
  bodyScrollable?: boolean;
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
  titleNumberOfLines = 1,
  headerRight,
  sheetPosition = 'center',
  bodyScrollable = true,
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

  const isBottom = sheetPosition === 'bottom';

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
        preset={isBottom ? 'bottom-sheet' : 'center'}
        align={isBottom ? 'bottom' : 'center'}
        horizontalPadding={isBottom ? 0 : horizontalPadding}
        verticalPadding={isBottom ? 0 : verticalPadding}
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
            getModalSurfaceStyle(colors),
            // flexDirection: 'column' is the React Native default, but
            // explicit here so the layout doesn't depend on the
            // react-native-web CSS-flex default (which is 'row').
            { flexDirection: 'column' },
            isBottom
              ? { width: '100%', maxWidth: undefined, borderRadius: 0, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: Math.min(maxHeight, keyboardAwareMaxHeight) }
              : { width: effectiveSheetWidth, maxHeight: Math.min(maxHeight, keyboardAwareMaxHeight) },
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
              paddingHorizontal: MODAL_HEADER_HORIZONTAL_PADDING,
              paddingVertical: MODAL_HEADER_VERTICAL_PADDING,
            }}
          >
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text
                style={[MODAL_TITLE_STYLE, { color: colors.text }]}
                numberOfLines={titleNumberOfLines}
              >
                {title}
              </Text>
              {subtitle ? (
                <Text
                  style={[MODAL_SUBTITLE_STYLE, { color: colors.subtext }]}
                  numberOfLines={1}
                >
                  {subtitle}
                </Text>
              ) : null}
            </View>
            {headerRight ?? (
              <IconButton icon={<X size={18} color={colors.subtext} />} tone="neutral" onPress={onClose} />
            )}
          </View>

          {bodyScrollable ? (
            <ScrollView
              keyboardShouldPersistTaps="always"
              keyboardDismissMode="none"
              bounces={false}
              nestedScrollEnabled
              // flex: 1 absorbs all remaining height after the header
              // and footer; minHeight: 0 overrides the CSS-flex default
              // `min-height: auto` (which prevents shrinking below the
              // content's natural height on react-native-web). Without
              // this, tall body content pushes the footer below the
              // surface's maxHeight and the surface's overflow:hidden
              // clips it. Yoga's native default is minHeight: 0, so
              // this is a no-op on iOS/Android.
              style={{ flex: 1, minHeight: 0 }}
              contentContainerStyle={[MODAL_BODY_CONTENT_STYLE, bodyContentContainerStyle]}
              showsVerticalScrollIndicator={false}
            >
              <View>{children}</View>
            </ScrollView>
          ) : (
            <View style={[{ flex: 1, minHeight: 0 }, bodyContentContainerStyle]}>
              {children}
            </View>
          )}

          {footer ? (
            <View
              style={{
                borderTopWidth: 1,
                borderTopColor: colors.border,
                paddingHorizontal: MODAL_FOOTER_HORIZONTAL_PADDING,
                paddingTop: MODAL_FOOTER_TOP_PADDING,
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
