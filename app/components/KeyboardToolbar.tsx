/**
 * KeyboardToolbar
 *
 * A platform-native-style input accessory bar that floats directly above the
 * on-screen keyboard whenever it is visible.  Renders a right-aligned "Hecho"
 * button that dismisses the keyboard on tap.
 *
 * Usage:
 *   1. Wrap the screen's root in a plain <View style={{ flex: 1 }}>.
 *   2. Place <KeyboardToolbar /> as a sibling AFTER the scroll/content view
 *      inside that wrapper.
 *
 * Layout: the toolbar is `position: 'absolute'` and floats directly above the
 * keyboard's top edge. Parent screens don't need to track any keyboard state.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export function KeyboardToolbar() {
  const [screenY, setScreenY] = useState<number | null>(null);
  const progress = useRef(new Animated.Value(0)).current;
  const { height: windowHeight } = useWindowDimensions();
  // bottomInset only needed on Android where we use bottom-based positioning
  const { bottom: bottomInset } = useSafeAreaInsets();

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (e) => {
      setScreenY(e.endCoordinates.screenY);
      Animated.timing(progress, {
        toValue: 1,
        duration: Platform.OS === 'ios' ? (e.duration ?? 250) : 180,
        useNativeDriver: true,
      }).start();
    });

    const hideSub = Keyboard.addListener(hideEvent, (e) => {
      Animated.timing(progress, {
        toValue: 0,
        duration: Platform.OS === 'ios' ? (e.duration ?? 250) : 180,
        useNativeDriver: true,
      }).start(() => setScreenY(null));
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [progress]);

  // Don't render at all when the keyboard is fully hidden.
  if (screenY === null) return null;

  const opacity = progress.interpolate({
    inputRange: [0, 0.4, 1],
    outputRange: [0, 0.85, 1],
  });

  return (
    <Animated.View
      style={[
        styles.container,
        Platform.OS === 'ios'
          ? { top: screenY - 44, opacity }          // screenY = keyboard top in screen coords; shift up by its height
          : { bottom: windowHeight - screenY - bottomInset, opacity },
      ]}
      pointerEvents="box-none"
    >
      <TouchableOpacity
        onPress={() => Keyboard.dismiss()}
        style={styles.doneBtn}
        activeOpacity={0.75}
        hitSlop={{ top: 8, bottom: 8, left: 12, right: 12 }}
      >
        <Text style={styles.doneBtnText}>Hecho</Text>
      </TouchableOpacity>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 44,
    justifyContent: 'center',
    zIndex: 100,
    alignItems: 'flex-end',
    paddingHorizontal: 12,
  },
  doneBtn: {
    paddingVertical: 7,
    paddingHorizontal: 16,
    backgroundColor: '#4F46E5',
    borderRadius: 8,
  },
  doneBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#fff',
    letterSpacing: 0.2,
  },
});

export default KeyboardToolbar;
