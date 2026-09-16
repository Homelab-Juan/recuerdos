import { t } from '@/i18n';
import { Animated } from 'react-native';

import { Body, Caption } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import type { Id } from '@/lib/convex/queries';
import { ChevronRight, Pencil } from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { FinanceTransactionRow } from './FinanceTransactionRow';
import type { FinanceTransactionRowItem } from '../../types/finance.types';
import { useSplitChildren } from '../../hooks/useSplitChildren';

type ExpandableSplitRowProps = {
  item: FinanceTransactionRowItem;
  onEdit?: (item: FinanceTransactionRowItem) => void;
  onOpenSplit?: (item: FinanceTransactionRowItem) => void;
  categoryMap: Map<string, string>;
  /** LA2 (audit §6.2): compact mobile row — forwards to FinanceTransactionRow. */
  compact?: boolean;
};

export function ExpandableSplitRow({ item, onEdit, onOpenSplit, categoryMap, compact }: ExpandableSplitRowProps) {
  // useTheme remainder: lucide icon colors take string values, not vars;
  // radius tokens are structural, not colors.
  const { colors, tokens } = useTheme();
  const isSplitParent = item.tx.isSplit ?? false;

  const [expanded, setExpanded] = useState(false);
  // Subscription + children read live in the hook (S-A §3.3); only
  // expand/animation UI state stays in this presentational component.
  const { children, isLoading: loading } = useSplitChildren(item.tx.id as string, expanded);
  const animHeight = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (expanded && children !== undefined) {
      Animated.timing(animHeight, {
        toValue: children.length * 56,
        duration: 200,
        useNativeDriver: false,
      }).start();
    }
  }, [animHeight, children, expanded]);

  const handleToggle = useCallback(() => {
    if (!expanded) {
      Animated.timing(animHeight, {
        toValue: (children?.length ?? 0) * 56,
        duration: 200,
        useNativeDriver: false,
      }).start();
    } else {
      Animated.timing(animHeight, {
        toValue: 0,
        duration: 150,
        useNativeDriver: false,
      }).start();
    }
    setExpanded(!expanded);
  }, [expanded, children, animHeight]);

  const handleEdit = useCallback(() => {
    onEdit?.(item);
  }, [onEdit, item]);

  const handleOpenSplit = useCallback(() => {
    onOpenSplit?.(item);
  }, [onOpenSplit, item]);

  if (!isSplitParent) {
    return <FinanceTransactionRow {...item} compact={compact} onEdit={onEdit ? handleEdit : undefined} />;
  }

  return (
    <View>
      <FinanceTransactionRow
        {...item}
        compact={compact}
        onEdit={onEdit ? handleEdit : undefined}
        splitCount={children?.length ?? 0}
        expanded={expanded}
        onToggleExpand={handleToggle}
      />
      <Animated.View style={{ maxHeight: animHeight, overflow: 'hidden' }}>
        {loading ? (
          <View style={{ paddingVertical: 8, paddingLeft: 24 }}>
            <Body color="subtext">{t('common.loading')}</Body>
          </View>
        ) : (
          <View style={{ paddingLeft: 20, paddingRight: 4, gap: 4, paddingTop: 4, paddingBottom: 4 }}>
            {children?.map((child) => {
              const catName = child.categoryId
                ? (categoryMap.get(String(child.categoryId)) ?? '')
                : t('finance.transaction_singular');
              return (
                <View
                  key={child.id}
                  className="bg-card border-border"
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    borderWidth: 1,
                    borderRadius: tokens.radius.md,
                    paddingVertical: 6,
                    paddingHorizontal: 10,
                    gap: 8,
                  }}
                >
                  <Body
                    className={item.tx.kind === 'income' ? 'text-success' : 'text-danger'}
                    style={{
                      fontWeight: '600',
                      fontSize: 14,
                      minWidth: 56,
                      textAlign: 'right',
                    }}
                  >
                    {formatChildAmount(child.amount, item.tx.kind)}
                  </Body>
                  <Caption style={{ flex: 1, fontWeight: '500' }} numberOfLines={1}>
                    {catName}
                  </Caption>
                  {child.note ? (
                    <Caption color="subtext" numberOfLines={1} style={{ flex: 0, maxWidth: 80 }}>
                      {child.note}
                    </Caption>
                  ) : null}
                  {onOpenSplit ? (
                    <Pressable
                      onPress={handleOpenSplit}
                      hitSlop={8}
                      style={{ padding: 4 }}
                      accessibilityLabel={t('finance.split_transaction')}
                    >
                      <Pencil size={14} color={colors.subtext} />
                    </Pressable>
                  ) : null}
                  <ChevronRight size={14} color={colors.subtext} style={{ opacity: 0.4 }} />
                </View>
              );
            })}
          </View>
        )}
      </Animated.View>
    </View>
  );
}

function formatChildAmount(amount: number, kind: string): string {
  const prefix = kind === 'income' ? '' : '−';
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${prefix}${formatted} €`;
}
