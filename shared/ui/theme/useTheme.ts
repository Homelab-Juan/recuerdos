import { ThemeContext } from '@/shared/ui/theme/ThemeProvider';
import { tokens } from '@/shared/ui/theme/tokens';
import { useContext } from 'react';

export function useTheme() {
  const context = useContext(ThemeContext);

  if (!context) {
    throw new Error('useTheme must be used inside ThemeProvider');
  }

  return {
    ...context,
    tokens,
  };
}
