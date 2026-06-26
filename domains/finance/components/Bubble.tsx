import { useEffect } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import Svg, { Circle, Text as SvgText } from 'react-native-svg';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import type { ThemeColors } from '@/shared/ui/theme/themes';
import { formatFinanceAmount } from '../utils';
import { t } from '@/i18n';

type BubbleProps = {
  id: string;
  name: string;
  budgetAmount: number;
  actualAmount: number;
  x: number;
  y: number;
  radius: number;
  isCenter: boolean;
  index: number;
  onPress: (id: string) => void;
  colors: ThemeColors;
  labelOverride?: string;
  colorOverride?: string;
};

function isColorLight(hex: string): boolean {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 160;
}

function lightenColor(hex: string, factor: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const nr = Math.min(255, Math.round(r + (255 - r) * factor));
  const ng = Math.min(255, Math.round(g + (255 - g) * factor));
  const nb = Math.min(255, Math.round(b + (255 - b) * factor));
  return `#${nr.toString(16).padStart(2, '0')}${ng.toString(16).padStart(2, '0')}${nb.toString(16).padStart(2, '0')}`;
}

export function Bubble({
  id,
  name,
  budgetAmount,
  actualAmount,
  x,
  y,
  radius,
  isCenter,
  index,
  onPress,
  colors,
  labelOverride,
  colorOverride,
}: BubbleProps) {
  const scale = useSharedValue(0);
  const tapScale = useSharedValue(1);

  const fillColor = colorOverride ?? (isCenter ? colors.success : colors.primary);
  const softFillColor = isCenter ? fillColor : lightenColor(fillColor, 0.45);
  const strokeColor = isCenter ? fillColor : lightenColor(fillColor, 0.2);
  const textColor = isColorLight(softFillColor) ? colors.text : '#FFFFFF';

  useEffect(() => {
    const timer = setTimeout(() => {
      scale.value = withSpring(1, { damping: 22, stiffness: 300 });
    }, index * 12);
    return () => clearTimeout(timer);
  }, [index, scale]);

  const tapGesture = Gesture.Tap().onEnd(() => {
    tapScale.value = withSequence(withTiming(0.93, { duration: 60 }), withSpring(1, { damping: 18 }));
    runOnJS(onPress)(id);
  });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: scale.value * tapScale.value },
    ],
    opacity: scale.value,
  }));

  const resolveName = (raw: string): string => {
    if (raw.startsWith('finance.')) return t(raw as any);
    return raw;
  };

  const displayName = labelOverride
    ? resolveName(labelOverride)
    : resolveName(name);

  const fontSize = isCenter ? 13 : radius > 50 ? 12 : radius > 38 ? 10 : 9;
  const lineFontSize = isCenter ? 11 : radius > 50 ? 10 : radius > 38 ? 9 : 8;

  const pLabel = t('finance.budget_p');
  const rLabel = t('finance.budget_r');

  return (
    <Animated.View style={[styles.bubbleContainer, { left: x - radius, top: y - radius, width: radius * 2, height: radius * 2 }, animatedStyle]}>
      <GestureDetector gesture={tapGesture}>
        <Pressable style={styles.bubbleInner} accessibilityLabel={`${displayName}: P ${formatFinanceAmount(budgetAmount)}, R ${formatFinanceAmount(actualAmount)}`}>
          <Svg width={radius * 2} height={radius * 2}>
            <Circle
              cx={radius}
              cy={radius}
              r={radius - 1}
              fill={softFillColor}
              stroke={strokeColor}
              strokeWidth={isCenter ? 2.5 : 1}
            />
            <SvgText
              x={radius}
              y={radius - 12}
              textAnchor="middle"
              alignmentBaseline="central"
              fontSize={fontSize}
              fontWeight="600"
              fill={textColor}
            >
              {displayName.length > 12 ? displayName.slice(0, 11) + '…' : displayName}
            </SvgText>
            <SvgText
              x={radius}
              y={radius + 1}
              textAnchor="middle"
              alignmentBaseline="central"
              fontSize={lineFontSize}
              fontWeight="700"
              fill={textColor}
              opacity={0.85}
            >
              {`${pLabel}: ${formatFinanceAmount(budgetAmount)}`}
            </SvgText>
            <SvgText
              x={radius}
              y={radius + 13}
              textAnchor="middle"
              alignmentBaseline="central"
              fontSize={lineFontSize}
              fontWeight="700"
              fill={textColor}
              opacity={0.85}
            >
              {`${rLabel}: ${formatFinanceAmount(actualAmount)}`}
            </SvgText>
          </Svg>
        </Pressable>
      </GestureDetector>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bubbleContainer: {
    position: 'absolute',
  },
  bubbleInner: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
});
