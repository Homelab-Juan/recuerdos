/**
 * Choosing which engine answers.
 *
 * The four engines are not variants of one thing: the rules never leave the
 * device, a local model runs here, and a cloud endpoint means a question and a
 * schema leave it. So the selector is a real radio group (one answer, arrow-key
 * order, screen-reader state) rather than a stack of toggles, and every row
 * states its scope in words before the user picks it.
 *
 * Unavailable engines stay visible and selectable, with the reason attached.
 * Hiding them would make a configured-but-broken endpoint look like it had been
 * deleted, and the registry already degrades to the rules with a recorded
 * substitution — so a row that cannot run is an explanation, not an error.
 */
import { Caption, Micro, TitleM } from '@/shared/ui/components/Typography';
import { Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { t } from '@/i18n';
import { Cloud, Cpu, RotateCcw, Sparkles } from 'lucide-react-native';
import React from 'react';
import { Pressable, View } from 'react-native';

import { AUTO_ENGINE_ID, type EngineDescriptor, type EngineScope } from './modelRegistry';

const MIN_TOUCH = 44;

/** Where the work happens, in words. `none` is the rules: nothing runs anywhere. */
const SCOPE_LABEL_KEYS: Record<EngineScope, string> = {
  local: 'ai_settings.scope_local',
  remote: 'ai_settings.scope_remote',
  none: 'ai_settings.scope_none',
};

export function engineScopeLabel(engine: EngineDescriptor): string {
  return t(SCOPE_LABEL_KEYS[engine.scope]);
}

function iconFor(engine: EngineDescriptor, color: string) {
  if (engine.kind === 'cloud') return <Cloud size={16} color={color} />;
  if (engine.kind === 'localModel') return <Cpu size={16} color={color} />;
  return <Sparkles size={16} color={color} />;
}

function EngineRow({
  engine,
  selected,
  onSelect,
}: {
  engine: EngineDescriptor;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const { colors } = useTheme();
  const scope = engineScopeLabel(engine);
  const note = engine.detail ? `${scope} · ${engine.detail}` : scope;

  return (
    <Pressable
      onPress={() => onSelect(engine.id)}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      {...({ 'aria-checked': selected } as const)}
      accessibilityLabel={engine.reason ? `${engine.label}. ${note}. ${engine.reason}` : `${engine.label}. ${note}`}
      testID={`ai-engine-option-${engine.id}`}
      style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'flex-start',
          gap: 12,
          minHeight: MIN_TOUCH,
          paddingVertical: 12,
          paddingHorizontal: 12,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: selected ? colors.primary : colors.border,
          backgroundColor: selected ? colors.primarySoft : 'transparent',
        }}
      >
        <View style={{ paddingTop: 2 }}>{iconFor(engine, selected ? colors.primary : colors.subtext)}</View>

        <View style={{ flex: 1, gap: 2 }}>
          <View className="flex-row items-center gap-2">
            <TitleM numberOfLines={2}>{engine.label}</TitleM>
            {selected ? (
              <View
                style={{
                  backgroundColor: colors.primary,
                  borderRadius: 999,
                  paddingHorizontal: 8,
                  paddingVertical: 1,
                }}
              >
                <Micro style={{ color: colors.onPrimary }}>{t('ai_settings.engine_selected')}</Micro>
              </View>
            ) : null}
          </View>

          <Caption color="subtext">{note}</Caption>

          {engine.reason ? (
            <Caption color="danger" testID={`ai-engine-reason-${engine.id}`}>
              {`${t('ai_settings.engine_unavailable')}: ${engine.reason}`}
            </Caption>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

type EngineSelectorProps = {
  engines: EngineDescriptor[];
  selectedId: string;
  onSelect: (id: string) => void;
  onReset: () => void;
};

export function EngineSelector({ engines, selectedId, onSelect, onReset }: EngineSelectorProps) {
  const { colors } = useTheme();
  const isDefault = selectedId === AUTO_ENGINE_ID;

  return (
    <Stack space={12}>
      <View
        style={{ gap: 2 }}
        accessibilityRole="radiogroup"
        accessibilityLabel={t('ai_settings.engine_group_label')}
        testID="ai-engine-group"
      >
        {engines.map((engine) => (
          <EngineRow key={engine.id} engine={engine} selected={engine.id === selectedId} onSelect={onSelect} />
        ))}
      </View>

      <Pressable
        onPress={onReset}
        disabled={isDefault}
        accessibilityRole="button"
        accessibilityLabel={t('ai_settings.engine_reset')}
        accessibilityState={{ disabled: isDefault }}
        testID="ai-engine-reset"
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          minHeight: MIN_TOUCH,
          paddingHorizontal: 8,
          opacity: isDefault ? 0.55 : pressed ? 0.75 : 1,
        })}
      >
        <RotateCcw size={15} color={colors.subtext} />
        <Caption color="subtext">{t('ai_settings.engine_reset')}</Caption>
      </Pressable>
    </Stack>
  );
}
