import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'RouteErrorBoundary.tsx'), 'utf8');

describe('RouteErrorBoundary contract', () => {
  it('localizes the error message instead of showing the raw error', () => {
    expect(SOURCE).toContain("import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';");
    expect(SOURCE).toContain('message: resolveErrorMessage(error)');
    expect(SOURCE).not.toContain('error.message');
  });

  it('announces the error through an assertive live region and moves focus to it', () => {
    expect(SOURCE).toContain('role="alert"');
    expect(SOURCE).toContain('accessibilityLiveRegion="assertive"');
    expect(SOURCE).toContain('useFocusOnRouteChange(containerRef)');
    expect(SOURCE).toContain('tabIndex={-1}');
  });

  it('offers a localized retry that resets the boundary state', () => {
    expect(SOURCE).toContain("t('common.retry')");
    expect(SOURCE).toContain('onPress={onRetry}');
    expect(SOURCE).toContain('this.setState({ hasError: false, message: \'\' })');
  });
});
