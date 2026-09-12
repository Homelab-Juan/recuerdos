import { Body, Caption, Micro, TitleM } from '@/shared/ui/components/Typography';
import { useResponsiveLayout } from '@/shared/hooks/useResponsiveLayout';
import { useTheme } from '@/shared/ui/theme';
import { Users } from 'lucide-react-native';
import React from 'react';
import { Pressable, Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Card } from './Card';
import { Divider } from './Divider';
import { IconButton } from './IconButton';

type MetaColor = 'text' | 'subtext' | 'primary' | 'danger' | 'success';

type DataCardMeta = {
  label: string;
  value: string;
  valueColor?: MetaColor;
  valueNumberOfLines?: number;
  labelNumberOfLines?: number;
};

type DataCardBadge = {
  label: string;
  tone?: 'primary' | 'success' | 'danger' | 'neutral';
};

type DataCardAction = {
  icon: React.ReactNode;
  tone?: 'edit' | 'danger' | 'neutral';
  onPress: () => void;
  accessibilityLabel: string;
};

type DataCardAmount = {
  label: string;
  value: string;
  valueColor?: MetaColor;
  valueNumberOfLines?: number;
};

/**
 * Primary value rendered in the card header, right of the title.
 * For wide screens it sits on the same row as the title; when the title
 * is too long (e.g. under accessibility scale) it wraps to a new line
 * just below, matching the title's left edge.
 */
type DataCardHeaderValue = {
  value: string;
  valueColor?: MetaColor;
  valueNumberOfLines?: number;
};

type DataCardSummary = {
  value: string;
  valueColor?: MetaColor;
};

type DataCardProgress = {
  ratio: number;
  color?: string;
  trackColor?: string;
  overColor?: string;
  /**
   * When true, render a "X %" label to the right of the
   * progress bar. The label uses the same color as the bar
   * fill. Used by the loan detail screen so the user can see
   * the precise percentage alongside the visual fill (e.g.
   * "11 %" of the original principal paid back).
   */
  showPercent?: boolean;
};

type SharedBadgeProps = {
  compact?: boolean;
};

type MetaColumns = 'auto' | 1 | 2;

type DataCardProps = {
  title: string;
  subtitle?: string;
  badge?: DataCardBadge;
  shared?: boolean | SharedBadgeProps;
  meta?: DataCardMeta[];
  /**
   * Controls the column layout of the meta grid.
   * - 'auto' (default): 2 columns on wide screens, 1 column on narrow
   *   (`useResponsiveLayout().singleColumn`).
   * - 1: always 1 column (each meta cell on its own row, full width).
   *   Use this for cards where the title block and meta values are
   *   short enough that a 2-column grid would truncate them.
   * - 2: always 2 columns.
   */
  metaColumns?: MetaColumns;
  divider?: boolean;
  /**
   * Primary value for the card. Renders in the header, right-aligned
   * next to the title; wraps to a new line when the title is wide.
   * Use this for the headline value (e.g. transaction amount, balance).
   * For a "label + value" summary at the bottom of the card, use
   * `amount` instead.
   */
  headerValue?: DataCardHeaderValue;
  summary?: DataCardSummary;
  amount?: DataCardAmount;
  progress?: DataCardProgress;
  hint?: string;
  leading?: React.ReactNode;
  leadingColor?: string;
  trailing?: React.ReactNode;
  actions?: DataCardAction[];
  actionsDirection?: 'row' | 'column';
  density?: 'normal' | 'compact';
  onPress?: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function DataCardSharedBadge({ compact = false }: SharedBadgeProps) {
  // Remainder: icon `color` is a string prop, genuinely non-expressible as
  // className — keep useTheme.
  const { colors } = useTheme();
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel="shared"
      style={{ alignSelf: 'center' }}
    >
      <Users size={compact ? 14 : 16} color={colors.subtext} />
    </View>
  );
}

export function DataCard({
  title,
  subtitle,
  badge,
  shared = false,
  meta,
  metaColumns = 'auto',
  divider = false,
  headerValue,
  summary,
  amount,
  progress,
  hint,
  leading,
  leadingColor,
  trailing,
  actions,
  actionsDirection = 'column',
  density = 'normal',
  onPress,
  accessibilityLabel,
  style,
  children,
}: DataCardProps) {
  // Structural radius tokens only; all chrome colors are className or
  // Typography `color` props against the var bridge.
  const { tokens } = useTheme();
  const { singleColumn } = useResponsiveLayout();
  const hasMeta = !!meta && meta.length > 0;
  const showDivider = divider && (hasMeta || !!amount);
  const isCompact = density === 'compact';
  // Sibling press layer is web-only: on native, `pointerEvents="none"` on the
  // content wrapper blocks the action buttons (RN hit-testing returns null for
  // the whole subtree), so native keeps the original wrapping Pressable.
  const hasActionButtons =
    Platform.OS === 'web' && !!onPress && !!actions && actions.length > 0;

  const effectiveMetaColumns: 1 | 2 =
    metaColumns === 1
      ? 1
      : metaColumns === 2
        ? 2
        : singleColumn
          ? 1
          : 2;
  const metaCellWidth = (effectiveMetaColumns === 1 ? '100%' : '48%') as `${number}%`;
  // Custom progress colors are caller-provided strings (non-expressible);
  // defaults resolve through the var bridge via conditional className below.
  const progressFillColor =
    progress && progress.ratio > 1 && progress.overColor ? progress.overColor : progress?.color;

  const content = (
    <View
      style={{
        paddingHorizontal: isCompact ? 10 : 14,
        paddingVertical: isCompact ? 8 : 14,
        gap: isCompact ? 6 : 12,
      }}
    >
      <View className="flex-row flex-wrap items-center gap-3">
        {leadingColor ? (
          <View
            style={{
              alignSelf: 'stretch',
              width: 3,
              borderRadius: 1.5,
              backgroundColor: leadingColor,
              marginRight: 4,
            }}
          />
        ) : leading ? (
          <View style={{ alignItems: 'center', justifyContent: 'center' }}>{leading}</View>
        ) : null}

        <View style={{ minWidth: 120, flexGrow: 1, flexShrink: 1, gap: 2 }}>
          <View className="flex-row flex-wrap items-center gap-2">
            {/* No flexShrink on Text — on web it clips mid-string (e.g. "Jul 16, " without year). */}
            <TitleM>
              {title}
            </TitleM>
            {shared ? (
              <DataCardSharedBadge
                compact={typeof shared === 'object' ? shared.compact : false}
              />
            ) : null}
            {badge ? (
              <View
                className={
                  badge.tone === 'success'
                    ? 'bg-success-soft border-border'
                    : badge.tone === 'danger'
                      ? 'bg-danger-soft border-border'
                      : badge.tone === 'primary'
                        ? 'bg-primary-soft border-border'
                        : 'bg-card border-border'
                }
                style={{
                  borderWidth: 1,
                  borderRadius: tokens.radius.xl,
                  paddingHorizontal: 8,
                  paddingVertical: 2,
                }}
              >
                <Caption style={{ fontWeight: '700' }}>{badge.label}</Caption>
              </View>
            ) : null}
          </View>
          {subtitle ? (
            <Caption color="subtext">
              {subtitle}
            </Caption>
          ) : null}
        </View>

        {(headerValue || trailing || (actions && actions.length > 0)) ? (
          <View
            style={{ marginLeft: 'auto', flexShrink: 0, gap: 6 }}
          >
            {headerValue ? (
              <View style={{ flexShrink: 1, alignItems: 'flex-end' }}>
                <Body
                  color={headerValue.valueColor ?? 'text'}
                  style={{ fontWeight: '700', fontSize: 18, textAlign: 'right' }}
                  numberOfLines={headerValue.valueNumberOfLines ?? 1}
                  adjustsFontSizeToFit={headerValue.valueNumberOfLines === 1}
                >
                  {headerValue.value}
                </Body>
              </View>
            ) : null}
            {trailing ? (
              <View style={{ alignItems: 'center', justifyContent: 'center' }}>
                {trailing}
              </View>
            ) : null}
            {actions && actions.length > 0 ? (
              <View
                pointerEvents="auto"
                style={{ flexDirection: actionsDirection, gap: 4, flexShrink: 0, alignItems: 'center' }}
              >
                {actions.map((action, idx) => (
                  <IconButton
                    key={`${action.accessibilityLabel}-${idx}`}
                    icon={action.icon}
                    tone={action.tone ?? 'neutral'}
                    accessibilityLabel={action.accessibilityLabel}
                    onPress={action.onPress}
                    style={{ width: 34, height: 34 }}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      {summary ? (
        <Body
          color={summary.valueColor ?? 'text'}
          style={{ fontWeight: '700', fontSize: 18 }}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {summary.value}
        </Body>
      ) : null}

      {hasMeta ? (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            rowGap: 10,
            columnGap: 10,
          }}
        >
          {meta!.map((cell, idx) => {
            return (
              <View
                key={`${cell.label}-${idx}`}
                style={{ width: metaCellWidth, minWidth: 0 }}
              >
                <Micro
                  color="subtext"
                  numberOfLines={cell.labelNumberOfLines ?? 2}
                  style={{ letterSpacing: 0.4 }}
                >
                  {cell.label}
                </Micro>
                <Body
                  color={cell.valueColor ?? 'text'}
                  style={{ marginTop: 2, fontWeight: '600', flexShrink: 1 }}
                  numberOfLines={cell.valueNumberOfLines ?? 2}
                >
                  {cell.value}
                </Body>
              </View>
            );
          })}
        </View>
      ) : null}

      {progress ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <View
            className={progress.trackColor ? undefined : 'bg-border'}
            style={[
              {
                flex: 1,
                height: 6,
                borderRadius: 3,
                overflow: 'hidden',
              },
              progress.trackColor ? { backgroundColor: progress.trackColor } : null,
            ]}
          >
            <View
              className={progressFillColor ? undefined : 'bg-success'}
              style={[
                {
                  height: '100%',
                  width: `${Math.round(clamp(progress.ratio, 0, 1) * 100)}%`,
                  borderRadius: 3,
                },
                progressFillColor ? { backgroundColor: progressFillColor } : null,
              ]}
            />
          </View>
          {progress.showPercent ? (
            <Caption
              numberOfLines={1}
              color="success"
              style={[
                {
                  fontWeight: '700',
                  minWidth: 36,
                  textAlign: 'right',
                },
                progressFillColor ? { color: progressFillColor } : null,
              ]}
              accessibilityLabel={`${Math.round(clamp(progress.ratio, 0, 1) * 100)} percent`}
            >
              {`${Math.round(clamp(progress.ratio, 0, 1) * 100)} %`}
            </Caption>
          ) : null}
        </View>
      ) : null}

      {amount ? (
        <View
          className="flex-row items-center justify-between"
          style={{ rowGap: 4, columnGap: 8, flexWrap: 'wrap' }}
        >
          <Caption color="subtext" numberOfLines={2} style={{ flexShrink: 1 }}>
            {amount.label}
          </Caption>
          <Body
            color={amount.valueColor ?? 'text'}
            style={{ fontWeight: '700', fontSize: 18, flexShrink: 1, textAlign: 'right' }}
            numberOfLines={amount.valueNumberOfLines ?? 2}
          >
            {amount.value}
          </Body>
        </View>
      ) : null}

      {hint ? <Caption color="subtext">{hint}</Caption> : null}

      {showDivider ? <Divider /> : null}

      {children}
    </View>
  );

  return (
    <Card style={style}>
      {hasActionButtons ? (
        <>
          <Pressable
            onPress={onPress}
            accessibilityLabel={accessibilityLabel ?? title}
            accessibilityRole="button"
            style={StyleSheet.absoluteFill}
          />
          <View pointerEvents="none" style={{ position: 'relative', zIndex: 1 }}>
            {content}
          </View>
        </>
      ) : onPress ? (
        <Pressable
          onPress={onPress}
          accessibilityLabel={accessibilityLabel ?? title}
          accessibilityRole="button"
        >
          {content}
        </Pressable>
      ) : (
        content
      )}
    </Card>
  );
}

type DataCardSectionProps = {
  title?: string;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /**
   * Tighter inner padding. Use on dense dashboards where the
   * default 14px feels too airy.
   */
  density?: 'normal' | 'compact';
};

export function DataCardSection({
  title,
  headerRight,
  children,
  style,
  density = 'normal',
}: DataCardSectionProps) {
  const innerPadding = density === 'compact' ? 4 : 14;
  return (
    <Card style={style} density={density}>
      <View style={{ padding: innerPadding, gap: density === 'compact' ? 8 : 12 }}>
        {title || headerRight ? (
          <View
            className="flex-row items-center justify-between"
            style={{ rowGap: 8, columnGap: 8, flexWrap: 'wrap' }}
          >
            {title ? <TitleM>{title}</TitleM> : <View />}
            {headerRight}
          </View>
        ) : null}
        {children}
      </View>
    </Card>
  );
}
