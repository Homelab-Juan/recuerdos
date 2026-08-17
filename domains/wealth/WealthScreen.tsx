import { useState, type ReactElement } from 'react'
import { useRouter } from 'expo-router'
import { t } from '@/i18n'
import { Button, Body, Card, Input, TitleL, TitleM } from '@/shared/ui/components'
import { ChipGroup } from '@/shared/ui/components/sheets/ChipGroup'
import { PickerSheet } from '@/shared/ui/components/sheets/PickerSheet'
import { Screen } from '@/shared/ui/layout'
import { Sheet } from '@/shared/ui/components/sheets/Sheet'
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection'
import { useTheme } from '@/shared/ui/theme'
import { GoalFormModal, useGoalForm } from '@/domains/finance'
import { useWealthManagement } from './hooks/useWealthManagement'
import type { InvestmentAssetType } from '@/lib/types/wealth'
import type { InvestmentGroupId } from '@/lib/types/branded'

export function WealthScreen() {
  const { colors } = useTheme()
  const router = useRouter()
  const { goals, assets, groups, assetContributions, isLoading, reload, createGroup, createAsset, updateAsset } = useWealthManagement()
  const [goalModalVisible, setGoalModalVisible] = useState(false)
  const [assetModalVisible, setAssetModalVisible] = useState(false)
  const [assetName, setAssetName] = useState('')
  const [assetType, setAssetType] = useState('other')
  const [assetSymbol, setAssetSymbol] = useState('')
  const [assetProvider, setAssetProvider] = useState('')
  const [assetGroup, setAssetGroup] = useState<InvestmentGroupId | undefined>()
  const [groupModalVisible, setGroupModalVisible] = useState(false)
  const [groupName, setGroupName] = useState('')
  const [groupParent, setGroupParent] = useState<InvestmentGroupId | undefined>()
  const [groupParentPickerVisible, setGroupParentPickerVisible] = useState(false)
  const [groupPickerVisible, setGroupPickerVisible] = useState(false)
  const assetTypeValues: InvestmentAssetType[] = [
    'etf', 'index_fund', 'stock', 'bond', 'cryptocurrency', 'cash_like', 'other',
  ]
  const assetTypes: { value: InvestmentAssetType; label: string }[] = assetTypeValues.map((value) => ({ value, label: t(`wealth.investment_asset_type_${value}` as never) }))
  const goalForm = useGoalForm('savings')
  const assetTypeLabel = (value: InvestmentAssetType) => t(`wealth.investment_asset_type_${value}` as never)
  const childGroups = (parentGroupId?: InvestmentGroupId, depth = 0): ReactElement[] => groups.filter((group) => group.parentGroupId === parentGroupId).flatMap((group) => [
    <Body key={String(group.id)} style={{ marginLeft: depth * 12 }}>• {group.name}</Body>,
    ...childGroups(group.id, depth + 1),
  ])

  if (isLoading) return <Screen><Body>{t('common.loading')}</Body></Screen>

  return <Screen scrollable>
    <TitleL>{t('wealth.title')}</TitleL>
    <Body style={{ color: colors.subtext }}>{t('wealth.subtitle')}</Body>
    <Card>
      <TitleM>{t('wealth.savings')}</TitleM>
      <Body>{t('wealth.goals_count', { count: goals.filter(({ goal }) => goal.pillar === 'savings').length })}</Body>
      {goals.filter(({ goal }) => goal.pillar === 'savings').map(({ goal, current, remaining, percent }) => <Body key={String(goal.name) + goal.startDayKey} accessibilityLabel={t('wealth.goal_accessibility', { name: goal.name })}>{goal.name}: {current.toFixed(2)} / {goal.targetAmount.toFixed(2)} ({Math.round(percent)}%), {t('wealth.remaining')}: {remaining.toFixed(2)}</Body>)}
      <Button label={t('wealth.add_goal')} onPress={() => setGoalModalVisible(true)} />
    </Card>
    <Card>
      <TitleM>{t('wealth.investments')}</TitleM>
      <Body>{t('wealth.assets_count', { count: assets.length })}</Body>
      {groups.length === 0 ? <Body>{t('wealth.no_groups')}</Body> : childGroups()}
      {assets.map((asset) => <Body key={String(asset.id)}>{asset.name} · {assetTypeLabel(asset.assetType)}{asset.symbol ? ` · ${asset.symbol}` : ''} · {assetContributions[String(asset.id)]?.toFixed(2) ?? '0.00'}{!asset.isActive ? ` · ${t('common.archived')}` : ''}{asset.isActive ? <> <Button label={t('wealth.deactivate_asset')} variant="secondary" onPress={() => void updateAsset(asset.id, { isActive: false })} /></> : null}</Body>)}
      <Button label={t('wealth.add_group')} onPress={() => setGroupModalVisible(true)} />
      <Button label={t('wealth.add_asset')} onPress={() => setAssetModalVisible(true)} />
    </Card>
    <Button label={t('wealth.open_budget')} onPress={() => router.push('/finance/budget')} />
    <GoalFormModal visible={goalModalVisible} onClose={() => setGoalModalVisible(false)} onSuccess={reload} form={goalForm} />
    <Sheet visible={assetModalVisible} onClose={() => setAssetModalVisible(false)} title={t('wealth.add_asset')} mode="edit" footerActions={{ save: { label: t('common.create'), disabled: !assetName.trim(), onPress: () => { void createAsset({ name: assetName.trim(), assetType: assetType as InvestmentAssetType, ...(assetSymbol.trim() ? { symbol: assetSymbol.trim() } : {}), ...(assetProvider.trim() ? { provider: assetProvider.trim() } : {}), ...(assetGroup ? { parentGroupId: assetGroup } : {}) }).then(() => { setAssetName(''); setAssetSymbol(''); setAssetProvider(''); setAssetGroup(undefined); setAssetModalVisible(false) }) } } }}>
       <SheetSection label={t('wealth.asset_name')}><Input value={assetName} onChangeText={setAssetName} placeholder={t('wealth.asset_name')} /></SheetSection>
       <SheetSection label={t('wealth.asset_type')}><ChipGroup options={assetTypes} value={assetType as InvestmentAssetType} onChange={setAssetType} /></SheetSection>
       <SheetSection label={t('wealth.asset_symbol')}><Input value={assetSymbol} onChangeText={setAssetSymbol} placeholder={t('wealth.asset_symbol')} /></SheetSection>
       <SheetSection label={t('wealth.asset_provider')}><Input value={assetProvider} onChangeText={setAssetProvider} placeholder={t('wealth.asset_provider')} /></SheetSection>
       <SheetSection label={t('wealth.asset_group')}><Button label={groups.find((group) => group.id === assetGroup)?.name ?? t('common.none')} variant="secondary" onPress={() => setGroupPickerVisible(true)} /></SheetSection>
     </Sheet>
     <Sheet visible={groupModalVisible} onClose={() => setGroupModalVisible(false)} title={t('wealth.add_group')} mode="edit" footerActions={{ save: { label: t('common.create'), disabled: !groupName.trim(), onPress: () => { void createGroup(groupName, groupParent).then(() => { setGroupName(''); setGroupParent(undefined); setGroupModalVisible(false) }) } } }}>
       <SheetSection label={t('wealth.group_name')}><Input value={groupName} onChangeText={setGroupName} placeholder={t('wealth.group_name')} /></SheetSection>
       <SheetSection label={t('wealth.asset_group')}><Button label={groups.find((group) => group.id === groupParent)?.name ?? t('common.none')} variant="secondary" onPress={() => setGroupParentPickerVisible(true)} /></SheetSection>
     </Sheet>
     <PickerSheet<InvestmentGroupId> visible={groupPickerVisible} onClose={() => setGroupPickerVisible(false)} title={t('wealth.asset_group')} options={groups.map((group) => ({ value: group.id, label: group.name }))} value={assetGroup} onChange={(value) => { setAssetGroup(value); setGroupPickerVisible(false) }} />
     <PickerSheet<InvestmentGroupId> visible={groupParentPickerVisible} onClose={() => setGroupParentPickerVisible(false)} title={t('wealth.asset_group')} options={groups.map((group) => ({ value: group.id, label: group.name }))} value={groupParent} onChange={(value) => { setGroupParent(value); setGroupParentPickerVisible(false) }} />
   </Screen>
}
