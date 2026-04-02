import { useTheme } from '@/ui/theme';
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
  const innerBorder = colors.outlineVariant ?? colors.border;

  if (isModern) {
    return (
      <View
        className={`rounded-xl p-4 ${className ?? ''}`}
        style={[
          {
            backgroundColor: colors.card,
            borderRadius: tokens.radius.lg,
            borderWidth: 1,
            borderColor: colors.border,
          },
          style,
        ]}
        {...props}
      >
        {children}
      </View>
    );
  }

  return (
    <View
      className={`rounded-xl border p-4 ${className ?? ''}`}
      style={[
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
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
      <View
        pointerEvents="none"
        style={{ position: 'absolute', top: 3, right: 3, bottom: 3, left: 3, borderWidth: 1, borderColor: colors.border, borderRadius: tokens.radius.lg - 3 }}
      />
      <View
        pointerEvents="none"
        style={{ position: 'absolute', top: 6, right: 6, bottom: 6, left: 6, borderWidth: 1, borderColor: innerBorder, borderRadius: tokens.radius.lg - 6, opacity: 0.9 }}
      />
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
