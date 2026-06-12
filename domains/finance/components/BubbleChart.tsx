import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useTheme } from '@/ui/theme';
import { t } from '@/i18n';
import { Button } from '@/ui/components';
import type { DrillDownLevel } from '../hooks/usePresupuestoData';
import type { FinanceCategoryType } from '../types/finance.types';
import { Bubble } from './Bubble';

type BubbleChartProps = {
  level: DrillDownLevel;
  onNavigateTo: (nodeId: string) => void;
  onNavigateBack: () => void;
  canNavigateBack: boolean;
  onLeafPress: (nodeId: string) => void;
};

type BubbleLayout = {
  x: number;
  y: number;
  r: number;
};

function computeBubbleLayout(
  centerAmount: number,
  peripheralAmounts: number[],
  containerWidth: number,
  containerHeight: number,
): { center: BubbleLayout; bubbles: BubbleLayout[] } {
  const centerX = containerWidth / 2;
  const centerY = containerHeight / 2;

  if (containerWidth < 10 || containerHeight < 10) {
    return {
      center: { x: centerX, y: centerY, r: 50 },
      bubbles: [],
    };
  }

  const allAmounts = [centerAmount, ...peripheralAmounts.filter((a) => a > 0)];
  const maxAmount = Math.max(...allAmounts, 1);

  const minCenterR = 50;
  const maxCenterR = Math.min(containerWidth, containerHeight) * 0.17;
  const centerR = minCenterR + (Math.sqrt(Math.abs(centerAmount)) / Math.sqrt(maxAmount)) * (maxCenterR - minCenterR);

  const minBubbleR = 28;
  const maxBubbleR = maxCenterR * 0.85;

  const bubbles: BubbleLayout[] = peripheralAmounts.map((amount, i) => {
    const r = amount > 0
      ? minBubbleR + (Math.sqrt(amount) / Math.sqrt(maxAmount)) * (maxBubbleR - minBubbleR)
      : minBubbleR;

    const angle = (2 * Math.PI * i) / peripheralAmounts.length - Math.PI / 2;
    const dist = centerR + r + 14 + (i % 2 === 0 ? 6 : 0);
    const x = centerX + dist * Math.cos(angle);
    const y = centerY + dist * Math.sin(angle);

    return { x, y, r };
  });

  for (let iter = 0; iter < 15; iter++) {
    for (let i = 0; i < bubbles.length; i++) {
      for (let j = i + 1; j < bubbles.length; j++) {
        const dx = bubbles[j].x - bubbles[i].x;
        const dy = bubbles[j].y - bubbles[i].y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const minDist = bubbles[i].r + bubbles[j].r + 6;
        if (dist < minDist && dist > 0) {
          const push = (minDist - dist) / 2.2;
          const nx = dx / dist;
          const ny = dy / dist;
          bubbles[i].x -= nx * push;
          bubbles[i].y -= ny * push;
          bubbles[j].x += nx * push;
          bubbles[j].y += ny * push;
        }
      }
      bubbles[i].x = Math.max(bubbles[i].r + 4, Math.min(containerWidth - bubbles[i].r - 4, bubbles[i].x));
      bubbles[i].y = Math.max(bubbles[i].r + 4, Math.min(containerHeight - bubbles[i].r - 4, bubbles[i].y));
    }
  }

  return { center: { x: centerX, y: centerY, r: centerR }, bubbles };
}

export function BubbleChart({
  level,
  onNavigateTo,
  onNavigateBack,
  canNavigateBack,
  onLeafPress,
}: BubbleChartProps) {
  const { colors } = useTheme();
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });

  const opacity = useSharedValue(1);
  const layoutScale = useSharedValue(1);

  const handleBubblePress = useCallback((nodeId: string) => {
    const node = level.peripheral.find((n) => n.id === nodeId);
    if (!node) return;
    if (node.hasChildren) {
      opacity.value = withTiming(0, { duration: 80 }, (finished) => {
        if (finished) {
          layoutScale.value = 0.85;
          opacity.value = withTiming(1, { duration: 120 });
          layoutScale.value = withSpring(1, { damping: 22, stiffness: 200 });
        }
      });
      onNavigateTo(nodeId);
    } else {
      onLeafPress(nodeId);
    }
  }, [level, onNavigateTo, onLeafPress, opacity, layoutScale]);

  const peripheralAmounts = useMemo(
    () => level.peripheral.map((n) => n.actualAmount || n.budgetAmount),
    [level.peripheral],
  );

  const centerAmount = level.center.actualAmount || level.center.budgetAmount;

  const layout = useMemo(
    () => computeBubbleLayout(centerAmount, peripheralAmounts, containerSize.width, containerSize.height),
    [centerAmount, peripheralAmounts, containerSize.width, containerSize.height],
  );

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: layoutScale.value }],
  }));

  const handleLayout = useCallback((e: any) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setContainerSize({ width, height: height - 50 });
    }
  }, []);

  if (containerSize.width < 10 || containerSize.height < 10) {
    return (
      <View style={styles.container} onLayout={handleLayout}>
        <View style={styles.placeholder} />
      </View>
    );
  }

  return (
    <View style={styles.container} onLayout={handleLayout}>
      {canNavigateBack && (
        <View style={styles.breadcrumbRow}>
          {level.path.map((entry, i) => (
            <View key={entry.id} style={styles.breadcrumbItem}>
              {i > 0 && <View style={styles.breadcrumbSep} />}
              <View style={styles.breadcrumbBtn}>
                <Button
                  label={i === 0 ? t('finance.budget_back') : entry.name}
                  variant="secondary"
                  fullWidth={false}
                  onPress={i === 0 ? onNavigateBack : () => onNavigateTo(entry.id)}
                />
              </View>
            </View>
          ))}
        </View>
      )}

      <Animated.View style={[styles.bubbleArea, { height: containerSize.height }, animatedStyle]}>
        {layout.center.r > 0 && (
          <Bubble
            id={level.center.id}
            name={level.center.name}
            type={level.center.type}
            budgetAmount={level.center.actualAmount || level.center.budgetAmount}
            x={layout.center.x}
            y={layout.center.y}
            radius={layout.center.r}
            isCenter
            index={0}
            onPress={level.path.length === 0 ? () => onNavigateTo(level.center.id) : () => onLeafPress(level.center.id)}
            colors={colors}
            labelOverride={level.center.name.startsWith('finance.') ? level.center.name : undefined}
          />
        )}

        {level.peripheral.map((node, i) => {
          const pos = layout.bubbles[i];
          if (!pos) return null;
          return (
            <Bubble
              key={node.id}
              id={node.id}
              name={node.name}
              type={node.type as FinanceCategoryType}
              budgetAmount={node.actualAmount || node.budgetAmount}
              x={pos.x}
              y={pos.y}
              radius={pos.r}
              isCenter={false}
              index={i + 1}
              onPress={handleBubblePress}
              colors={colors}
              colorOverride={node.color}
            />
          );
        })}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    position: 'relative',
  },
  placeholder: {
    flex: 1,
  },
  bubbleArea: {
    position: 'relative',
    overflow: 'hidden',
  },
  breadcrumbRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 6,
    gap: 4,
  },
  breadcrumbItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  breadcrumbSep: {
    width: 4,
    height: 4,
    borderRadius: 2,
    opacity: 0.4,
  },
  breadcrumbBtn: {
    flexDirection: 'row',
  },
});