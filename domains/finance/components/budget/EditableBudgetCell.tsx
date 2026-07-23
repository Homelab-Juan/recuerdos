// ── Editable year-grid cell ────────────────────────────────────────────────
//
// Phase 4a of the Year Budget Grid View. Renders a single
// `(category, month)` cell that the user can click to edit.
// On commit, calls the `setBudgetForMonth` mutation which
// inserts or updates the `one_month` override for the
// target month — the recurring rule (if any) is preserved.
//
// The cell uses local state for the in-flight value (a 1-2
// frame "draft" pattern), AND Convex's `optimisticUpdate`
// on the rules list query. The local state makes the cell
// re-render immediately with the typed value; the
// optimistic update makes the rules list (consumed by the
// bubble view's pencil icon) update immediately too. On
// server rejection, Convex automatically rolls back the
// list query; the cell's local state is cleared in the
// catch handler, so the cell reverts to the live amount.

import { t } from '@/i18n';
import { useOptimisticConvexMutation } from '@/lib/convex/mutations';
import { api } from '@/lib/convex/queries';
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

import { useFinanceScope } from '../../hooks/useFinanceScope';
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
  /** Stripe background for alternating rows (ignored when isCurrentMonth). */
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
  const { colors } = useTheme();
  const { scope, getScopeQueryParams } = useFinanceScope();
  const scopeParams = getScopeQueryParams();

  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState<string>('');
  const [inFlightAmount, setInFlightAmount] = useState<number | null>(null);
  const inputRef = useRef<TextInput | null>(null);

  // The visible value: optimistic in-flight amount wins over
  // the live amount. The "—" sentinel for 0 is handled by
  // `formatCellAmount`.
  const displayAmount = inFlightAmount ?? liveAmount;

  const setBudget = useOptimisticConvexMutation(
    api['finance/budgetRules'].setBudgetForMonth,
    (localStore, args) => {
      // Convex's `optimisticUpdate` mutates the local
      // reactive store so the rules list query (consumed
      // by the bubble view's pencil icon and by the
      // year-grid view's "Delete for this month" handler)
      // re-renders immediately. If the server rejects,
      // Convex automatically rolls back. First use of
      // `optimisticUpdate` in this codebase.
      const listArgs: {
        scope: typeof scope;
      } = { scope };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const current = (localStore as any).getQuery(
        api['finance/budgetRules'].listBudgetRules,
        listArgs,
      );
      if (!current) return;
      const existing = current.find(
        (r: { kind: string; monthKey?: string; categoryId: string; pillar: string; ruleId: string }) =>
          r.kind === 'one_month' &&
          r.monthKey === args.monthKey &&
          r.categoryId === args.categoryId &&
          r.pillar === args.pillar,
      );
      if (existing) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (localStore as any).setQuery(
          api['finance/budgetRules'].listBudgetRules,
          listArgs,
          current.map((r: { ruleId: string }) =>
            r.ruleId === existing.ruleId
              ? { ...r, amount: args.amount }
              : r,
          ),
        );
      } else {
        // Insert a synthetic one_month rule. The real
        // _id arrives on server confirmation. The
        // synthetic's `ruleId` is a deterministic sentinel
        // so a subsequent optimistic update for the same
        // (category, month, pillar) finds it instead of
        // inserting a duplicate.
        const sentinelRuleId = `__optimistic__${categoryId}_${monthKey}`;
        const synthetic = {
          ruleId: sentinelRuleId,
          userId: 'optimistic' as never,
          groupId: undefined,
          categoryId: args.categoryId,
          pillar: args.pillar,
          kind: 'one_month' as const,
          amount: args.amount,
          frequency: undefined,
          goalId: undefined,
          monthKey: args.monthKey,
          monthOfYear: undefined,
          isActive: true,
          isShared: false as const,
          ownerId: 'optimistic' as never,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (localStore as any).setQuery(
          api['finance/budgetRules'].listBudgetRules,
          listArgs,
          [...current, synthetic],
        );
      }
    },
  );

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
        // No change — no need to round-trip the server.
        return;
      }
      setInFlightAmount(amount);
      try {
        await setBudget({
          categoryId: categoryId as never,
          monthKey,
          pillar,
          amount,
        });
      } catch (err) {
        // Convex already rolled back the rules list
        // optimistic update. We just need to clear our
        // local in-flight marker so the cell reverts to
        // the live amount.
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
        style={[
          styles.cellEditing,
          {
            width,
            height: 44,
            borderColor: colors.primary,
            backgroundColor: colors.card,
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
          style={[
            styles.input,
            { color: colors.text, backgroundColor: 'transparent' },
          ]}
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
      style={[
        styles.cell,
        {
          width,
          backgroundColor: stripeBg ?? colors.card,
          borderColor: colors.border,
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

// (Re-exported for the year-grid view that wires the cell.)
export { PILLAR_COLORS };
