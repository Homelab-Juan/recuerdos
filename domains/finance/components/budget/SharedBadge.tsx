import { Users } from 'lucide-react-native';

import { t } from '@/i18n';
import { Badge } from '@/shared/ui/components/Badge';
import { useTheme } from '@/shared/ui/theme';

export type SharedBadgeProps = {
  compact?: boolean;
};

export function SharedBadge({ compact = false }: SharedBadgeProps) {
  // useTheme remainder: lucide icon `color` prop takes a string, not a var.
  const { colors } = useTheme();
  const size = compact ? 18 : 22;
  return (
    <Badge
      plain
      icon={<Users size={size} color={colors.subtext} />}
      accessibilityLabel={t('finance.shared_badge')}
    />
  );
}
