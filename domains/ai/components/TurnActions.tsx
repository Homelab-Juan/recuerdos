/**
 * What you can do with a turn once it has resolved.
 *
 * Three affordances, all of which were missing and all of which are the reason a
 * generated view is worth having: take it out of the app as text, tune it without
 * re-querying, and see the query that produced it.
 *
 * Provenance is behind a toggle rather than always visible because the SQL is
 * long and rarely what the user came for — but it is never hidden behind a menu
 * they have to discover, and the toggle states its own expanded state so it does
 * not collapse silently on re-render.
 */
import { Body, Caption, Micro } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { t } from '@/i18n';
import * as Clipboard from 'expo-clipboard';
import { Check, ChevronDown, ChevronUp, Copy, Wand, Database } from 'lucide-react-native';
import React, { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';

import { describeSpecAsText } from '../assistant/describeSpec';
import type { ChatTurn } from '../hooks/useAssistant';

const MIN_TOUCH = 44;

type ActionProps = {
  testID: string;
  label: string;
  onPress: () => void;
  icon: React.ReactNode;
  tone?: 'primary' | 'subtext';
};

function Action({ testID, label, onPress, icon, tone = 'subtext' }: ActionProps) {
  const { colors, tokens } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        // WCAG 2.1 AA target size, not a comfortable-looking pill.
        minHeight: MIN_TOUCH,
        minWidth: MIN_TOUCH,
        paddingHorizontal: tokens.spacing[8],
        borderRadius: tokens.radius.md,
        opacity: pressed ? tokens.opacity.pressed : 1,
      })}
    >
      {icon}
      <Caption color={tone}>{label}</Caption>
    </Pressable>
  );
}

type TurnActionsProps = {
  turn: ChatTurn;
  /** Only the newest view is tunable, so a stale view cannot be re-issued. */
  canRefine: boolean;
  onRefine: (turnId: string) => void;
};

export function TurnActions({ turn, canRefine, onRefine }: TurnActionsProps) {
  const { colors, tokens } = useTheme();
  const [copied, setCopied] = useState(false);
  const [showSql, setShowSql] = useState(false);

  const copy = useCallback(() => {
    if (!turn.spec) return;
    void Clipboard.setStringAsync(describeSpecAsText(turn.spec))
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  }, [turn.spec]);

  if (!turn.spec) return null;

  return (
    <View style={{ gap: 2 }} testID={`ai-actions-${turn.id}`}>
      <View className="flex-row flex-wrap items-center" style={{ gap: 2 }}>
        <Action
          testID={`ai-copy-${turn.id}`}
          label={copied ? t('ai.copied') : t('ai.copy')}
          onPress={copy}
          icon={
            copied ? (
              <Check size={15} color={colors.success} />
            ) : (
              <Copy size={15} color={colors.subtext} />
            )
          }
        />

        {canRefine ? (
          <Action
            testID={`ai-refine-${turn.id}`}
            label={t('ai.refine')}
            onPress={() => onRefine(turn.id)}
            tone="primary"
            icon={<Wand size={15} color={colors.primary} />}
          />
        ) : null}

        {turn.sql ? (
          <Action
            testID={`ai-sql-toggle-${turn.id}`}
            label={showSql ? t('ai.sql_hide') : t('ai.sql_show')}
            onPress={() => setShowSql((value) => !value)}
            icon={
              showSql ? (
                <ChevronUp size={15} color={colors.subtext} />
              ) : (
                <ChevronDown size={15} color={colors.subtext} />
              )
            }
          />
        ) : null}

        {turn.durationMs !== undefined ? (
          <Micro color="subtext" testID={`ai-duration-${turn.id}`}>
            {`${turn.durationMs} ms`}
          </Micro>
        ) : null}
      </View>

      {showSql && turn.sql ? (
        <View
          style={{
            backgroundColor: colors.cardAlt,
            borderRadius: tokens.radius.sm,
            borderWidth: 1,
            borderColor: colors.border,
            padding: tokens.spacing[8],
            marginTop: tokens.spacing[4],
          }}
          testID={`ai-sql-${turn.id}`}
        >
          <View className="flex-row items-center gap-2" style={{ marginBottom: 4 }}>
            <Database size={13} color={colors.subtext} />
            <Micro color="subtext">{t('ai.sql_label')}</Micro>
          </View>
          <Body
            color="subtext"
            selectable
            testID={`ai-sql-text-${turn.id}`}
            style={{ fontSize: 12, lineHeight: 17 }}
          >
            {turn.sql}
          </Body>
        </View>
      ) : null}
    </View>
  );
}
