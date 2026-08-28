import { ThemedFrame } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { getTodayKey, toDayKey } from '@/shared/utils/dateUtils';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Platform, Pressable, View, type ViewToken } from 'react-native';
import { NativeViewGestureHandler } from 'react-native-gesture-handler';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { DayCard } from './DayCard';

const CARD_WIDTH = 54;
const CARD_GAP = 7;
const CARD_STRIDE = CARD_WIDTH + CARD_GAP;
const INITIAL_PAST_DAYS = 14;
const FUTURE_DAYS = 7;
const PREPEND_CHUNK_DAYS = 14;

function shiftDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(date.getDate() + days);
  return next;
}

function makeDateRange(start: Date, end: Date): Date[] {
  const arr: Date[] = [];
  const cursor = new Date(start);
  while (cursor <= end) {
    arr.push(new Date(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return arr;
}

export type DayStripDatePickerProps = {
  selectedDayKey: string;
  stepsReachedByDayKey: Record<string, boolean>;
  workoutDoneByDayKey: Record<string, boolean>;
  onSelectDay: (key: string) => void;
  onTodayPress?: () => void;
  onExtendPast?: () => void;
  gestureHandlerRef?: React.RefObject<unknown>;
};

export function DayStripDatePicker({
  selectedDayKey,
  stepsReachedByDayKey,
  workoutDoneByDayKey,
  onSelectDay,
  onTodayPress,
  onExtendPast,
  gestureHandlerRef,
}: DayStripDatePickerProps) {
  const todayKey = getTodayKey();
  const [dates, setDates] = useState<Date[]>(() => {
    const today = new Date();
    return makeDateRange(shiftDays(today, -INITIAL_PAST_DAYS), shiftDays(today, FUTURE_DAYS));
  });

  const [visibleStartIndex, setVisibleStartIndex] = useState(0);

  const listRef = useRef<FlatList<Date> | null>(null);
  const initializedRef = useRef(false);
  const isPrependingRef = useRef(false);
  const datesRef = useRef<Date[]>(dates);

  useEffect(() => {
    datesRef.current = dates;
  }, [dates]);

  const todayIndex = useMemo(() => dates.findIndex((d) => toDayKey(d) === todayKey), [dates, todayKey]);

  useEffect(() => {
    if (initializedRef.current || todayIndex === -1) return;
    const initialIndex = Math.max(0, todayIndex - 2);
    setVisibleStartIndex(initialIndex);
    listRef.current?.scrollToIndex({ index: initialIndex, animated: false });
    initializedRef.current = true;
  }, [todayIndex]);

  useEffect(() => {
    if (selectedDayKey !== todayKey || todayIndex === -1) return;
    const targetIndex = Math.max(0, todayIndex - 2);
    setVisibleStartIndex(targetIndex);
    listRef.current?.scrollToIndex({ index: targetIndex, animated: true });
  }, [selectedDayKey, todayIndex, todayKey]);

  const prependPastDates = useCallback(() => {
    if (isPrependingRef.current) return;
    const firstDate = datesRef.current[0];
    if (!firstDate) return;

    isPrependingRef.current = true;
    const newDates = makeDateRange(shiftDays(firstDate, -PREPEND_CHUNK_DAYS), shiftDays(firstDate, -1));
    onExtendPast?.();

    setDates((prev) => [...newDates, ...prev]);
    setVisibleStartIndex((prev) => {
      const next = prev + newDates.length;
      requestAnimationFrame(() => {
        listRef.current?.scrollToIndex({ index: next, animated: false });
        isPrependingRef.current = false;
      });
      return next;
    });
  }, [onExtendPast]);

  const prependRef = useRef(prependPastDates);
  useEffect(() => {
    prependRef.current = prependPastDates;
  }, [prependPastDates]);

  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    // initialScrollIndex determines the first viewport; do not treat the
    // FlatList's initial callback as a request to prepend older dates.
    if (!initializedRef.current) return;
    if (!viewableItems?.length) return;
    const indexes = viewableItems
      .map((item) => item.index)
      .filter((i): i is number => typeof i === 'number')
      .sort((a, b) => a - b);
    if (!indexes.length) return;

    const first = indexes[0];
    setVisibleStartIndex(first);

    if (first <= 2) {
      prependRef.current();
    }
  }).current;

  const renderItem = useCallback(
    ({ item }: { item: Date }) => {
      const dayKey = toDayKey(item);
      return (
        <DayCard
          date={item}
          isSelected={dayKey === selectedDayKey}
          isToday={dayKey === todayKey}
          isFuture={dayKey > todayKey}
          stepsReached={Boolean(stepsReachedByDayKey[dayKey])}
          workoutDone={Boolean(workoutDoneByDayKey[dayKey])}
          onPress={onSelectDay}
          onLongPress={onTodayPress ?? (() => {})}
        />
      );
    },
    [selectedDayKey, stepsReachedByDayKey, workoutDoneByDayKey, onSelectDay, onTodayPress, todayKey],
  );

  const getItemLayout = useCallback(
    (_: unknown, index: number) => ({
      length: CARD_STRIDE,
      offset: CARD_STRIDE * index,
      index,
    }),
    [],
  );

  const keyExtractor = useCallback((item: Date) => toDayKey(item), []);

  const scrollLeft = useCallback(() => {
    const next = Math.max(0, visibleStartIndex - 3);
    listRef.current?.scrollToIndex({ index: next, animated: true });
  }, [visibleStartIndex]);

  const scrollRight = useCallback(() => {
    const next = visibleStartIndex + 3;
    listRef.current?.scrollToIndex({ index: next, animated: true });
  }, [visibleStartIndex]);

  const { colors } = useTheme();

  const list = (
    <FlatList
      ref={listRef}
      data={dates}
      horizontal
      showsHorizontalScrollIndicator={false}
      decelerationRate="fast"
      snapToInterval={CARD_STRIDE}
      snapToAlignment="start"
      contentContainerStyle={{ paddingHorizontal: CARD_GAP / 2 }}
      renderItem={renderItem}
      keyExtractor={keyExtractor}
      getItemLayout={getItemLayout}
      initialScrollIndex={Math.max(0, todayIndex - 2)}
      onViewableItemsChanged={onViewableItemsChanged}
      viewabilityConfig={{ itemVisiblePercentThreshold: 50 }}
    />
  );

  const isWeb = Platform.OS === 'web';

  const arrowButton = (direction: 'left' | 'right', onPress: () => void) => (
    <Pressable
      onPress={onPress}
      style={{
        paddingHorizontal: 4,
        justifyContent: 'center',
        alignItems: 'center',
      }}
      hitSlop={8}
    >
      {direction === 'left' ? <ChevronLeft size={20} color={colors.subtext} /> : <ChevronRight size={20} color={colors.subtext} />}
    </Pressable>
  );

  return (
    <ThemedFrame>
      {isWeb ? (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          {arrowButton('left', scrollLeft)}
          <View style={{ flex: 1 }}>{list}</View>
          {arrowButton('right', scrollRight)}
        </View>
      ) : (
        <NativeViewGestureHandler ref={gestureHandlerRef}>{list}</NativeViewGestureHandler>
      )}
    </ThemedFrame>
  );
}
