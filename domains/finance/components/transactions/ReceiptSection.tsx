import React from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';
import { Camera } from 'lucide-react-native';
import { t } from '@/i18n';
import { getReceiptImageProcessor } from '@/lib/ai';
import { Body, Button } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import type { ReceiptExtractionState } from '../../hooks/useReceiptExtraction';

type ReceiptSectionProps = {
  state: ReceiptExtractionState;
  onRun: (imageUri: string) => Promise<void>;
  onReset: () => void;
  onGoToSettings: () => void;
  slot: 'capture' | 'status' | 'category-suggestion' | 'store-suggestion';
  suggestion?: string | null;
};

export function ReceiptSection({
  state,
  onRun,
  onReset,
  onGoToSettings,
  slot,
  suggestion,
}: ReceiptSectionProps) {
  // useTheme remainder: lucide icon color + ActivityIndicator color take
  // string values, not vars.
  const { colors } = useTheme();

  const pickReceipt = React.useCallback(async (source: 'camera' | 'library') => {
    const { launchCameraAsync, launchImageLibraryAsync } = await import('expo-image-picker');
    const launcher = source === 'camera' ? launchCameraAsync : launchImageLibraryAsync;
    const result = await launcher({ mediaTypes: ['images'], quality: 1 });
    if (result.canceled) return;
    const processor = await getReceiptImageProcessor();
    const processed = await processor.process(result.assets[0].uri);
    await onRun(processed.processedUri);
  }, [onRun]);

  const handlePress = React.useCallback(() => {
    Alert.alert(t('finance.receipt_scan'), undefined, [
      { text: t('finance.receipt_camera'), onPress: () => pickReceipt('camera') },
      { text: t('finance.receipt_library'), onPress: () => pickReceipt('library') },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  }, [pickReceipt]);

  if (slot === 'capture') {
    return state.kind === 'extracting' ? (
      <View style={styles.iconButton} className="border-border bg-card">
        <ActivityIndicator size="small" color={colors.text} />
      </View>
    ) : (
      <Pressable
        onPress={handlePress}
        accessibilityLabel={t('finance.receipt_scan')}
        style={({ pressed }) => [
          styles.iconButton,
          { opacity: pressed ? 0.7 : 1 },
        ]}
        className="border-border bg-card"
      >
        <Camera size={20} color={colors.primary ?? colors.text} />
      </Pressable>
    );
  }

  if (slot === 'status' && state.kind === 'needs_model') {
    return (
      <View>
        <Body>{t('finance.receipt_model_missing')}</Body>
        <Button label={t('settings.ai_model_go_to_settings')} variant="primary" onPress={onGoToSettings} />
      </View>
    );
  }

  if (slot === 'status' && state.kind === 'error') {
    return (
      <View style={styles.receiptErrorRow}>
        <Body color="danger" style={{ flex: 1 }}>{state.message}</Body>
        <Pressable onPress={onReset}>
          <Body color="primary">{t('common.retry')}</Body>
        </Pressable>
      </View>
    );
  }

  if ((slot === 'category-suggestion' || slot === 'store-suggestion') && suggestion) {
    return (
      <Body color="subtext" style={{ fontSize: 12, marginTop: 4 }}>
        {t(slot === 'category-suggestion' ? 'finance.receipt_category_suggestion' : 'finance.receipt_store_suggestion', { name: suggestion })}
      </Body>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  iconButton: {
    width: 48,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  receiptErrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
});
