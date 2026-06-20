import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

type ScrollableNavProps = {
  children: React.ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  fadeColor: string;
  edgeOffset?: number;
  edgeWidth?: number;
  arrowSize?: number;
  arrowOpacity?: number;
};

export function ScrollableNav({
  children,
  contentStyle,
  fadeColor,
  edgeOffset = 0,
  edgeWidth = 56,
  arrowSize = 52,
  arrowOpacity = 0.6,
}: ScrollableNavProps) {
  const scrollRef = useRef<ScrollView>(null);
  const [showLeftArrow, setShowLeftArrow] = useState(false);
  const [showRightArrow, setShowRightArrow] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const leftOpacity = useRef(new Animated.Value(0)).current;
  const rightOpacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(leftOpacity, {
      toValue: showLeftArrow ? 1 : 0,
      duration: 200,
      useNativeDriver: true,
    }).start();
  }, [showLeftArrow, leftOpacity]);

  useEffect(() => {
    Animated.timing(rightOpacity, {
      toValue: showRightArrow ? 1 : 0,
      duration: 200,
      useNativeDriver: true,
    }).start();
  }, [showRightArrow, rightOpacity]);

  const handleScroll = (event: any) => {
    const offsetX = event.nativeEvent.contentOffset.x;
    setShowLeftArrow(offsetX > 5);
    setShowRightArrow(offsetX < contentWidth - containerWidth - 5);
  };

  const handleContentSizeChange = (w: number) => {
    setContentWidth(w);
    setShowRightArrow(w > containerWidth + 5);
  };

  const scrollLeft = () => {
    scrollRef.current?.scrollTo({
      x: Math.max(0, (scrollRef.current as any)?.contentOffset?.x ?? 0) - containerWidth * 0.5,
      animated: true,
    });
  };

  const scrollRight = () => {
    scrollRef.current?.scrollTo({
      x: ((scrollRef.current as any)?.contentOffset?.x ?? 0) + containerWidth * 0.5,
      animated: true,
    });
  };

  return (
    <View
      style={styles.scrollContainer}
      onLayout={(e) => setContainerWidth(e.nativeEvent.layout.width)}
    >
      {showLeftArrow && (
        <Animated.View
          style={[
            styles.arrowFadeContainer,
            { left: edgeOffset, width: edgeWidth, opacity: leftOpacity },
          ]}
        >
          <LinearGradient
            colors={[`${fadeColor}CC`, `${fadeColor}66`, `${fadeColor}00`]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.arrowFadeGradient}
            pointerEvents="none"
          />
          <TouchableOpacity style={[styles.arrowButton, { height: arrowSize }]} onPress={scrollLeft}>
            <Text style={[styles.arrowText, { opacity: arrowOpacity }]}>‹</Text>
          </TouchableOpacity>
        </Animated.View>
      )}

      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        onScroll={handleScroll}
        onContentSizeChange={handleContentSizeChange}
        scrollEventThrottle={16}
        contentContainerStyle={contentStyle}
      >
        {children}
      </ScrollView>

      {showRightArrow && (
        <Animated.View
          style={[
            styles.arrowFadeContainer,
            { right: edgeOffset, width: edgeWidth, opacity: rightOpacity },
          ]}
        >
          <LinearGradient
            colors={[`${fadeColor}00`, `${fadeColor}66`, `${fadeColor}CC`]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.arrowFadeGradient}
            pointerEvents="none"
          />
          <TouchableOpacity style={[styles.arrowButton, { height: arrowSize }]} onPress={scrollRight}>
            <Text style={[styles.arrowText, { opacity: arrowOpacity }]}>›</Text>
          </TouchableOpacity>
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  scrollContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  arrowFadeContainer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    zIndex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  arrowFadeGradient: {
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: 0,
    right: 0,
  },
  arrowButton: {
    width: 32,
    justifyContent: 'center',
    alignItems: 'center',
  },
  arrowText: {
    fontSize: 22,
    fontWeight: '600',
  },
});
