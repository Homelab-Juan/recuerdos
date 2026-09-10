import { t } from '@/i18n';
import { Badge, Body, Caption } from '@/shared/ui/components';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { useTheme } from '@/shared/ui/theme';
import {
  ArrowDown,
  ArrowUp,
  Check,
  GripVertical,
  Landmark,
  PiggyBank,
  RotateCcw,
  TrendingUp,
  Wallet,
} from 'lucide-react-native';
import { useMemo } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import Animated, {
  LinearTransition,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useFundingSourcePreferences } from '../../hooks';
import { formatFinanceAmount } from '../../utils';
import type { FundingCategory } from '../../utils/monthlyPlanning';

const SPRING_CONFIG = { damping: 20, stiffness: 220 };

function getCategoryIcon(cat: FundingCategory) {
  switch (cat) {
    case 'checking':
      return Landmark;
    case 'savings':
      return PiggyBank;
    case 'investment':
      return TrendingUp;
    default:
      return Wallet;
  }
}

function getCategoryLabel(cat: FundingCategory): string {
  switch (cat) {
    case 'checking':
      return t('finance.account_type_checking');
    case 'savings':
      return t('finance.account_type_savings');
    case 'investment':
      return t('finance.account_type_investment');
    default:
      return cat;
  }
}

export type FundingSourcePreferencesModalProps = {
  visible: boolean;
  onClose: () => void;
  accounts: { id: string; name: string; type?: string; currentBalance: number }[];
};

export function FundingSourcePreferencesModal({
  visible,
  onClose,
  accounts,
}: FundingSourcePreferencesModalProps) {
  const { colors } = useTheme();
  const {
    preferences,
    reorderCategories,
    reorderAccounts,
    toggleAccountDisabled,
    resetToDefaults,
  } = useFundingSourcePreferences();

  // Group non-credit accounts by type
  const accountsByCategory = useMemo(() => {
    const map: Record<FundingCategory, typeof accounts> = {
      checking: [],
      savings: [],
      investment: [],
    };
    for (const acc of accounts) {
      if (acc.type === 'credit') continue;
      const cat = (acc.type as FundingCategory) || 'checking';
      if (map[cat]) {
        map[cat].push(acc);
      }
    }
    return map;
  }, [accounts]);

  const moveCategory = (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= preferences.categoryOrder.length) return;
    const newOrder = [...preferences.categoryOrder];
    const [moved] = newOrder.splice(index, 1);
    newOrder.splice(targetIndex, 0, moved);
    reorderCategories(newOrder);
  };

  const moveAccount = (category: FundingCategory, index: number, direction: 'up' | 'down', accountList: string[]) => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= accountList.length) return;
    const newOrder = [...accountList];
    const [moved] = newOrder.splice(index, 1);
    newOrder.splice(targetIndex, 0, moved);
    reorderAccounts(category, newOrder);
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={t('finance.funding_sources_title')}
      subtitle={t('finance.funding_sources_subtitle')}
      mode="single"
      scrollable
      maxHeight={750}
      footerActions={{
        action: { label: t('common.done'), onPress: onClose },
      }}
    >
      <View style={styles.container}>
        {/* Reset Action */}
        <View style={styles.topActionsRow}>
          <TouchableOpacity
            onPress={resetToDefaults}
            style={[styles.resetButton, { borderColor: colors.border }]}
            accessibilityRole="button"
          >
            <RotateCcw size={14} color={colors.subtext} />
            <Caption color="subtext" style={{ fontWeight: '600' }}>
              {t('finance.funding_sources_reset')}
            </Caption>
          </TouchableOpacity>
        </View>

        {/* Categories Priority Order */}
        <Animated.View layout={LinearTransition.springify().damping(18).stiffness(200)} style={styles.categoriesList}>
          {preferences.categoryOrder.map((cat, catIndex) => {
            const Icon = getCategoryIcon(cat);
            const rawCatAccounts = accountsByCategory[cat] ?? [];
            const customOrder = preferences.accountOrder[cat] ?? [];

            // Sort category accounts according to custom order
            const sortedCatAccounts = [...rawCatAccounts].sort((a, b) => {
              const idxA = customOrder.indexOf(a.id);
              const idxB = customOrder.indexOf(b.id);
              const rankA = idxA === -1 ? 999 : idxA;
              const rankB = idxB === -1 ? 999 : idxB;
              if (rankA !== rankB) return rankA - rankB;
              return a.name.localeCompare(b.name);
            });

            const sortedIds = sortedCatAccounts.map((a) => a.id);

            return (
              <Animated.View
                key={cat}
                layout={LinearTransition.springify().damping(18).stiffness(200)}
                style={[
                  styles.categorySection,
                  {
                    borderColor: colors.border,
                    backgroundColor: colors.card,
                    shadowColor: colors.shadow ?? '#000',
                  },
                ]}
              >
                {/* Category Header with Priority # and Reorder arrows */}
                <View style={styles.categoryHeader}>
                  <View style={styles.categoryTitleGroup}>
                    <GripVertical size={16} color={colors.subtext} style={{ opacity: 0.7 }} />
                    <View
                      style={[
                        styles.catIconContainer,
                        { backgroundColor: colors.surface ?? colors.inputBg },
                      ]}
                    >
                      <Icon size={18} color={colors.primary} />
                    </View>
                    <View>
                      <Body style={styles.categoryTitle}>{getCategoryLabel(cat)}</Body>
                      <Caption color="subtext">
                        {sortedCatAccounts.length === 1
                          ? `1 ${t('finance.account')}`
                          : `${sortedCatAccounts.length} ${t('finance.accounts')}`}
                      </Caption>
                    </View>
                  </View>

                  <View style={styles.categoryControls}>
                    <Badge tone="primary" label={`#${catIndex + 1}`} />
                    <TouchableOpacity
                      disabled={catIndex === 0}
                      onPress={() => moveCategory(catIndex, 'up')}
                      style={[
                        styles.arrowButton,
                        { borderColor: colors.border, opacity: catIndex === 0 ? 0.3 : 1 },
                      ]}
                      accessibilityRole="button"
                    >
                      <ArrowUp size={14} color={colors.text} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      disabled={catIndex === preferences.categoryOrder.length - 1}
                      onPress={() => moveCategory(catIndex, 'down')}
                      style={[
                        styles.arrowButton,
                        {
                          borderColor: colors.border,
                          opacity: catIndex === preferences.categoryOrder.length - 1 ? 0.3 : 1,
                        },
                      ]}
                      accessibilityRole="button"
                    >
                      <ArrowDown size={14} color={colors.text} />
                    </TouchableOpacity>
                  </View>
                </View>

                {/* Accounts list inside this category */}
                {sortedCatAccounts.length > 0 ? (
                  <Animated.View
                    layout={LinearTransition.springify().damping(18).stiffness(200)}
                    style={[styles.accountsList, { borderTopColor: colors.border }]}
                  >
                    {sortedCatAccounts.map((acc, accIndex) => {
                      const isDisabled = preferences.disabledAccountIds.includes(acc.id);

                      return (
                        <Animated.View
                          key={acc.id}
                          layout={LinearTransition.springify().damping(18).stiffness(200)}
                          style={[
                            styles.accountRow,
                            {
                              borderBottomColor: colors.border,
                              opacity: isDisabled ? 0.5 : 1,
                            },
                          ]}
                        >
                          {/* Grip handle */}
                          <GripVertical size={14} color={colors.subtext} style={{ opacity: 0.6 }} />

                          {/* Toggle active for funding */}
                          <TouchableOpacity
                            onPress={() => toggleAccountDisabled(acc.id)}
                            style={[
                              styles.toggleButton,
                              {
                                backgroundColor: isDisabled
                                  ? colors.surface ?? colors.inputBg
                                  : colors.primary,
                                borderColor: colors.border,
                              },
                            ]}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: !isDisabled }}
                          >
                            {!isDisabled ? <Check size={12} color={colors.onPrimary ?? '#fff'} /> : null}
                          </TouchableOpacity>

                          {/* Account Info */}
                          <View style={styles.accountInfo}>
                            <Body style={[styles.accountName, isDisabled && { color: colors.subtext }]}>
                              {acc.name}
                            </Body>
                            <Caption color="subtext">
                              {formatFinanceAmount(acc.currentBalance)}
                            </Caption>
                          </View>

                          {/* Account In-Category Reorder Controls */}
                          {sortedCatAccounts.length > 1 ? (
                            <View style={styles.accountControls}>
                              <TouchableOpacity
                                disabled={accIndex === 0}
                                onPress={() => moveAccount(cat, accIndex, 'up', sortedIds)}
                                style={[
                                  styles.smallArrowButton,
                                  { borderColor: colors.border, opacity: accIndex === 0 ? 0.3 : 1 },
                                ]}
                                accessibilityRole="button"
                              >
                                <ArrowUp size={12} color={colors.text} />
                              </TouchableOpacity>
                              <TouchableOpacity
                                disabled={accIndex === sortedCatAccounts.length - 1}
                                onPress={() => moveAccount(cat, accIndex, 'down', sortedIds)}
                                style={[
                                  styles.smallArrowButton,
                                  {
                                    borderColor: colors.border,
                                    opacity: accIndex === sortedCatAccounts.length - 1 ? 0.3 : 1,
                                  },
                                ]}
                                accessibilityRole="button"
                              >
                                <ArrowDown size={12} color={colors.text} />
                              </TouchableOpacity>
                            </View>
                          ) : null}
                        </Animated.View>
                      );
                    })}
                  </Animated.View>
                ) : (
                  <View style={[styles.emptyCategoryNotice, { borderTopColor: colors.border }]}>
                    <Caption color="subtext" style={{ fontStyle: 'italic' }}>
                      {t('common.empty')}
                    </Caption>
                  </View>
                )}
              </Animated.View>
            );
          })}
        </Animated.View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 14,
    paddingBottom: 8,
  },
  topActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  resetButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  categoriesList: {
    gap: 14,
  },
  categorySection: {
    borderWidth: 1,
    borderRadius: 14,
    overflow: 'hidden',
  },
  categoryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
  },
  categoryTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  catIconContainer: {
    width: 34,
    height: 34,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  categoryControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  arrowButton: {
    width: 28,
    height: 28,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountsList: {
    borderTopWidth: 1,
  },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 10,
  },
  toggleButton: {
    width: 20,
    height: 20,
    borderRadius: 4,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountInfo: {
    flex: 1,
    gap: 2,
  },
  accountName: {
    fontSize: 14,
    fontWeight: '600',
  },
  accountControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  smallArrowButton: {
    width: 24,
    height: 24,
    borderRadius: 4,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyCategoryNotice: {
    borderTopWidth: 1,
    padding: 14,
    alignItems: 'center',
  },
});
