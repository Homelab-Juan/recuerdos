import { useTheme } from '@/shared/ui/theme';
import React from 'react';
import { View, type ViewProps } from 'react-native';

type CardDensity = 'normal' | 'compact';

type CardProps = ViewProps & {
  /**
   * Visual density. `'compact'` reduces the default inner padding so
   * the content sits closer to the card's border. Use it on dense
   * dashboards (e.g. resumen) where the default feels too airy.
   */
  density?: CardDensity;
};

type CardComposition = React.FC<CardProps> & {
  Header: React.FC<ViewProps>;
  Content: React.FC<ViewProps>;
  Actions: React.FC<ViewProps>;
};

const BaseCard: React.FC<CardProps> = ({ children, className, style, density = 'normal', ...props }) => {
  // useTheme remainder: themeName branch + radius tokens + shadows are structural, not colors.
  const { tokens, themeName } = useTheme();
  const isModern = themeName !== 'cupcake';
  const padClass = density === 'compact' ? 'p-3' : 'p-4';

  if (isModern) {
    return (
      <View
        className={`rounded-xl bg-card border-border ${padClass} ${className ?? ''}`}
        style={[
          {
            position: 'relative',
            borderRadius: tokens.radius.lg,
            borderWidth: 1,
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
      className={`rounded-xl border bg-card border-border ${padClass} ${className ?? ''}`}
      style={[
        {
          borderWidth: 2,
          borderRadius: tokens.radius.lg,
          position: 'relative',
        },
        tokens.shadows.sm,
        style,
      ]}
      {...props}
    >
      <View
        pointerEvents="none"
        className="border-border"
        style={{ position: 'absolute', top: 3, right: 3, bottom: 3, left: 3, borderWidth: 1, borderRadius: tokens.radius.lg - 3, opacity: 0.5 }}
      />
      <View
        pointerEvents="none"
        className="border-outline-variant"
        style={{ position: 'absolute', top: 6, right: 6, bottom: 6, left: 6, borderWidth: 1, borderRadius: tokens.radius.lg - 6, opacity: 0.4 }}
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
