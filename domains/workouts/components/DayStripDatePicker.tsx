import { ThemedFrame } from '@/shared/ui/components';
import { t } from '@/i18n';
import { useTheme } from '@/shared/ui/theme';
import { getTodayKey, toDayKey, dayKeyToDate } from '@/shared/utils/dateUtils';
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

  // The initial range always contains 14 past days, so the first viewport
  // starts two cards before today. Seed this directly instead of doing a
  // second native scroll after FlatList's initialScrollIndex.
  const [visibleStartIndex, setVisibleStartIndex] = useState(() => Math.max(0, INITIAL_PAST_DAYS - 2));

  const listRef = useRef<FlatList<Date> | null>(null);
  const initializedRef = useRef(false);
  const previousSelectedDayKeyRef = useRef(selectedDayKey);
  const isPrependingRef = useRef(false);
  const userScrolledRef = useRef(false);
  const datesRef = useRef<Date[]>(dates);

  useEffect(() => {
    datesRef.current = dates;
  }, [dates]);

  const todayIndex = useMemo(() => dates.findIndex((d) => toDayKey(d) === todayKey), [dates, todayKey]);

  useEffect(() => {
    if (todayIndex !== -1) initializedRef.current = true;
  }, [todayIndex]);

  useEffect(() => {
    if (previousSelectedDayKeyRef.current === selectedDayKey) return;
    previousSelectedDayKeyRef.current = selectedDayKey;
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

    if (userScrolledRef.current && first <= 2) {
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

  // The arrows are labeled previous/next day: move the selection, not just the
  // viewport (audit #18 partial). Window scrolling stays as-is; prepend and
  // onScrollBeginDrag are untouched.
  const scrollLeft = useCallback(() => {
    const next = Math.max(0, visibleStartIndex - 3);
    listRef.current?.scrollToIndex({ index: next, animated: true });
    onSelectDay(toDayKey(shiftDays(dayKeyToDate(selectedDayKey), -1)));
  }, [visibleStartIndex, selectedDayKey, onSelectDay]);

  const scrollRight = useCallback(() => {
    const next = visibleStartIndex + 3;
    listRef.current?.scrollToIndex({ index: next, animated: true });
    onSelectDay(toDayKey(shiftDays(dayKeyToDate(selectedDayKey), 1)));
  }, [visibleStartIndex, selectedDayKey, onSelectDay]);

  // useTheme remainder: lucide icon `color` props take strings, not vars.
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
      // A nonzero initialScrollIndex can leave FlatList's viewport empty
      // until its first measurement pass. An initial offset preserves the
      // same position while allowing the cells to mount immediately.
      contentOffset={{ x: CARD_STRIDE * Math.max(0, todayIndex - 2), y: 0 }}
      onScrollBeginDrag={() => {
        userScrolledRef.current = true;
      }}
      onViewableItemsChanged={onViewableItemsChanged}
      viewabilityConfig={{ itemVisiblePercentThreshold: 50 }}
    />
  );

  const isWeb = Platform.OS === 'web';

  const arrowButton = (direction: 'left' | 'right', onPress: () => void) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={direction === 'left' ? t('workouts.previous_day') : t('workouts.next_day')}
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
