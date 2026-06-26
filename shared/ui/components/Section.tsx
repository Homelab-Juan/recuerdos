import { Caption, TitleM } from '@/shared/ui/components/Typography';
import React from 'react';
import { View, type ViewProps } from 'react-native';

type SectionProps = ViewProps & {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
};

export function Section({ title, subtitle, action, children, className, ...props }: SectionProps) {
  return (
    <View className={`gap-3 ${className ?? ''}`} {...props}>
      {title || subtitle || action ? (
        <View className="flex-row items-start justify-between gap-3">
          <View className="flex-1 gap-1">
            {title ? <TitleM>{title}</TitleM> : null}
            {subtitle ? <Caption color="subtext">{subtitle}</Caption> : null}
          </View>
          {action}
        </View>
      ) : null}
      {children}
    </View>
  );
}
