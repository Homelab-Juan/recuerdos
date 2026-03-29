import { useTheme } from '@/ui/theme';
import { V } from '@/ui/theme/victorianTokens';
import React from 'react';
import { View, type ViewProps } from 'react-native';

type CardComposition = React.FC<ViewProps> & {
  Header: React.FC<ViewProps>;
  Content: React.FC<ViewProps>;
  Actions: React.FC<ViewProps>;
};

const BaseCard: React.FC<ViewProps> = ({ children, className, style, ...props }) => {
  const { tokens, themeName, colors } = useTheme();
  const isModern = themeName === 'modern';

  if (isModern) {
    return (
      <View
        className={`rounded-xl p-4 ${className ?? ''}`}
        style={[
          {
            backgroundColor: colors.card,
            borderRadius: tokens.radius.lg,
            position: 'relative',
            overflow: 'hidden',
            borderWidth: 1,
            borderColor: colors.outlineVariant ?? colors.border,
          },
          style,
        ]}
        {...props}
      >
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 3,
            right: 3,
            bottom: 3,
            left: 3,
            borderWidth: 1,
            borderColor: colors.outline ?? colors.border,
            borderRadius: tokens.radius.lg - 3,
          }}
        />
        {children}
      </View>
    );
  }

  return (
    <View
      className={`rounded-xl border p-4 ${className ?? ''}`}
      style={[
        {
          backgroundColor: V.creamLight,
          borderColor: V.goldDark,
          borderWidth: 2,
          borderRadius: tokens.radius.lg,
          position: 'relative',
          overflow: 'hidden',
        },
        tokens.shadows.sm,
        style,
      ]}
      {...props}
    >
      <View pointerEvents="none" style={{ position: 'absolute', top: 3, right: 3, bottom: 3, left: 3, borderWidth: 1, borderColor: V.gold, borderRadius: tokens.radius.lg - 3 }} />
      <View pointerEvents="none" style={{ position: 'absolute', top: 6, right: 6, bottom: 6, left: 6, borderWidth: 1, borderColor: V.creamDark, borderRadius: tokens.radius.lg - 6, opacity: 0.9 }} />
      {children}
    </View>
  );
};

const CardHeader: React.FC<ViewProps> = ({ children, className, ...props }) => (
  <View className={`mb-3 ${className ?? ''}`} {...props}>
    {children}
  </View>
);

const CardContent: React.FC<ViewProps> = ({ children, className, ...props }) => (
  <View className={className} {...props}>
    {children}
  </View>
);

const CardActions: React.FC<ViewProps> = ({ children, className, ...props }) => (
  <View className={`mt-4 flex-row items-center gap-2 ${className ?? ''}`} {...props}>
    {children}
  </View>
);

export const Card = BaseCard as CardComposition;
Card.Header = CardHeader;
Card.Content = CardContent;
Card.Actions = CardActions;
