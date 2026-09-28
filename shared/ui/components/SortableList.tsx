import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useTheme } from '@/shared/ui/theme';
import { shadow } from '@/shared/ui/theme/shadow';
import Animated, {
    useAnimatedStyle,
    useSharedValue,
    withSpring,
    type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

const SPRING = { damping: 20, stiffness: 200, mass: 0.5 };

// ─── Inner item ──────────────────────────────────────────────────────────────

type ItemProps<T> = {
  item: T;
  index: number;
  count: number;
  estimatedHeight: number;
  slots: SharedValue<number[]>;
  heights: SharedValue<number[]>;
  renderItem: (item: T, isDragging: boolean, index: number, count: number) => React.ReactNode;
  onDrop: (slots: number[]) => void;
  onMeasure: (key: string, height: number) => void;
  itemKey: string;
};

function SortableItem<T>({
  item,
  index,
  count,
  estimatedHeight,
  slots,
  heights,
  renderItem,
  onDrop,
  onMeasure,
  itemKey,
}: ItemProps<T>) {
  const isActive = useSharedValue(false);
  const dragOffset = useSharedValue(0);
  const startSlot = useSharedValue(0);
  const startY = useSharedValue(0);
  const [isDragging, setIsDragging] = React.useState(false);
  // Shadow ink comes from the theme (captured by the worklet below as a
  // plain string value).
  const { colors } = useTheme();

  const gesture = Gesture.Pan()
    .activateAfterLongPress(250)
    .onBegin(() => {
      'worklet';
      dragOffset.value = 0;
    })
    .onStart(() => {
      'worklet';
      isActive.value = true;
      startSlot.value = slots.value[index];
      let y = 0;
      for (let i = 0; i < index; i++) {
        y += heights.value[i] ?? estimatedHeight;
      }
      startY.value = y;
      dragOffset.value = 0;
      scheduleOnRN(setIsDragging, true);
    })
    .onUpdate((e) => {
      'worklet';
      dragOffset.value = e.translationY;
      const currentY = startY.value + e.translationY;
      const myHeight = heights.value[index] ?? estimatedHeight;
      const itemCenter = currentY + myHeight / 2;

      let newSlot = slots.value[index];
      let accY = 0;
      for (let i = 0; i < count; i++) {
        const h = heights.value[i] ?? estimatedHeight;
        if (itemCenter >= accY && itemCenter < accY + h) {
          newSlot = i;
          break;
        }
        accY += h;
      }

      const currentSlot = slots.value[index];
      if (newSlot !== currentSlot) {
        const next = slots.value.slice();
        for (let i = 0; i < next.length; i++) {
          if (i !== index && next[i] === newSlot) {
            next[i] = currentSlot;
            break;
          }
        }
        next[index] = newSlot;
        slots.value = next;
      }
    })
    .onFinalize(() => {
      'worklet';
      if (!isActive.value) return;
      isActive.value = false;
      dragOffset.value = withSpring(0, SPRING);
      scheduleOnRN(setIsDragging, false);
      scheduleOnRN(onDrop, slots.value);
    });

  const animStyle = useAnimatedStyle(() => {
    const slot = index < slots.value.length ? slots.value[index] : index;
    let targetY = 0;
    for (let s = 0; s < slot; s++) {
      for (let j = 0; j < slots.value.length; j++) {
        if (slots.value[j] === s) {
          targetY += heights.value[j] ?? estimatedHeight;
          break;
        }
      }
    }

    // Do not spring ordinary rows into their measured positions. The first
    // onLayout pass is automatic, and animating that correction makes cards
    // visibly overlap before settling. Dragged rows still use the gesture
    // offset and spring back in onFinalize.
    const y = isActive.value
      ? startY.value + dragOffset.value
      : targetY;

    const h = heights.value[index] ?? estimatedHeight;

    return {
      position: 'absolute',
      left: 0,
      right: 0,
      height: h,
      transform: [{ translateY: y }],
      zIndex: isActive.value ? 99 : 1,
      // Recomputed per frame: `shadow()` picks boxShadow on web and the
      // shadow* quartet on native, so the lifted row reads the same on both.
      ...shadow({
        color: colors.shadow,
        opacity: isActive.value ? 0.2 : 0,
        radius: isActive.value ? 10 : 0,
        elevation: isActive.value ? 6 : 0,
      }),
    };
  });

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={animStyle}>
        <View
          onLayout={(e) => {
            const measuredHeight = e.nativeEvent.layout.height;
            if (measuredHeight > 0) {
              onMeasure(itemKey, measuredHeight);
            }
          }}
        >
          {renderItem(item, isDragging, index, count)}
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

// ─── Public API ───────────────────────────────────────────────────────────────

type SortableListProps<T> = {
  data: T[];
  /** Estimated height per item. Used as fallback before measurement. Defaults to 80. */
  itemHeight?: number | ((item: T) => number);
  renderItem: (item: T, isDragging: boolean, index: number, count: number) => React.ReactNode;
  keyExtractor: (item: T) => string;
  /** Called with keys in new visual order after a drop */
  onReorder: (orderedKeys: string[]) => void;
};

export function SortableList<T>({
  data,
  itemHeight: fallbackHeight = 80,
  renderItem,
  keyExtractor,
  onReorder,
}: SortableListProps<T>) {
  const [measuredHeights, setMeasuredHeights] = useState<Record<string, number>>({});

  const estimateFor = useCallback(
    (item: T) => typeof fallbackHeight === 'function' ? fallbackHeight(item) : fallbackHeight,
    [fallbackHeight],
  );
  const heightsArray = data.map((item) => measuredHeights[keyExtractor(item)] ?? estimateFor(item));
  const totalHeight = heightsArray.reduce((sum, h) => sum + h, 0);

  const slots = useSharedValue<number[]>(data.map((_, i) => i));
  const heightsShared = useSharedValue<number[]>(heightsArray);

  // Keep slots in sync when data order changes externally (e.g., Convex re-push)
  const prevKeysRef = useRef(data.map(keyExtractor).join(','));
  useEffect(() => {
    const keys = data.map(keyExtractor).join(',');
    if (keys !== prevKeysRef.current) {
      prevKeysRef.current = keys;
      slots.value = data.map((_, i) => i);
    }
  });

  // Update shared heights when measurements change
  useEffect(() => {
    heightsShared.value = heightsArray;
  }, [heightsArray, heightsShared]);

  const handleMeasure = useCallback((key: string, height: number) => {
    setMeasuredHeights((prev) => {
      if (prev[key] === height) return prev;
      return { ...prev, [key]: height };
    });
  }, []);

  const handleDrop = useCallback(
    (currentSlots: number[]) => {
      const pairs = data.map((item, i) => ({
        key: keyExtractor(item),
        slot: currentSlots[i],
      }));
      pairs.sort((a, b) => a.slot - b.slot);
      onReorder(pairs.map((p) => p.key));
    },
    [data, keyExtractor, onReorder],
  );

  return (
    <View style={{ height: totalHeight }}>
      {data.map((item, index) => {
        const key = keyExtractor(item);
        return (
          <SortableItem
            key={key}
            item={item}
            index={index}
            count={data.length}
            estimatedHeight={estimateFor(item)}
            slots={slots}
            heights={heightsShared}
            renderItem={renderItem}
            onDrop={handleDrop}
            onMeasure={handleMeasure}
            itemKey={key}
          />
        );
      })}
    </View>
  );
}
