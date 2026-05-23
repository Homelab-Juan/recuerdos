import { V } from '@/ui/theme/victorianTokens';
import React, { useRef, useState } from 'react';
import { StyleSheet, View, ScrollView, TouchableOpacity, Text, type ViewProps, type LayoutChangeEvent } from 'react-native';

type WainscotingProps = ViewProps & {
  children: React.ReactNode;
  scrollable?: boolean;
};

export function Wainscoting({ style, children, scrollable = false, ...rest }: WainscotingProps) {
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
    scrollViewRef.current?.scrollTo({ x: containerWidth * -0.5, animated: true });
  };

  const scrollRight = () => {
    scrollViewRef.current?.scrollTo({ x: containerWidth * 0.5, animated: true });
  };

  if (scrollable) {
    return (
      <View style={[styles.container, style]} {...rest}>
        <View style={styles.topRail}>
          <View style={styles.railDark} />
          <View style={styles.railLight} />
          <View style={styles.railDark} />
        </View>

        <View style={styles.scrollContainer} onLayout={handleLayout}>
          {showLeftArrow && (
            <TouchableOpacity style={styles.arrowButton} onPress={scrollLeft}>
              <Text style={styles.arrowText}>‹</Text>
            </TouchableOpacity>
          )}

          <ScrollView
            ref={scrollViewRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            onScroll={handleScroll}
            onContentSizeChange={handleContentSizeChange}
            scrollEventThrottle={16}
            contentContainerStyle={styles.panelRow}
          >
            {childArray.map((child, index) => (
              <React.Fragment key={index}>
                {index > 0 && <View style={styles.divider} />}
                <View style={styles.panelOuter}>
                  <View style={styles.panelMiddle}>
                    <View style={styles.panelInner}>
                      {child}
                    </View>
                  </View>
                </View>
              </React.Fragment>
            ))}
          </ScrollView>

          {showRightArrow && (
            <TouchableOpacity style={styles.arrowButton} onPress={scrollRight}>
              <Text style={styles.arrowText}>›</Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.baseMolding} />
      </View>
    );
  }

  return (
    <View style={[styles.container, style]} {...rest}>
      <View style={styles.topRail}>
        <View style={styles.railDark} />
        <View style={styles.railLight} />
        <View style={styles.railDark} />
      </View>

      <View style={styles.panelRow}>
        {childArray.map((child, index) => (
          <React.Fragment key={index}>
            {index > 0 && <View style={styles.divider} />}
            <View style={styles.panelOuter}>
              <View style={styles.panelMiddle}>
                <View style={styles.panelInner}>
                  {child}
                </View>
              </View>
            </View>
          </React.Fragment>
        ))}
      </View>

      <View style={styles.baseMolding} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: V.creamLight,
    borderTopWidth: 2,
    borderTopColor: V.gold,
  },
  topRail: {
    height: 8,
  },
  railDark: {
    height: 3,
    backgroundColor: V.goldDark,
  },
  railLight: {
    height: 2,
    backgroundColor: V.creamLight,
  },
  scrollContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  arrowButton: {
    width: 32,
    height: 52,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: V.creamLight,
    zIndex: 1,
  },
  arrowText: {
    fontSize: 24,
    color: V.goldDark,
    fontWeight: 'bold',
  },
  panelRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 8,
  },
  panelOuter: {
    width: 140,
    minWidth: 140,
    borderWidth: 2,
    borderColor: V.goldDark,
    borderRadius: 4,
    padding: 3,
    minHeight: 52,
    backgroundColor: V.creamDark,
  },
  panelMiddle: {
    flex: 1,
    borderWidth: 1,
    borderColor: V.gold,
    borderRadius: 3,
    padding: 3,
  },
  panelInner: {
    flex: 1,
    backgroundColor: V.cream,
    borderRadius: 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  divider: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: V.goldDark,
    opacity: 0.7,
    alignSelf: 'center',
  },
  baseMolding: {
    height: 8,
    backgroundColor: V.goldDark,
    opacity: 0.4,
  },
});
