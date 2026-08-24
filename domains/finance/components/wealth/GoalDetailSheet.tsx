import { getLocale, t } from '@/i18n'
import { formatDisplayDate } from '@/shared/utils/dateUtils'
import { DataCard } from '@/shared/ui/components/DataCard'
import { Sheet } from '@/shared/ui/components/sheets/Sheet'
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider'
import { formatFinanceAmount } from '../../utils'
import type { GoalProgress } from '../../hooks/useWealthManagement'

type GoalDetailSheetProps = {
  visible: boolean
  onClose: () => void
  onEdit: () => void
  onDelete: () => void
  progress: GoalProgress | null
}

export function GoalDetailSheet({ visible, onClose, onEdit, onDelete, progress }: GoalDetailSheetProps) {
  const { showConfirm } = useConfirm()
  if (!progress) return null

  const { goal, current, remaining, plannedMonthly, monthsLeft } = progress
  const locale = getLocale()
  const pillarLabel = goal.pillar === 'savings'
    ? t('finance.budget_savings')
    : t('finance.budget_investments')

  const confirmDelete = () => showConfirm({
    title: t('finance.delete_goal_title'),
    message: t('finance.delete_goal_confirm'),
    confirmLabel: t('finance.delete_goal_action'),
    destructive: true,
    onConfirm: onDelete,
  })

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      mode="detail"
      title={goal.name}
      subtitle={pillarLabel}
      footerActions={{ actions: [
        { label: t('common.edit'), onPress: onEdit, variant: 'primary' },
        { label: t('finance.delete_goal_action'), onPress: confirmDelete, variant: 'danger' },
        { label: t('common.close'), onPress: onClose, variant: 'secondary' },
      ] }}
    >
      <DataCard
        title={goal.name}
        meta={[
          { label: t('wealth.current'), value: formatFinanceAmount(current) },
          { label: t('wealth.target'), value: formatFinanceAmount(goal.targetAmount) },
          { label: t('wealth.remaining'), value: formatFinanceAmount(remaining) },
          { label: t('wealth.goal_monthly_contribution'), value: plannedMonthly > 0 ? formatFinanceAmount(plannedMonthly) : t('common.value_not_available'), valueColor: 'primary' },
          { label: t('wealth.goal_pillar'), value: pillarLabel },
          { label: t('wealth.goal_deadline'), value: goal.estimatedGoalDayKey ? formatDisplayDate(goal.estimatedGoalDayKey, locale) : t('common.value_not_available') },
          { label: t('wealth.goal_pace'), value: goal.userMonthlyPace ? formatFinanceAmount(goal.userMonthlyPace) : t('common.value_not_available') },
          { label: t('wealth.goal_start_date'), value: formatDisplayDate(goal.startDayKey, locale) },
          ...(monthsLeft > 0 ? [{ label: t('wealth.goal_months_left'), value: String(monthsLeft) }] : []),
        ]}
        metaColumns={1}
      />
    </Sheet>
  )
}
