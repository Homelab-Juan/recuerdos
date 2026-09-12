import { Card } from '@/shared/ui/components/Card';
import { Body, Caption, TitleM } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { CircleQuestionMark } from 'lucide-react-native';
import React from 'react';
import { Pressable, type StyleProp, View, type ViewStyle } from 'react-native';

type StatCardProps = {
  label: string;
  value: string;
  hint?: string;
  progress?: number;
  progressColor?: string;
  progressBackgroundColor?: string;
  onPress?: () => void;
  fixedHeight?: number;
  onMeasureHeight?: (height: number) => void;
  contentAlign?: 'top' | 'center';
  cardStyle?: StyleProp<ViewStyle>;
  leading?: React.ReactNode;
  valueColor?: string;
  labelNumberOfLines?: number;
  valueNumberOfLines?: number;
  /**
   * Visual density passed through to the wrapping Card. `'compact'`
   * tightens the inner padding so dense stat grids feel less airy.
   */
  density?: 'normal' | 'compact';
  /** When set, renders a small "?" icon in the top-right corner. */
  infoAction?: { onPress: () => void; accessibilityLabel: string };
};

export function StatCard({
  label,
  value,
  hint,
  progress,
  progressColor,
  progressBackgroundColor,
  onPress,
  fixedHeight,
  onMeasureHeight,
  contentAlign = 'top',
  cardStyle,
  leading,
  valueColor,
  labelNumberOfLines = 1,
  valueNumberOfLines = 1,
  density = 'normal',
  infoAction,
}: StatCardProps) {
  // Remainder: info-icon `color` is a string prop, genuinely
  // non-expressible as className — keep useTheme.
  const { colors } = useTheme();
  const safeProgress = progress === undefined ? undefined : Math.min(100, Math.max(0, progress));
  const contentStyle: StyleProp<ViewStyle> = fixedHeight
    ? ({
        minHeight: fixedHeight,
        justifyContent: contentAlign === 'center' ? 'center' : 'flex-start',
        alignItems: contentAlign === 'center' ? 'center' : undefined,
      } as ViewStyle)
    : contentAlign === 'center'
      ? ({ justifyContent: 'center', alignItems: 'center' } as ViewStyle)
      : undefined;

  const content = (
    <Card.Content
      style={contentStyle}
      onLayout={
        onMeasureHeight
          ? (event) => {
              onMeasureHeight(event.nativeEvent.layout.height);
            }
          : undefined
      }
    >
      {leading ? <View style={{ marginBottom: 8 }}>{leading}</View> : null}
      <Caption
        color="subtext"
        numberOfLines={labelNumberOfLines}
        ellipsizeMode="tail"
        adjustsFontSizeToFit
        minimumFontScale={0.6}
        style={[{ marginBottom: 4 }, contentAlign === 'center' && { textAlign: 'center' }]}
      >
        {label}
      </Caption>
      <TitleM
        numberOfLines={valueNumberOfLines}
        adjustsFontSizeToFit={valueNumberOfLines === 1}
        style={[
          { width: '100%' },
          valueColor ? { color: valueColor } : undefined,
          contentAlign === 'center' && { textAlign: 'center' }
        ]}
      >
        {value}
      </TitleM>
      {hint ? <Body color="subtext">{hint}</Body> : null}
      {safeProgress !== undefined ? (
        <View
          className={`mt-3 h-2.5 overflow-hidden rounded-full ${progressBackgroundColor ? '' : 'bg-primary-soft'}`}
          style={progressBackgroundColor ? { backgroundColor: progressBackgroundColor } : undefined}
        >
          <View
            className={`h-full rounded-full ${progressColor ? '' : 'bg-success'}`}
            style={[{ width: `${safeProgress}%` }, progressColor ? { backgroundColor: progressColor } : null]}
          />
        </View>
      ) : null}
    </Card.Content>
  );

  return (
    <Card style={cardStyle} density={density}>
      {infoAction ? (
        <Pressable
          onPress={infoAction.onPress}
          accessibilityLabel={infoAction.accessibilityLabel}
          accessibilityRole="button"
          hitSlop={8}
          style={{ position: 'absolute', top: 8, right: 8, zIndex: 10, padding: 6 }}
        >
          <CircleQuestionMark size={14} color={colors.subtext} aria-hidden />
        </Pressable>
      ) : null}
      {onPress ? (
        <Pressable onPress={onPress} accessibilityRole="button">
          {content}
        </Pressable>
      ) : (
        content
      )}
    </Card>
  );
}
