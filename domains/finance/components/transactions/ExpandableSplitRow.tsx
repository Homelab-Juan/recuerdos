import { t } from '@/i18n';
import { Animated } from 'react-native';

import { Body, Caption } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { splitRepository } from '@/lib/repositories/finance/splitRepository';
import type { SplitItem } from '@/lib/types/finance';
import type { Id } from '@/lib/convex/queries';
import { ChevronRight, Pencil } from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { FinanceTransactionRow } from './FinanceTransactionRow';
import type { FinanceTransactionRowItem } from '../../types/finance.types';
import { useWriteCount } from '@/lib/repositories/writeCounter';

type ExpandableSplitRowProps = {
  item: FinanceTransactionRowItem;
  onEdit?: (item: FinanceTransactionRowItem) => void;
  onOpenSplit?: (item: FinanceTransactionRowItem) => void;
  categoryMap: Map<string, string>;
};

export function ExpandableSplitRow({ item, onEdit, onOpenSplit, categoryMap }: ExpandableSplitRowProps) {
  const { colors, tokens } = useTheme();
  const isSplitParent = item.tx.isSplit ?? false;
  const splitWriteCount = useWriteCount(['finance_split_items']);

  const [expanded, setExpanded] = useState(false);
  const [children, setChildren] = useState<SplitItem[] | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const animHeight = useRef(new Animated.Value(0)).current;
  const previousSplitWriteCount = useRef(splitWriteCount);

  const loadChildren = useCallback(async () => {
    if (children !== undefined || loading) return;
    setLoading(true);
    try {
      const items = await splitRepository.listByTransaction(item.tx.id as string);
      setChildren(items);
      Animated.timing(animHeight, {
        toValue: items.length * 56,
        duration: 200,
        useNativeDriver: false,
      }).start();
    } catch {
      setChildren([]);
    } finally {
      setLoading(false);
    }
  }, [item.tx.id, children, loading, animHeight]);

  useEffect(() => {
    if (previousSplitWriteCount.current === splitWriteCount) return;
    previousSplitWriteCount.current = splitWriteCount;
    if (children === undefined) return;

    let cancelled = false;
    setLoading(true);
    void splitRepository.listByTransaction(item.tx.id as string).then((items) => {
      if (cancelled) return;
      setChildren(items);
      if (expanded) {
        Animated.timing(animHeight, {
          toValue: items.length * 56,
          duration: 200,
          useNativeDriver: false,
        }).start();
      }
    }).catch(() => {
      if (!cancelled) setChildren([]);
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [splitWriteCount, children, item.tx.id, expanded, animHeight]);

  const handleToggle = useCallback(() => {
    if (!expanded) {
      loadChildren();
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
  }, [expanded, loadChildren, children, animHeight]);

  const handleEdit = useCallback(() => {
    onEdit?.(item);
  }, [onEdit, item]);

  const handleOpenSplit = useCallback(() => {
    onOpenSplit?.(item);
  }, [onOpenSplit, item]);

  if (!isSplitParent) {
    return <FinanceTransactionRow {...item} onEdit={onEdit ? handleEdit : undefined} />;
  }

  return (
    <View>
      <FinanceTransactionRow
        {...item}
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
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                    borderWidth: 1,
                    borderRadius: tokens.radius.md,
                    paddingVertical: 6,
                    paddingHorizontal: 10,
                    gap: 8,
                  }}
                >
                  <Body
                    style={{
                      fontWeight: '600',
                      fontSize: 14,
                      color: item.tx.kind === 'income' ? colors.success : colors.danger,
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
