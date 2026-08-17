import { useState } from 'react'
import { useRouter } from 'expo-router'
import { t } from '@/i18n'
import { Button, Body, Card, Input, TitleL, TitleM } from '@/shared/ui/components'
import { Screen } from '@/shared/ui/layout'
import { Sheet } from '@/shared/ui/components/sheets/Sheet'
import { SheetSection } from '@/shared/ui/components/sheets/SheetSection'
import { useTheme } from '@/shared/ui/theme'
import { GoalFormModal, useGoalForm } from '@/domains/finance'
import { useWealthManagement } from './hooks/useWealthManagement'

export function WealthScreen() {
  const { colors } = useTheme()
  const router = useRouter()
  const { goals, assets, isLoading, reload, createAsset } = useWealthManagement()
  const [goalModalVisible, setGoalModalVisible] = useState(false)
  const [assetModalVisible, setAssetModalVisible] = useState(false)
  const [assetName, setAssetName] = useState('')
  const [assetType, setAssetType] = useState('other')
  const [assetSymbol, setAssetSymbol] = useState('')
  const goalForm = useGoalForm('savings')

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
      {assets.map((asset) => <Body key={String(asset.id)}>{asset.name} · {asset.assetType}{asset.symbol ? ` · ${asset.symbol}` : ''}</Body>)}
      <Button label={t('wealth.add_asset')} onPress={() => setAssetModalVisible(true)} />
    </Card>
    <Button label={t('wealth.open_budget')} onPress={() => router.push('/finance/budget')} />
    <GoalFormModal visible={goalModalVisible} onClose={() => setGoalModalVisible(false)} onSuccess={reload} form={goalForm} />
    <Sheet visible={assetModalVisible} onClose={() => setAssetModalVisible(false)} title={t('wealth.add_asset')} mode="edit" footerActions={{ save: { label: t('common.create'), disabled: !assetName.trim(), onPress: () => { void createAsset({ name: assetName.trim(), assetType: assetType as never, ...(assetSymbol.trim() ? { symbol: assetSymbol.trim() } : {}) }).then(() => { setAssetName(''); setAssetSymbol(''); setAssetModalVisible(false) }) } } }}>
      <SheetSection label={t('wealth.asset_name')}><Input value={assetName} onChangeText={setAssetName} placeholder={t('wealth.asset_name')} /></SheetSection>
      <SheetSection label={t('wealth.asset_type')}><Input value={assetType} onChangeText={setAssetType} placeholder="etf / stock / bond" /></SheetSection>
      <SheetSection label={t('wealth.asset_symbol')}><Input value={assetSymbol} onChangeText={setAssetSymbol} placeholder={t('wealth.asset_symbol')} /></SheetSection>
    </Sheet>
  </Screen>
}
