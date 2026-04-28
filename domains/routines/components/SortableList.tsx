import React, { useCallback, useEffect, useRef } from 'react';
import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
    useAnimatedStyle,
    useSharedValue,
    withSpring,
    type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

const SPRING = { damping: 20, stiffness: 200, mass: 0.5 };

function clamp(val: number, min: number, max: number) {
  'worklet';
  return Math.min(Math.max(val, min), max);
}

// ─── Inner item ──────────────────────────────────────────────────────────────

type ItemProps<T> = {
  item: T;
  index: number;
  count: number;
  itemHeight: number;
  slots: SharedValue<number[]>;
  renderItem: (item: T, isDragging: boolean, index: number, count: number) => React.ReactNode;
  keyExtractor: (item: T) => string;
  onDrop: (slots: number[]) => void;
};

function SortableItem<T>({
  item,
  index,
  count,
  itemHeight,
  slots,
  renderItem,
  onDrop,
}: ItemProps<T>) {
  const isActive = useSharedValue(false);
  const dragOffset = useSharedValue(0);
  const startSlot = useSharedValue(0);
  const [isDragging, setIsDragging] = React.useState(false);

  const gesture = Gesture.Pan()
    .activateAfterLongPress(250)
    .onBegin(() => {
      'worklet';
      // Reset drag offset so there's no jump when long-press activates.
      // Do NOT set isActive here — onBegin fires on every touch, including
      // simple taps, so setting isActive would corrupt layout on tap.
      dragOffset.value = 0;
    })
    .onStart(() => {
      'worklet';
      // onStart fires only after the long-press threshold is met (gesture activated).
      isActive.value = true;
      startSlot.value = slots.value[index];
      dragOffset.value = 0;
      scheduleOnRN(setIsDragging, true);
    })
    .onUpdate((e) => {
      'worklet';
      dragOffset.value = e.translationY;
      const newSlot = clamp(
        Math.round(startSlot.value + e.translationY / itemHeight),
        0,
        count - 1,
      );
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
      if (!isActive.value) return; // tap (not a long-press drag) — nothing to commit
      isActive.value = false;
      dragOffset.value = withSpring(0, SPRING);
      scheduleOnRN(setIsDragging, false);
      scheduleOnRN(onDrop, slots.value);
    });

  const animStyle = useAnimatedStyle(() => {
    // Guard: slots may not yet include this index if a new item was just appended
    // (slots SharedValue is updated asynchronously after React render via useEffect).
    // Falling back to `index` gives the correct natural position for the new item
    // and prevents NaN transforms that make the card invisible.
    const slot = index < slots.value.length ? slots.value[index] : index;
    const y = isActive.value
      ? startSlot.value * itemHeight + dragOffset.value
      : withSpring(slot * itemHeight, SPRING);
    return {
      position: 'absolute',
      left: 0,
      right: 0,
      height: itemHeight,
      transform: [{ translateY: y }],
      zIndex: isActive.value ? 99 : 1,
      shadowColor: '#000',
      shadowOpacity: isActive.value ? 0.2 : 0,
      shadowRadius: isActive.value ? 10 : 0,
      elevation: isActive.value ? 6 : 0,
    };
  });

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={animStyle}>
        {renderItem(item, isDragging, index, count)}
      </Animated.View>
    </GestureDetector>
  );
}

// ─── Public API ───────────────────────────────────────────────────────────────

type SortableListProps<T> = {
  data: T[];
  itemHeight: number;
  renderItem: (item: T, isDragging: boolean, index: number, count: number) => React.ReactNode;
  keyExtractor: (item: T) => string;
  /** Called with keys in new visual order after a drop */
  onReorder: (orderedKeys: string[]) => void;
};

export function SortableList<T>({
  data,
  itemHeight,
  renderItem,
  keyExtractor,
  onReorder,
}: SortableListProps<T>) {
  const slots = useSharedValue<number[]>(data.map((_, i) => i));

  // Keep slots in sync when data order changes externally (e.g., Convex re-push)
  const prevKeysRef = useRef(data.map(keyExtractor).join(','));
  useEffect(() => {
    const keys = data.map(keyExtractor).join(',');
    if (keys !== prevKeysRef.current) {
      prevKeysRef.current = keys;
      slots.value = data.map((_, i) => i);
    }
  });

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
    <View style={{ height: data.length * itemHeight }}>
      {data.map((item, index) => (
        <SortableItem
          key={keyExtractor(item)}
          item={item}
          index={index}
          count={data.length}
          itemHeight={itemHeight}
          slots={slots}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          onDrop={handleDrop}
        />
      ))}
    </View>
  );
}

// Default export for Metro bundler compatibility
export default SortableList;
