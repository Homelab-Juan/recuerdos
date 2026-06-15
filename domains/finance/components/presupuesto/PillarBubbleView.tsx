import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';

import { Body } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { t } from '@/i18n';

import { Bubble } from '../Bubble';
import { formatFinanceAmount } from '../../utils';
import type { PillarView, PillarViewRow } from '../../hooks/usePillarBubbleView';
import { SharedBadge } from './SharedBadge';

export type PillarBubbleViewProps = {
  view: PillarView;
  onContainerPress?: (pillar: 'savings' | 'investment') => void;
  onRowPress?: (row: PillarViewRow) => void;
  onCenterPress?: () => void;
};

type BubbleLayout = { x: number; y: number; r: number };

const PILLAR_DOTS: Record<'income' | 'expense' | 'savings' | 'investment', string> = {
  income: '🟢',
  expense: '🔴',
  savings: '🔵',
  investment: '🟠',
};

function computeLayout(
  centerAmount: number,
  peripheralAmounts: number[],
  containerWidth: number,
  containerHeight: number,
): { center: BubbleLayout; bubbles: BubbleLayout[] } {
  const cx = containerWidth / 2;
  const cy = containerHeight / 2;
  if (containerWidth < 10 || containerHeight < 10) {
    return { center: { x: cx, y: cy, r: 50 }, bubbles: [] };
  }
  const all = [centerAmount, ...peripheralAmounts.filter((a) => a > 0)];
  const maxAmount = Math.max(...all, 1);

  const minCenterR = 50;
  const maxCenterR = Math.min(containerWidth, containerHeight) * 0.17;
  const centerR =
    minCenterR +
    (Math.sqrt(Math.abs(centerAmount)) / Math.sqrt(maxAmount)) *
      (maxCenterR - minCenterR);

  const minBubbleR = 28;
  const maxBubbleR = maxCenterR * 0.85;

  const bubbles: BubbleLayout[] = peripheralAmounts.map((amount, i) => {
    const r =
      amount > 0
        ? minBubbleR +
          (Math.sqrt(amount) / Math.sqrt(maxAmount)) * (maxBubbleR - minBubbleR)
        : minBubbleR;
    const angle = (2 * Math.PI * i) / Math.max(1, peripheralAmounts.length) - Math.PI / 2;
    const dist = centerR + r + 14 + (i % 2 === 0 ? 6 : 0);
    return { x: cx + dist * Math.cos(angle), y: cy + dist * Math.sin(angle), r };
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
      bubbles[i].x = Math.max(
        bubbles[i].r + 4,
        Math.min(containerWidth - bubbles[i].r - 4, bubbles[i].x),
      );
      bubbles[i].y = Math.max(
        bubbles[i].r + 4,
        Math.min(containerHeight - bubbles[i].r - 4, bubbles[i].y),
      );
    }
  }

  return { center: { x: cx, y: cy, r: centerR }, bubbles };
}

export function PillarBubbleView({
  view,
  onContainerPress,
  onRowPress,
  onCenterPress,
}: PillarBubbleViewProps) {
  const { colors } = useTheme();
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });

  // Group non-container rows by pillar so we can render each pillar's
  // own bubble cluster. For now we use a flat layout: center = total
  // income, peripheral = expense categories + container bubbles for
  // savings/investment.
  const center = useMemo(() => {
    return {
      id: '__income__',
      name: t('finance.budget_income'),
      budgetAmount: view.totalsByPillar.income.planned,
      actualAmount: view.totalsByPillar.income.realized,
    };
  }, [view.totalsByPillar.income]);

  const peripheral = useMemo(() => {
    const out: {
      id: string;
      name: string;
      budgetAmount: number;
      actualAmount: number;
      isContainer: boolean;
      pillar: 'income' | 'expense' | 'savings' | 'investment';
    }[] = [];
    // Add container rows first (savings, investment) — they get bigger
    // bubbles by virtue of having multiple goals
    for (const r of view.rows) {
      if (!r.isContainer) continue;
      out.push({
        id: r.id,
        name:
          r.pillar === 'savings'
            ? t('finance.budget_savings')
            : t('finance.budget_investments'),
        budgetAmount: r.planned,
        actualAmount: r.realized,
        isContainer: true,
        pillar: r.pillar,
      });
    }
    // Then expense categories (non-goal, non-container rows)
    for (const r of view.rows) {
      if (r.isContainer) continue;
      if (r.pillar !== 'expense') continue;
      out.push({
        id: r.id,
        name: r.name,
        budgetAmount: r.planned,
        actualAmount: r.realized,
        isContainer: false,
        pillar: r.pillar,
      });
    }
    return out;
  }, [view.rows]);

  const peripheralAmounts = useMemo(
    () => peripheral.map((p) => Math.abs(p.actualAmount) + Math.abs(p.budgetAmount)),
    [peripheral],
  );

  const centerAmount =
    Math.abs(center.actualAmount) + Math.abs(center.budgetAmount);

  const layout = useMemo(
    () =>
      computeLayout(
        centerAmount,
        peripheralAmounts,
        containerSize.width,
        containerSize.height,
      ),
    [centerAmount, peripheralAmounts, containerSize.width, containerSize.height],
  );

  const opacity = useSharedValue(1);
  const layoutScale = useSharedValue(1);

  const handleBubblePress = useCallback(
    (id: string) => {
      const node = peripheral.find((p) => p.id === id);
      if (!node) return;
      if (node.isContainer) {
        onContainerPress?.(node.pillar as 'savings' | 'investment');
        return;
      }
      const row = view.rows.find((r) => r.id === id);
      if (row) onRowPress?.(row);
    },
    [peripheral, view.rows, onContainerPress, onRowPress],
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

  if (peripheral.length === 0) {
    // No expense/savings/investment rows yet (income-only setup):
    // render the center income bubble alone so the user can see
    // their planned income.
    return (
      <View style={[styles.container, styles.emptyHint]}>
        {layout.center.r > 0 && (
          <View style={styles.centerWrapper}>
            <Bubble
              id={center.id}
              name={center.name}
              budgetAmount={center.budgetAmount}
              actualAmount={center.actualAmount}
              x={layout.center.x}
              y={layout.center.y}
              radius={layout.center.r}
              isCenter
              index={0}
              onPress={() => {
                onCenterPress?.();
              }}
              colors={colors}
              colorOverride={colors.success}
            />
            <Body color="subtext" style={styles.emptyHintText}>
              {t('finance.budget_no_data')}
            </Body>
          </View>
        )}
      </View>
    );
  }

  return (
    <View style={styles.container} onLayout={handleLayout}>
      <View style={styles.tabs}>
        <Body style={styles.tabsSummary}>
          {(['income', 'expense', 'savings', 'investment'] as const).map((p, i) => {
            const totals = view.totalsByPillar[p];
            const label =
              p === 'income'
                ? t('finance.budget_income')
                : p === 'expense'
                ? t('finance.expense')
                : p === 'savings'
                ? t('finance.budget_savings')
                : t('finance.budget_investments');
            const dot = PILLAR_DOTS[p];
            return (
              <Body
                key={p}
                style={styles.tabsPillarItem}
              >
                <Body style={styles.tabsPillarDot}>{dot}</Body> {label}{' '}
                <Body color="subtext" style={styles.tabsPillarAmount}>
                  {formatFinanceAmount(totals.realized)} / {formatFinanceAmount(totals.planned)}
                </Body>
                {i < 3 ? <Body color="subtext" style={styles.tabsSeparator}> · </Body> : null}
              </Body>
            );
          })}
        </Body>
      </View>
      {/* Shared marker: if any row in the view is shared, surface a
          single badge in the corner so the grantee knows the totals
          include the owner's data. */}
      {view.rows.some((r) => r.isShared) ? (
        <View style={styles.sharedCorner}>
          <SharedBadge compact />
        </View>
      ) : null}
      <Animated.View
        style={[styles.bubbleArea, { height: containerSize.height }, animatedStyle]}
      >
        {layout.center.r > 0 && (
          <Bubble
            id={center.id}
            name={center.name}
            budgetAmount={center.budgetAmount}
            actualAmount={center.actualAmount}
            x={layout.center.x}
            y={layout.center.y}
            radius={layout.center.r}
            isCenter
            index={0}
            onPress={() => {
              /* tap on income — leave no-op for now */
            }}
            colors={colors}
            colorOverride={colors.success}
          />
        )}
        {peripheral.map((node, i) => {
          const pos = layout.bubbles[i];
          if (!pos) return null;
          const colorOverride = node.isContainer
            ? node.pillar === 'savings'
              ? '#3B82F6'
              : '#F59E0B'
            : undefined;
          return (
            <Bubble
              key={node.id}
              id={node.id}
              name={node.name}
              budgetAmount={node.budgetAmount}
              actualAmount={node.actualAmount}
              x={pos.x}
              y={pos.y}
              radius={pos.r}
              isCenter={false}
              index={i + 1}
              onPress={handleBubblePress}
              colors={colors}
              colorOverride={colorOverride}
            />
          );
        })}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    minHeight: 360,
    position: 'relative',
  },
  emptyHint: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  emptyHintText: {
    textAlign: 'center',
    paddingHorizontal: 24,
  },
  placeholder: {
    flex: 1,
  },
  bubbleArea: {
    position: 'relative',
    overflow: 'hidden',
  },
  tabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 12,
    paddingBottom: 8,
  },
  tabsSummary: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    fontSize: 11,
  },
  tabsPillarItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  tabsPillarDot: {
    fontSize: 8,
  },
  tabsPillarAmount: {
    fontSize: 11,
    opacity: 0.6,
  },
  tabsSeparator: {
    fontSize: 11,
    marginHorizontal: 4,
  },
  sharedCorner: {
    position: 'absolute',
    top: 4,
    right: 12,
  },
});
