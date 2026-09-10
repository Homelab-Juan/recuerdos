import { t } from '@/i18n';
import { useFocusOnRouteChange } from '@/shared/hooks';
import { Button } from '@/shared/ui/components/Button';
import { Body, TitleM } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';
import React from 'react';
import { View } from 'react-native';

type RouteErrorBoundaryProps = {
  children: React.ReactNode;
  contextLabel: string;
};

type RouteErrorBoundaryState = {
  hasError: boolean;
  message: string;
};

type RouteErrorFallbackProps = {
  contextLabel: string;
  message: string;
  onRetry: () => void;
};

function RouteErrorFallback({ contextLabel, message, onRetry }: RouteErrorFallbackProps) {
  const { colors } = useTheme();
  const containerRef = React.useRef<View>(null);
  useFocusOnRouteChange(containerRef);

  return (
    <View
      ref={containerRef}
      role="alert"
      accessibilityLiveRegion="assertive"
      tabIndex={-1}
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 20,
        gap: 8,
        backgroundColor: colors.background,
      }}
    >
      <TitleM align="center">
        {t('app.error_title')} {contextLabel}
      </TitleM>
      <Body color="danger" align="center">
        {message}
      </Body>
      <Button
        label={t('common.retry')}
        variant="secondary"
        fullWidth={false}
        role="button"
        onPress={onRetry}
      />
    </View>
  );
}

export class RouteErrorBoundary extends React.Component<RouteErrorBoundaryProps, RouteErrorBoundaryState> {
  constructor(props: RouteErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): RouteErrorBoundaryState {
    return {
      hasError: true,
      message: resolveErrorMessage(error),
    };
  }

  componentDidCatch(error: unknown) {
    console.error('Route render error:', error);
  }

  private handleRetry = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <RouteErrorFallback
        contextLabel={this.props.contextLabel}
        message={this.state.message}
        onRetry={this.handleRetry}
      />
    );
  }
}
