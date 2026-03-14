import { t } from '@/src/i18n';
import React from 'react';
import { Text, View } from 'react-native';

type RouteErrorBoundaryProps = {
  children: React.ReactNode;
  contextLabel: string;
};

type RouteErrorBoundaryState = {
  hasError: boolean;
  message: string;
};

export class RouteErrorBoundary extends React.Component<RouteErrorBoundaryProps, RouteErrorBoundaryState> {
  constructor(props: RouteErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): RouteErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidCatch(error: unknown) {
    console.error('Route render error:', error);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, gap: 8 }}>
        <Text style={{ fontSize: 16, fontWeight: '700', textAlign: 'center' }}>
          {t('app.error_title')} {this.props.contextLabel}
        </Text>
        <Text style={{ fontSize: 14, textAlign: 'center' }}>
          {this.state.message || t('app.error_unknown')}
        </Text>
      </View>
    );
  }
}
