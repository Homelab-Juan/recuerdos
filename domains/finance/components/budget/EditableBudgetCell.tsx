// ── Editable year-grid cell ────────────────────────────────────────────────
//
// Phase 4a of the Year Budget Grid View. Renders a single
// `(category, month)` cell that the user can click to edit.
// On commit, calls the local `setBudgetForMonth` repository
// write (via `useSetBudgetForMonth`) which inserts or updates
// the `one_month` override for the target month — the recurring
// rule (if any) is preserved.
//
// The cell uses local state for the in-flight value (a 1-2
// frame "draft" pattern). The repository write enqueues to
// `sync_queue` and bumps the global write counter, which the
// `useSwipeableTab` `writeCount` reactivity feeds back into
// `useBudgetYearGrid` so the year grid re-reads from SQLite.
// The bubble view's pencil-icon rule list already reads from
// local SQLite (`useBudgetScreenData`), so the whole rules
// surface updates without a Convex round-trip. On a local
// error (no active budget, invalid pillar/amount) the
// repository throws before any write; the cell clears its
// in-flight marker, so it reverts to the live amount.

import { t } from '@/i18n';
import { Body, Micro } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
    Pressable,
    StyleSheet,
    Text,
    TextInput,
    View,
} from 'react-native';

import { useSetBudgetForMonth } from '../../hooks/useSetBudgetForMonth';
import { formatCellAmount } from '../../utils';
import { PILLAR_COLORS, type Pillar } from './pillarColors';

export type Deviation = 'favorable' | 'unfavorable' | 'onPlan' | 'noData' | 'future';

export type EditableBudgetCellProps = {
  categoryId: string;
  monthKey: string;
  pillar: Pillar;
  /** Current amount from the engine's tree (the live value). */
  liveAmount: number;

  /** Whether this cell is the current month (shows a small dot indicator). */
  isCurrentMonth?: boolean;
  /** Deviation indicator for the planned-vs-actual comparison. */
  deviation?: Deviation;
  /** When false, deviation badges/highlights are hidden. Default true. */
  showDeviation?: boolean;
  /** Stripe background class for alternating rows (e.g. `bg-card-alt`, from `colors.cardAlt` via the CSS-var bridge). */
  stripeBg?: string;
  /** True for months that end a quarter (Mar, Jun, Sep) — adds a stronger right border. */
  quarterEnd?: boolean;
  /** Cell width (defaults to 86). */
  width?: number;
};



export function EditableBudgetCell({
  categoryId,
  monthKey,
  pillar,
  liveAmount,
  isCurrentMonth = false,
  deviation,
  showDeviation = true,
  stripeBg,
  quarterEnd = false,
  width = 86,
}: EditableBudgetCellProps) {
  // useTheme remainder: the current-month overlay and deviation badges are
  // translucent token blends (primary/success/danger + alpha) with no single
  // bridge var; `stripeBg` is a theme class name from the caller.
  const { colors } = useTheme();

  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState<string>('');
  const [inFlightAmount, setInFlightAmount] = useState<number | null>(null);
  const inputRef = useRef<TextInput | null>(null);

  // The visible value: optimistic in-flight amount wins over
  // the live amount. The "—" sentinel for 0 is handled by
  // `formatCellAmount`.
  const displayAmount = inFlightAmount ?? liveAmount;

  const setBudget = useSetBudgetForMonth();

  // Parse the user's input into a non-negative number. Mirrors
  // the convention from `SplitTransactionSheet`'s
  // `parseAmountText` (comma decimal, trimmed, 0 on invalid).
  const parseAmount = (text: string): number => {
    const cleaned = text.replace(/,/g, '.').trim();
    if (cleaned === '') return 0;
    const n = Number.parseFloat(cleaned);
    if (!Number.isFinite(n) || n < 0) return 0;
    return n;
  };

  const beginEdit = useCallback(() => {
    setDraft(liveAmount === 0 ? '' : String(liveAmount));
    setIsEditing(true);
  }, [liveAmount]);

  // Focus the input + select all on entering edit mode.
  useEffect(() => {
    if (isEditing && inputRef.current) {
      // requestAnimationFrame ensures the TextInput is mounted
      // before we call focus().
      const id = requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
      return () => cancelAnimationFrame(id);
    }
    return undefined;
  }, [isEditing]);

  const commit = useCallback(
    async (value: string) => {
      const amount = parseAmount(value);
      setIsEditing(false);
      if (amount === liveAmount) {
        // No change — no need to write.
        return;
      }
      setInFlightAmount(amount);
      try {
        // Local write: inserts/patches the `one_month` override in
        // SQLite and enqueues it to `sync_queue`. The enqueue bumps
        // the global write counter, so `useBudgetYearGrid` re-reads
        // the tree from SQLite and this cell's `liveAmount` converges
        // to the committed amount.
        await setBudget({
          categoryId,
          monthKey,
          pillar,
          amount,
        });
      } catch (err) {
        // The repository threw before any local write (e.g. no active
        // budget, invalid pillar/amount) or the enqueue failed — nothing
        // changed on disk, so clearing the in-flight marker reverts the
        // cell to the live amount. There is no Convex cache to roll back.
        // eslint-disable-next-line no-console
        console.warn('[year-grid] setBudgetForMonth failed:', err);
      } finally {
        setInFlightAmount(null);
      }
    },
    [categoryId, liveAmount, monthKey, pillar, setBudget],
  );

  const cancel = useCallback(() => {
    setIsEditing(false);
  }, []);

  if (isEditing) {
    return (
      <View
        className="border-primary bg-card"
        style={[
          styles.cellEditing,
          {
            width,
            height: 44,
          },
        ]}
      >
        <TextInput
          ref={inputRef}
          value={draft}
          onChangeText={setDraft}
          onBlur={() => void commit(draft)}
          onSubmitEditing={() => void commit(draft)}
          onKeyPress={(e) => {
            // RN doesn't have a clean Escape handler, but
            // native key events bubble here on web. The
            // numeric keyboard on mobile doesn't have
            // Escape, so this is web-only.
            if (e.nativeEvent.key === 'Escape') {
              e.preventDefault();
              cancel();
            }
          }}
          keyboardType="decimal-pad"
          inputMode="decimal"
          selectTextOnFocus
          className="text-text"
          style={[styles.input, { backgroundColor: 'transparent' }]}
          accessibilityLabel={t('finance.year_grid_cell_a11y')
            .replace('{category}', '')
            .replace('{month}', monthKey)
            .replace('{amount}', formatCellAmount(liveAmount))}
        />
      </View>
    );
  }

  const isBadge = showDeviation && (deviation === 'favorable' || deviation === 'unfavorable');

  return (
    <View
      className={`${stripeBg ?? 'bg-card'} border-border`}
      style={[
        styles.cell,
        {
          width,
          borderRightWidth: quarterEnd ? 2.5 : 1,
        },
      ]}
    >
      {isCurrentMonth ? (
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: colors.primary,
            opacity: 0.1,
            pointerEvents: 'none',
          }}
        />
      ) : null}
      <Pressable
        onPress={beginEdit}
        style={styles.cellPressable}
        accessibilityRole="button"
        accessibilityLabel={t('finance.year_grid_cell_a11y')
          .replace('{category}', '')
          .replace('{month}', monthKey)
          .replace('{amount}', formatCellAmount(liveAmount))}
      >
        <View style={styles.cellInner}>
          {isBadge ? (
            <View
              style={[
                styles.badge,
                {
                  backgroundColor:
                    deviation === 'favorable'
                      ? colors.success + '24'
                      : colors.danger + '1F',
                },
              ]}
            >
              <Text
                style={[
                  styles.deviationArrow,
                  { color: deviation === 'favorable' ? colors.success : colors.danger },
                ]}
              >
                {deviation === 'favorable' ? '\u2197' : '\u2198'}
              </Text>
              <Body
                align="center"
                numberOfLines={1}
                style={{ color: deviation === 'favorable' ? colors.success : colors.danger, fontWeight: '600', fontVariant: ['tabular-nums'] as any }}
              >
                {formatCellAmount(displayAmount)}
              </Body>
            </View>
          ) : (
            <Body
              align="center"
              color="subtext"
              numberOfLines={1}
              style={{ fontVariant: ['tabular-nums'] as any }}
            >
              {formatCellAmount(displayAmount)}
            </Body>
          )}
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  cell: {
    width: 86,
    height: 44,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderRightWidth: 1,
    paddingHorizontal: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cellPressable: {
    flex: 1,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  cellEditing: {
    width: 86,
    height: 44,
    borderWidth: 2,
    paddingHorizontal: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cellInner: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  cellText: {
    fontVariant: ['tabular-nums'],
  },

  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  deviationArrow: {
    fontSize: 12,
    marginRight: 4,
  },
  input: {
    minHeight: 32,
    borderWidth: 0,
    borderRadius: 0,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
});

