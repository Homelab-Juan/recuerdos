/**
 * What actually leaves the device.
 *
 * This is the section the user reads before trusting a setting, so it is written
 * as an explanation rather than a policy: three concrete statements about what
 * happens with the default configuration, what a cloud endpoint would send, and
 * why the app still prefers a model on the device. Nothing here is conditional
 * hedging — the assistant's default really is the deterministic planner, a
 * question really is the only thing that would leave, and a local model really is
 * the one that works with the phone in aeroplane mode.
 *
 * The live line under the heading names the engine that will answer *right now*,
 * because a static promise is worthless if the selection says otherwise.
 */
import { Caption, Micro, TitleM } from '@/shared/ui/components/Typography';
import { Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { t } from '@/i18n';
import { Cpu, EyeOff, Plane, Upload } from 'lucide-react-native';
import React from 'react';
import { Platform, Pressable, View } from 'react-native';

import { engineScopeLabel } from './EngineSelector';
import type { EngineDescriptor } from './modelRegistry';

const MIN_TOUCH = 44;

type PrivacyNoteProps = {
  /** The engine that will answer the next question, not the one merely selected. */
  active: EngineDescriptor | null;
  onOpenModelManager: () => void;
};

function Point({
  icon,
  title,
  body,
  testID,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  testID: string;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }} testID={testID}>
      <View style={{ paddingTop: 2 }}>{icon}</View>
      <View style={{ flex: 1, gap: 2 }}>
        <TitleM>{title}</TitleM>
        <Caption color="subtext">{body}</Caption>
      </View>
    </View>
  );
}

export function PrivacyNote({ active, onOpenModelManager }: PrivacyNoteProps) {
  const { colors } = useTheme();

  return (
    <Stack space={16}>
      <Point
        icon={<EyeOff size={16} color={colors.success} />}
        title={t('ai_settings.privacy_local_title')}
        body={t('ai_settings.privacy_local_body')}
        testID="ai-privacy-local"
      />

      <Point
        icon={<Upload size={16} color={colors.warning} />}
        title={t('ai_settings.privacy_cloud_title')}
        body={t('ai_settings.privacy_cloud_body')}
        testID="ai-privacy-cloud"
      />

      <Point
        icon={<Plane size={16} color={colors.primary} />}
        title={t('ai_settings.privacy_offline_title')}
        body={t('ai_settings.privacy_offline_body')}
        testID="ai-privacy-offline"
      />

      {active ? (
        <View
          style={{
            gap: 4,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: active.scope === 'remote' ? colors.warning : colors.border,
            backgroundColor: active.scope === 'remote' ? colors.accentSoft : colors.cardAlt,
            padding: 12,
          }}
          testID="ai-privacy-current"
        >
          <Micro color="subtext">{t('ai_settings.privacy_now_label')}</Micro>
          <TitleM testID="ai-privacy-current-engine">{active.label}</TitleM>
          <Caption color="subtext" testID="ai-privacy-current-scope">
            {engineScopeLabel(active)}
          </Caption>
          {active.substitutedFor ? (
            <Caption color="danger">{t('ai.engine_substituted_detail')}</Caption>
          ) : null}
        </View>
      ) : null}

      <View style={{ gap: 6 }}>
        <View className="flex-row items-center gap-2">
          <Cpu size={15} color={colors.subtext} />
          <TitleM>{t('ai_settings.models_title')}</TitleM>
        </View>
        <Caption color="subtext">{t('ai_settings.models_body')}</Caption>
        {/* `ModelManagementSection` (the target of this link) returns null on
            web, so the row would otherwise be a dead end on exactly the platform
            a reviewer is most likely reading it on. */}
        {Platform.OS === 'web' ? (
          <Caption color="danger" testID="ai-models-web-note">
            {t('ai_settings.models_web_unavailable')}
          </Caption>
        ) : null}
        <Pressable
          onPress={onOpenModelManager}
          accessibilityRole="link"
          accessibilityLabel={t('ai_settings.models_link')}
          testID="ai-models-link"
          style={({ pressed }) => ({
            alignSelf: 'flex-start',
            minHeight: MIN_TOUCH,
            justifyContent: 'center',
            paddingHorizontal: 4,
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <Caption color="primary" style={{ textDecorationLine: 'underline' }}>
            {t('ai_settings.models_link')}
          </Caption>
        </Pressable>
      </View>
    </Stack>
  );
}
