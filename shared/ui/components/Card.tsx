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
          tokens.shadows.xs,
          {
            position: 'relative',
            borderRadius: tokens.radius.xl,
            borderWidth: tokens.borderWidths.hairline,
          },
          style,
        ]}
        {...props}
      >
        {children}
      </View>
    );
  }

  // Victorian skin: keep the framed double-rule identity, but as ONE inset
  // hairline at lower opacity plus real elevation. The previous treatment drew
  // two nested rules (3px and 6px insets) on top of a 2px border, which was the
  // single heaviest visual signal in the app.
  return (
    <View
      className={`rounded-xl border bg-card border-border ${padClass} ${className ?? ''}`}
      style={[
        tokens.shadows.sm,
        {
          borderWidth: tokens.borderWidths.thick,
          borderRadius: tokens.radius.lg,
          position: 'relative',
        },
        style,
      ]}
      {...props}
    >
      <View
        className="border-outline-variant"
        style={{
          pointerEvents: 'none',
          position: 'absolute',
          top: 3,
          right: 3,
          bottom: 3,
          left: 3,
          borderWidth: tokens.borderWidths.hairline,
          borderRadius: tokens.radius.md,
          opacity: tokens.opacity.subtle,
        }}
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
