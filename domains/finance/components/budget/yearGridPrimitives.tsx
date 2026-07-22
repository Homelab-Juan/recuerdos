import React from 'react';
import {
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react-native';

import { t } from '@/i18n';
import { Body, Caption, Micro } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import type { Id } from '@/lib/convex/queries';

import type { BudgetTreeNode } from '../../hooks/useBudgetTree';
import type { UseBudgetRuleFormReturn } from '../../hooks/useBudgetRuleForm';
import type { UseGoalFormReturn } from '../../hooks/useGoalForm';
import type { UseYearGridCreateReturn } from '../../hooks/useYearGridCreate';
import { BudgetRuleFormModal } from '../create/BudgetRuleFormModal';
import { GoalFormModal } from '../create/GoalFormModal';
import { RuleTypePickerModal } from '../create/RuleTypePickerModal';
import { PILLAR_COLORS, type Pillar } from './pillarColors';

const CELL_HEIGHT = 44;
const HEADER_HEIGHT = 40;
const SECTION_HEADER_HEIGHT = 44;

function pillarSectionLabel(pillar: Pillar): string {
  switch (pillar) {
    case 'income':
      return t('finance.year_grid_section_income');
    case 'expense':
      return t('finance.year_grid_section_expense');
    case 'savings':
      return t('finance.year_grid_section_savings');
    case 'investment':
      return t('finance.year_grid_section_investment');
  }
}

export type YearGridSectionHeaderProps = {
  pillar: Pillar;
  expanded: boolean;
  width: number;
  onToggle: () => void;
  onAdd: () => void;
};

export function YearGridSectionHeader({
  pillar,
  expanded,
  width,
  onToggle,
  onAdd,
}: YearGridSectionHeaderProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onToggle}
      style={[
        styles.sectionHeader,
        {
          height: SECTION_HEADER_HEIGHT,
          width,
          backgroundColor: colors.cardAlt ?? colors.card,
          borderColor: colors.border,
        },
      ]}
    >
      <View style={styles.sectionHeaderInner}>
        <View
          style={[
            styles.sectionDot,
            { backgroundColor: PILLAR_COLORS[pillar] },
          ]}
        />
        <Body style={styles.sectionHeaderText} numberOfLines={1}>
          {expanded ? '\u25BE' : '\u25B8'} {pillarSectionLabel(pillar)}
        </Body>
      </View>
      <Pressable
        onPress={onAdd}
        hitSlop={8}
        style={styles.sectionHeaderAdd}
        accessibilityRole="button"
        accessibilityLabel={t(`finance.year_grid_add_aria_${pillar}`)}
      >
        <Plus size={18} color={PILLAR_COLORS[pillar]} />
      </Pressable>
    </Pressable>
  );
}

export type YearGridNameCellProps = {
  node: BudgetTreeNode;
  depth: number;
  width: number;
  sectionPillar: Pillar;
  stripeBg?: string;
  isCollapsed?: boolean;
  onToggleParent?: () => void;
  enableLeafEdit?: boolean;
  hasRule?: boolean;
  onEditCategory?: () => void;
  a11yLabel?: string;
};

export function YearGridNameCell({
  node,
  depth,
  width,
  sectionPillar,
  stripeBg,
  isCollapsed,
  onToggleParent,
  enableLeafEdit,
  hasRule,
  onEditCategory,
  a11yLabel,
}: YearGridNameCellProps) {
  const { colors } = useTheme();
  const isParent = node.childIds.length > 0;

  let chevron: React.ReactNode = null;
  let handlePress: (() => void) | undefined;
  let derivedA11y: string | undefined;

  if (isParent && onToggleParent) {
    chevron = isCollapsed ? (
      <ChevronRight size={16} color={colors.subtext} style={styles.nameCellChevron} />
    ) : (
      <ChevronDown size={16} color={colors.subtext} style={styles.nameCellChevron} />
    );
    handlePress = onToggleParent;
    derivedA11y = isCollapsed
      ? t('finance.year_grid_disclose_expand_a11y').replace('{category}', node.name)
      : t('finance.year_grid_disclose_collapse_a11y').replace('{category}', node.name);
  } else if (enableLeafEdit && hasRule && onEditCategory) {
    chevron = <ChevronRight size={16} color={colors.subtext} style={styles.nameCellChevron} />;
    handlePress = onEditCategory;
    derivedA11y = t('finance.year_grid_edit_rule_a11y').replace('{category}', node.name);
  }

  const interactive = handlePress !== undefined;

  return (
    <Pressable
      onPress={handlePress}
      disabled={!interactive}
      accessibilityRole={interactive ? 'button' : undefined}
      accessibilityLabel={a11yLabel ?? derivedA11y}
      style={[
        styles.nameCell,
        {
          height: CELL_HEIGHT,
          width,
          borderColor: colors.border,
          backgroundColor: stripeBg ?? colors.card,
        },
        interactive ? styles.nameCellClickable : null,
      ]}
    >
      <View
        style={[
          styles.nameCellColor,
          { backgroundColor: node.color ?? PILLAR_COLORS[sectionPillar] },
        ]}
      />
      <View style={{ width: depth * 16, flexShrink: 0 }} />
      <Body
        numberOfLines={1}
        style={[
          styles.nameCellText,
          isParent ? styles.nameCellTextParent : null,
        ]}
      >
        {node.name}
      </Body>
      {chevron}
    </Pressable>
  );
}

export type YearGridMonthHeaderProps = {
  monthKey: string;
  width: number;
  isCurrent: boolean;
  isQuarterEnd?: boolean;
  highlightStyle?: 'overlay' | 'border';
  shortMonthLabel: (monthKey: string) => string;
};

export function YearGridMonthHeader({
  monthKey,
  width,
  isCurrent,
  isQuarterEnd,
  highlightStyle = 'overlay',
  shortMonthLabel,
}: YearGridMonthHeaderProps) {
  const { colors } = useTheme();
  const borderHighlight = highlightStyle === 'border';

  return (
    <View
      style={[
        styles.monthHeaderCell,
        {
          width,
          height: HEADER_HEIGHT,
          backgroundColor: colors.card,
          borderColor: isCurrent && borderHighlight ? colors.primary : colors.border,
          borderLeftWidth: isCurrent && borderHighlight ? 2 : 1,
          borderRightWidth: isQuarterEnd ? 2.5 : isCurrent && borderHighlight ? 2 : 1,
        },
      ]}
    >
      {isCurrent && highlightStyle === 'overlay' ? (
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
      <Caption
        color={isCurrent ? 'primary' : 'subtext'}
        align="center"
        style={isCurrent && highlightStyle === 'overlay' ? { fontWeight: '700' } : undefined}
      >
        {shortMonthLabel(monthKey)}
      </Caption>
    </View>
  );
}

export type YearGridCreateModalsProps = {
  create: UseYearGridCreateReturn;
  activeBudgetForm: UseBudgetRuleFormReturn | null;
  activeGoalForm: UseGoalFormReturn | null;
  categoryTree: Array<{ id: Id<'finance_categories'>; name: string; depth: number }>;
};

export function YearGridCreateModals({
  create,
  activeBudgetForm,
  activeGoalForm,
  categoryTree,
}: YearGridCreateModalsProps) {
  return (
    <>
      {create.step.kind === 'type' ? (
        <RuleTypePickerModal
          visible
          pillar={create.step.pillar}
          onClose={create.close}
          onPick={create.chooseType}
        />
      ) : null}

      {activeBudgetForm ? (
        <BudgetRuleFormModal
          visible
          onClose={create.close}
          onSuccess={create.close}
          form={activeBudgetForm}
          categories={categoryTree.map((c) => ({ id: c.id, name: c.name, depth: c.depth }))}
        />
      ) : null}

      {activeGoalForm && create.step.kind === 'goal-form' ? (
        <GoalFormModal
          visible
          onClose={create.close}
          onSuccess={create.close}
          form={activeGoalForm}
          initialPillar={
            create.step.pillar === 'savings' || create.step.pillar === 'investment'
              ? create.step.pillar
              : 'savings'
          }
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  sectionHeader: {
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionHeaderInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  sectionHeaderText: {
    fontWeight: '600',
  },
  sectionHeaderAdd: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  nameCell: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderRightWidth: 1,
    paddingLeft: 0,
    paddingRight: 8,
  },
  nameCellColor: {
    width: 4,
    height: '70%',
    marginRight: 8,
    borderRadius: 2,
  },
  nameCellText: {
    flex: 1,
  },
  nameCellTextParent: {
    fontWeight: '600',
  },
  nameCellChevron: {
    marginLeft: 6,
  },
  nameCellClickable: {
    opacity: 1,
  },
  monthHeaderCell: {
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderRightWidth: 1,
    borderLeftWidth: 1,
    paddingHorizontal: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
