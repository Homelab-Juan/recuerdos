// ── Bubble breadcrumb ──────────────────────────────────────────────────────
//
// Header piece for the bubble canvas. At the root level the
// breadcrumb is hidden (the canvas itself communicates the tap
// affordance). At deeper levels it shows `‹ <active name>` plus a
// right-aligned `R / P · N categorías` summary.

import { Pressable, StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { Body, Caption } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';

import { formatFinanceAmount } from '../../utils';

export type BubbleBreadcrumbProps = {
  /** Active node's display name. */
  activeName: string;
  /** Realized for the active node, for the summary line. */
  realized: number;
  /** Planned for the active node, for the summary line. */
  planned: number;
  /** Number of children categories at this level (for the summary). */
  childCount: number;
  /** True when the user has drilled in (path.length > 0). */
  canGoBack: boolean;
  onBack: () => void;
  /** Reserve the header space without showing incomplete data while loading. */
  placeholder?: boolean;
};

export function BubbleBreadcrumb({
  activeName,
  realized,
  planned,
  childCount,
  canGoBack,
  onBack,
  placeholder = false,
}: BubbleBreadcrumbProps) {
  const { colors } = useTheme();

  return (
    <View style={styles.row}>
      {placeholder ? null : canGoBack ? (
        <Pressable
          onPress={onBack}
          hitSlop={8}
          style={styles.backButton}
          accessibilityLabel={t('finance.budget_back')}
        >
          <Body style={[styles.backChevron, { color: colors.primary }]}>
            {'‹'}
          </Body>
        </Pressable>
      ) : (
        <View style={styles.backButton} />
      )}
      {!placeholder ? (
        <View style={styles.titleBlock}>
          <Body style={styles.title}>
            {canGoBack ? activeName : t('finance.budget_breadcrumb_total')}
          </Body>
          <Caption color="subtext" style={styles.subtitle}>
            {canGoBack
              ? `${formatFinanceAmount(realized)} / ${formatFinanceAmount(planned)} · ${t('finance.list_view_categories_count').replace('{n}', String(childCount))}`
              : t('finance.budget_breadcrumb_total_summary', {
                  spent: formatFinanceAmount(realized),
                  planned: formatFinanceAmount(planned),
                })}
          </Caption>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 8,
    gap: 8,
    minHeight: 56,
  },
  backButton: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backChevron: {
    fontSize: 22,
    fontWeight: '700',
  },
  titleBlock: {
    flex: 1,
  },
  title: {
    fontWeight: '700',
    fontSize: 15,
  },
  subtitle: {
    fontSize: 12,
    marginTop: 1,
  },
});
