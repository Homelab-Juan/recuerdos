import { useTheme } from '@/ui/theme';
import React from 'react';
import { View, type ViewProps } from 'react-native';

type CardComposition = React.FC<ViewProps> & {
  Header: React.FC<ViewProps>;
  Content: React.FC<ViewProps>;
  Actions: React.FC<ViewProps>;
};

const BaseCard: React.FC<ViewProps> = ({ children, className, style, ...props }) => {
  const { colors, tokens } = useTheme();

  return (
    <View
      className={`rounded-xl border p-4 ${className ?? ''}`}
      style={[
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
          borderWidth: 2,
          borderRadius: tokens.radius.lg,
        },
        tokens.shadows.sm,
        style,
      ]}
      {...props}
    >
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
