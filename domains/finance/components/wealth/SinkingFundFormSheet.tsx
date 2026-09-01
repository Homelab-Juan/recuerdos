import { useEffect, useState } from 'react'
import { Sheet } from '@/shared/ui/components/sheets/Sheet'
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection'
import { Input } from '@/shared/ui/components'
import { t } from '@/i18n'
import type { SinkingFund } from '@/lib/types/finance'

export function SinkingFundFormSheet({ visible, onClose, onSave, initial }: { visible: boolean; onClose: () => void; onSave: (value: Partial<SinkingFund>) => void; initial?: SinkingFund | null }) {
  const [name, setName] = useState(initial?.name ?? '')
  const [amount, setAmount] = useState(initial ? String(initial.amount) : '')
  const [dueDate, setDueDate] = useState(initial?.dueDate ?? new Date().toISOString().slice(0, 10))
  const [cadence, setCadence] = useState(initial?.cadence ?? 'annual')
  const [quotaMode, setQuotaMode] = useState(initial?.quotaMode ?? 'fixed')
  useEffect(() => { if (visible) { setName(initial?.name ?? ''); setAmount(initial ? String(initial.amount) : ''); setDueDate(initial?.dueDate ?? new Date().toISOString().slice(0, 10)); setCadence(initial?.cadence ?? 'annual'); setQuotaMode(initial?.quotaMode ?? 'fixed') } }, [visible, initial])
  return <Sheet visible={visible} onClose={onClose} title={t('wealth.sinking_funds')} mode="edit" footerActions={{ save: { label: t('common.save'), disabled: !name.trim() || Number(amount) <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate), onPress: () => onSave({ name: name.trim(), amount: Number(amount), dueDate, cadence, quotaMode }) } }}><SheetSection label={t('wealth.sinking_fund_name')}><Input value={name} onChangeText={setName} accessibilityLabel={t('wealth.sinking_fund_name')} returnKeyType="next" /></SheetSection><SheetSection label={t('wealth.sinking_fund_amount')}><Input value={amount} onChangeText={setAmount} keyboardType="decimal-pad" accessibilityLabel={t('wealth.sinking_fund_amount')} /></SheetSection><SheetSection label={t('wealth.sinking_fund_due_date')}><Input value={dueDate} onChangeText={setDueDate} accessibilityLabel={t('wealth.sinking_fund_due_date')} /></SheetSection><SheetSection label={t('wealth.sinking_fund_cadence')}><Input value={cadence} onChangeText={value => setCadence(value as typeof cadence)} accessibilityLabel={t('wealth.sinking_fund_cadence')} /></SheetSection><SheetSection label={t('wealth.sinking_fund_quota_mode')}><Input value={quotaMode} onChangeText={value => setQuotaMode(value as typeof quotaMode)} accessibilityLabel={t('wealth.sinking_fund_quota_mode')} /></SheetSection></Sheet>
}
