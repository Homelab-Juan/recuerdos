import React, { useRef, useState } from 'react';
import { StyleSheet, View, ScrollView, TouchableOpacity, Text, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';

type ScrollableNavContainerProps = {
  children: React.ReactNode;
  scrollable?: boolean;
  itemWidth?: number;
  renderItem: (child: React.ReactNode, index: number) => React.ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
};

export function ScrollableNavContainer({ children, scrollable = false, itemWidth, renderItem, contentStyle }: ScrollableNavContainerProps) {
  const childArray = React.Children.toArray(children);
  const scrollViewRef = useRef<ScrollView>(null);
  const [showLeftArrow, setShowLeftArrow] = useState(false);
  const [showRightArrow, setShowRightArrow] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);

  const handleScroll = (event: any) => {
    const offsetX = event.nativeEvent.contentOffset.x;
    setShowLeftArrow(offsetX > 5);
    setShowRightArrow(offsetX < contentWidth - containerWidth - 5);
  };

  const handleContentSizeChange = (width: number) => {
    setContentWidth(width);
    setShowRightArrow(width > containerWidth + 5);
  };

  const handleLayout = (event: LayoutChangeEvent) => {
    setContainerWidth(event.nativeEvent.layout.width);
  };

  const scrollLeft = () => {
    const currentOffset = (scrollViewRef.current as any)?.currentOffset?.x ?? 0;
    scrollViewRef.current?.scrollTo({ x: Math.max(0, currentOffset - containerWidth * 0.5), animated: true });
  };

  const scrollRight = () => {
    const currentOffset = (scrollViewRef.current as any)?.currentOffset?.x ?? 0;
    scrollViewRef.current?.scrollTo({ x: currentOffset + containerWidth * 0.5, animated: true });
  };

  const effectiveContentStyle = contentStyle ?? styles.row;

  if (scrollable) {
    return (
      <View style={styles.scrollContainer} onLayout={handleLayout}>
        {showLeftArrow && (
          <>
            <View style={[styles.arrowGradientLeft, { pointerEvents: 'none' }]} />
            <TouchableOpacity style={[styles.arrowButton, styles.arrowButtonLeft]} onPress={scrollLeft}>
              <Text style={styles.arrowText}>‹</Text>
            </TouchableOpacity>
          </>
        )}

        <ScrollView
          ref={scrollViewRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          onScroll={handleScroll}
          onContentSizeChange={handleContentSizeChange}
          scrollEventThrottle={16}
          contentContainerStyle={effectiveContentStyle}
        >
          {childArray.map((child, index) => (
            <React.Fragment key={index}>
              {index > 0 && <View style={styles.divider} />}
              <View style={[styles.itemWrapper, itemWidth ? { width: itemWidth, minWidth: itemWidth } : {}]}>
                {renderItem(child, index)}
              </View>
            </React.Fragment>
          ))}
        </ScrollView>

        {showRightArrow && (
          <>
            <View style={[styles.arrowGradientRight, { pointerEvents: 'none' }]} />
            <TouchableOpacity style={[styles.arrowButton, styles.arrowButtonRight]} onPress={scrollRight}>
              <Text style={styles.arrowText}>›</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    );
  }

  return (
    <View style={effectiveContentStyle}>
      {childArray.map((child, index) => (
        <React.Fragment key={index}>
          {index > 0 && <View style={styles.divider} />}
          <View style={[styles.itemWrapper, itemWidth ? { width: itemWidth, minWidth: itemWidth } : {}]}>
            {renderItem(child, index)}
          </View>
        </React.Fragment>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  scrollContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  arrowButton: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 40,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 10,
  },
  arrowButtonLeft: {
    left: 0,
  },
  arrowButtonRight: {
    right: 0,
  },
  arrowGradientLeft: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: 60,
    backgroundColor: 'rgba(255,255,255,0.8)',
  },
  arrowGradientRight: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    width: 60,
    backgroundColor: 'rgba(255,255,255,0.8)',
  },
  arrowText: {
    fontSize: 24,
    fontWeight: 'bold',
    opacity: 0.7,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 8,
  },
  itemWrapper: {
    flex: 1,
  },
  divider: {
    width: 14,
    height: 14,
    borderRadius: 7,
    opacity: 0.7,
    alignSelf: 'center',
  },
});
