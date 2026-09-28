/**
 * The engine indicator — which of the four answers the question.
 *
 * This is the most load-bearing element on the screen. The assistant can be four
 * different things behind one message, and a user who cannot tell which one spoke
 * has to trust all four equally. So it is always shown, it is never inferred from
 * whether a view happened to appear, and it carries the substitution: if a model
 * was selected and did not run, the badge says the rules answered instead rather
 * than quietly showing the model's name.
 */
import { Badge } from '@/shared/ui/components/Badge';
import { Micro } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { t } from '@/i18n';
import { describeEngineKind } from '../settings/modelRegistry';
import { Sparkles, Cloud, Cpu, ServerOff } from 'lucide-react-native';
import React from 'react';
import { View } from 'react-native';

import type { TurnEngine } from '../hooks/useAssistant';

/** Pill tone per engine, so the four cases are distinguishable at a glance. */
const TONE = {
  rules: 'neutral',
  localModel: 'accent',
  cloud: 'primary',
  unavailable: 'danger',
} as const;

/**
 * Localized from the engine's *kind*, not from whatever label a provider carried:
 * the four kinds are the whole vocabulary the user has to learn, and a provider's
 * display name ("Qwen2.5 3B Instruct") is not it.
 */
function engineLabel(kind: TurnEngine['kind']): string {
  return describeEngineKind(kind).label;
}

/** The full spoken form, including the reason or the substitution. */
function engineAccessibleLabel(engine: TurnEngine): string {
  const label = engineLabel(engine.kind);
  const note = engine.substitutedFor ? t('ai.engine_substituted_detail') : engine.reason;
  return note ? `${label}. ${note}` : label;
}

type EngineBadgeProps = {
  engine: TurnEngine;
  /** Turn id, so the badge is individually addressable in a transcript. */
  turnId: string;
  /** Hide the substitution line on a compact surface. */
  compact?: boolean;
};

export function EngineBadge({ engine, turnId, compact = false }: EngineBadgeProps) {
  const { colors } = useTheme();
  const note = engine.substitutedFor ? t('ai.engine_substituted_detail') : null;
  return (
    <View
      style={{ gap: 4, alignItems: 'flex-start' }}
      testID={`ai-engine-${turnId}`}
      accessibilityLabel={engineAccessibleLabel(engine)}
    >
      <Badge
        label={engineLabel(engine.kind)}
        tone={TONE[engine.kind]}
        icon={iconFor(engine.kind, colors.subtext)}
      />
      {note && !compact ? (
        <Micro color="subtext" testID={`ai-engine-note-${turnId}`}>
          {note}
        </Micro>
      ) : null}
    </View>
  );
}

function iconFor(kind: TurnEngine['kind'], color: string) {
  switch (kind) {
    case 'localModel':
      return <Cpu size={13} color={color} />;
    case 'cloud':
      return <Cloud size={13} color={color} />;
    case 'unavailable':
      return <ServerOff size={13} color={color} />;
    default:
      return <Sparkles size={13} color={color} />;
  }
}
