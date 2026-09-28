import { useTheme } from '@/shared/ui/theme';
import { X } from 'lucide-react-native';
import React from 'react';
import { Keyboard, Modal, Platform, ScrollView, StyleProp, StyleSheet, Text, View, ViewStyle, useWindowDimensions } from 'react-native';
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

type PortalItem = {
  id: string;
  node: React.ReactNode;
};

const PortalContext = React.createContext<{
  register: (id: string, node: React.ReactNode) => void;
  update: (id: string, node: React.ReactNode) => void;
  unregister: (id: string) => void;
} | null>(null);

function PortalProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = React.useState<PortalItem[]>([]);

  const register = React.useCallback((id: string, node: React.ReactNode) => {
    setItems((prev) => [...prev, { id, node }]);
  }, []);

  const update = React.useCallback((id: string, node: React.ReactNode) => {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, node } : item)));
  }, []);

  const unregister = React.useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  return (
    <PortalContext.Provider value={{ register, update, unregister }}>
      {children}
      {items.map((item) => (
        <React.Fragment key={item.id}>{item.node}</React.Fragment>
      ))}
    </PortalContext.Provider>
  );
}

function Portal({ children }: { children: React.ReactNode }) {
  const context = React.useContext(PortalContext);
  if (!context) {
    return <>{children}</>;
  }

  const id = React.useRef(Math.random().toString(36).substring(2)).current;

  React.useEffect(() => {
    context.register(id, children);
    return () => {
      context.unregister(id);
    };
  }, []);

  React.useEffect(() => {
    context.update(id, children);
  }, [children]);

  return null;
}

/**
 * @deprecated Use `Sheet` from `@/shared/ui/components/sheets` instead. This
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
  // Remainder: surface colors come from getModalSurfaceStyle() (modalStyles.ts,
  // outside group C scope) and the close-icon `color` is a string prop — both
  // genuinely non-expressible as className here. Keep useTheme.
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  const [sheetHeight, setSheetHeight] = React.useState(300);
  const [keyboardHeight, setKeyboardHeight] = React.useState(0);

  // Restore focus to the trigger element when the modal closes (web).
  const previouslyFocusedRef = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    if (Platform.OS !== 'web') return;
    if (typeof document === 'undefined') return;
    if (visible) {
      const active = document.activeElement;
      if (active instanceof HTMLElement) {
        previouslyFocusedRef.current = active;
      }
      return;
    }
    const previous = previouslyFocusedRef.current;
    previouslyFocusedRef.current = null;
    previous?.focus();
  }, [visible]);

  const keyboardTranslateY = useSharedValue(0);
  const actualKeyboardHeight = keyboardHeight;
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

  const portalContext = React.useContext(PortalContext);
  const isNested = portalContext !== null;

  const innerContent = (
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
          isBottom
            ? { width: '100%', maxWidth: undefined, borderRadius: 0, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: Math.min(maxHeight, keyboardAwareMaxHeight) }
            : { width: effectiveSheetWidth, maxHeight: Math.min(maxHeight, keyboardAwareMaxHeight) },
          animatedKeyboardStyle,
          animatedStyle,
        ]}
      >
        <View
          className="border-border"
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            borderBottomWidth: 1,
            paddingHorizontal: MODAL_HEADER_HORIZONTAL_PADDING,
            paddingVertical: MODAL_HEADER_VERTICAL_PADDING,
          }}
        >
          <View style={{ flex: 1, paddingRight: 8 }}>
            <Text
              className="text-text"
              style={MODAL_TITLE_STYLE}
              numberOfLines={titleNumberOfLines}
            >
              {title}
            </Text>
            {subtitle ? (
              <Text
                className="text-subtext"
                style={MODAL_SUBTITLE_STYLE}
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
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="none"
            bounces={false}
            nestedScrollEnabled
            // flexShrink: 1 lets the body shrink when the surface's
            // maxHeight caps the total height. minHeight: 0 overrides
            // the CSS-flex default `min-height: auto` (which prevents
            // shrinking below the content's natural height on
            // react-native-web). Without minHeight: 0, tall body
            // content on web pushes the footer below the surface's
            // maxHeight and the surface's overflow:hidden clips it.
            // Yoga's native default is minHeight: 0, so this is a
            // no-op on iOS/Android.
            style={{ flexShrink: 1, minHeight: 0 }}
            contentContainerStyle={[MODAL_BODY_CONTENT_STYLE, bodyContentContainerStyle]}
            showsVerticalScrollIndicator={false}
          >
            <View>{children}</View>
          </ScrollView>
        ) : (
          <View style={[{ flexShrink: 1, minHeight: 0 }, bodyContentContainerStyle]}>
            {children}
          </View>
        )}

        {footer ? (
          <View
            className="border-border bg-card"
            style={{
              borderTopWidth: 1,
              paddingHorizontal: MODAL_FOOTER_HORIZONTAL_PADDING,
              paddingTop: MODAL_FOOTER_TOP_PADDING,
              paddingBottom: Math.max(10, insets.bottom + 2),
            }}
          >
            {footer}
          </View>
        ) : null}
      </Animated.View>
    </PopupOverlay>
  );

  const renderedContent = (
    <PortalProvider>
      {innerContent}
    </PortalProvider>
  );

  if (Platform.OS === 'ios' && isNested) {
    if (!visible) return null;
    return (
      <Portal>
        <View style={[StyleSheet.absoluteFill, { pointerEvents: 'box-none' }]}>
          {renderedContent}
        </View>
      </Portal>
    );
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      presentationStyle="overFullScreen"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      {renderedContent}
    </Modal>
  );
}
