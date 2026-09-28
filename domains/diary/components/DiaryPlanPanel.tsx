/**
 * The plan panel: what the journal has noticed, and what to do about it.
 *
 * The evidence is not hidden behind a disclosure. A claim the user cannot check
 * is indistinguishable from a guess, and this feature's entire value rests on
 * being checkable — so each pattern states the days it rests on inline, and the
 * figures it used are named in the same words the claim uses.
 *
 * A11y notes:
 *  - `diary-plan` is a labelled `region` with a heading, so it is reachable as a
 *    landmark rather than as more prose in the middle of the timeline;
 *  - tone is stated in words ("Watch:" / "Good:") as well as colour, matching
 *    the registry's own insight treatment;
 *  - every evidence row is a `listitem` inside a `list`, so a screen reader
 *    announces "4 items" instead of reading four disconnected strings.
 */
import { Body, Caption, Micro, TitleM } from '@/shared/ui/components/Typography';
import { Card } from '@/shared/ui/components/Card';
import { useTheme } from '@/shared/ui/theme';
import { t as tDiary } from '@/i18n';
import { Lightbulb, ListTree, Radar } from 'lucide-react-native';
import React from 'react';
import { View } from 'react-native';

import type { DiaryEvidence, DiaryPattern, DiaryPlan, DiarySuggestion } from '../planning';

const TONE_PREFIX: Record<DiaryPattern['tone'], string> = {
  neutral: '',
  positive: 'diary.tone.positive',
  warning: 'diary.tone.warning',
};

function toneColor(colors: ReturnType<typeof useTheme>['colors'], tone: DiaryPattern['tone']): string {
  if (tone === 'positive') return colors.success;
  if (tone === 'warning') return colors.warning;
  return colors.subtext;
}

function EvidenceList({ evidence, testID }: { evidence: DiaryEvidence[]; testID: string }) {
  const { colors } = useTheme();
  if (evidence.length === 0) return null;
  return (
    <View
      testID={testID}
      role="list"
      accessible={false}
      accessibilityLabel={tDiary('diary.plan.evidence_label', { count: evidence.length })}
      style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8, marginTop: 8 }}
    >
      {evidence.map((item) => (
        <View
          key={`${item.kind}-${item.ref}`}
          role="listitem"
          accessible
          accessibilityRole="text"
          accessibilityLabel={item.label}
          className="flex-row items-center gap-2"
          style={{ minHeight: 28, justifyContent: 'center' }}
        >
          <View
            aria-hidden
            style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.chart.grid }}
          />
          <Micro color="subtext" className="flex-1" numberOfLines={1}>
            {item.label}
          </Micro>
        </View>
      ))}
    </View>
  );
}

function PatternCard({ pattern }: { pattern: DiaryPattern }) {
  const { colors } = useTheme();
  const accent = toneColor(colors, pattern.tone);
  const prefixKey = TONE_PREFIX[pattern.tone];
  // `pattern.figures` is deliberately NOT rendered. It is the declared-figure
  // map the no-invention test checks the claim prose against — a machine
  // contract, not copy. Printing its camelCase keys leaked `sharePct: 64` into
  // the UI, and the claim already states every number it contains.

  return (
    <Card
      testID={`diary-pattern-${pattern.id}`}
      style={{ borderLeftWidth: 3, borderLeftColor: accent }}
    >
      <View className="flex-row items-center gap-2">
        <Radar size={16} color={accent} />
        <TitleM accessibilityRole="header" className="flex-1">
          {tDiary(`diary.pattern_kind.${pattern.kind}`)}
        </TitleM>
      </View>

      <View
        testID={`diary-pattern-claim-${pattern.id}`}
        accessible
        accessibilityRole="text"
        accessibilityLabel={`${prefixKey ? `${tDiary(prefixKey)} ` : ''}${pattern.claim}`}
        className="gap-1"
        style={{ paddingTop: 8 }}
      >
        {prefixKey ? <Caption style={{ color: accent }}>{tDiary(prefixKey)}</Caption> : null}
        <Body>{pattern.claim}</Body>
      </View>

      <EvidenceList evidence={pattern.evidence} testID={`diary-evidence-${pattern.id}`} />
    </Card>
  );
}

function SuggestionCard({ suggestion }: { suggestion: DiarySuggestion }) {
  const { colors } = useTheme();
  return (
    <Card
      testID="diary-suggestion"
      style={{ backgroundColor: colors.primarySoft, borderColor: colors.primary }}
    >
      <View className="flex-row items-center gap-2">
        <Lightbulb size={16} color={colors.primary} />
        <TitleM accessibilityRole="header">{tDiary('diary.plan.suggestion_title')}</TitleM>
      </View>
      <Body testID="diary-suggestion-text" className="gap-1" style={{ paddingTop: 8 }}>
        {suggestion.text}
      </Body>
      {suggestion.appliesFrom ? (
        <Micro color="subtext" style={{ paddingTop: 6 }}>
          {tDiary('diary.plan.applies_from', { date: suggestion.appliesFrom })}
        </Micro>
      ) : null}
      <EvidenceList evidence={suggestion.evidence} testID="diary-evidence-suggestion" />
    </Card>
  );
}

export type DiaryPlanPanelProps = {
  plan: DiaryPlan | null;
  isEnriching?: boolean;
};

export function DiaryPlanPanel({ plan, isEnriching = false }: DiaryPlanPanelProps) {
  const { colors } = useTheme();

  if (!plan) return null;

  if (plan.insufficient) {
    return (
      <Card testID="diary-plan" accessible accessibilityRole="text" accessibilityLabel={tDiary('diary.plan.insufficient')}>
        <View className="flex-row items-center gap-2">
          <ListTree size={16} color={colors.subtext} />
          <TitleM accessibilityRole="header">{tDiary('diary.plan.title')}</TitleM>
        </View>
        <Body className="text-subtext" style={{ paddingTop: 8 }}>
          {tDiary('diary.plan.insufficient')}
        </Body>
      </Card>
    );
  }

  return (
    <View
      testID="diary-plan"
      accessible={false}
      accessibilityLabel={tDiary('diary.plan.region_label')}
      style={{ gap: 12 }}
    >
      <View
        className="flex-row items-center gap-2"
        accessible
        accessibilityRole="header"
        accessibilityLabel={`${tDiary('diary.plan.title')}. ${tDiary('diary.plan.window', {
          from: plan.window.from,
          to: plan.window.to,
        })}`}
      >
        <ListTree size={18} color={colors.primary} />
        <TitleM className="flex-1">{tDiary('diary.plan.title')}</TitleM>
        <Micro color="subtext">
          {isEnriching ? tDiary('diary.plan.enriching') : tDiary('diary.plan.count', { count: plan.patterns.length })}
        </Micro>
      </View>

      {plan.patterns.length === 0 ? (
        <Card testID="diary-plan-empty">
          <Body className="text-subtext">{tDiary('diary.plan.no_patterns')}</Body>
        </Card>
      ) : (
        plan.patterns.map((pattern) => <PatternCard key={pattern.id} pattern={pattern} />)
      )}

      {plan.suggestion ? <SuggestionCard suggestion={plan.suggestion} /> : null}
    </View>
  );
}
