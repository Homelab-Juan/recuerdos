import { t } from '@/i18n';
import { Micro, Body, Caption } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import type { CycleBoundaryRow } from '@/lib/repositories/finance/billingCycleRepository';

type CycleBoundarySeparatorProps = {
  boundary: CycleBoundaryRow;
  onShift: (cycleId: string, deltaDays: 1 | -1) => void;
  isShifting?: boolean;
};

export function CycleBoundarySeparator({
  boundary,
  onShift,
  isShifting,
}: CycleBoundarySeparatorProps) {
  // useTheme remainder: lucide chevron icon colors take string values,
  // not vars.
  const { colors } = useTheme();
  const isOpen = boundary.cycleStatus === 'open';

  return (
    <View style={{ paddingVertical: 4 }}>
      <View
        className="bg-primary"
        style={{
          height: 1,
          opacity: 0.4,
          marginBottom: 6,
        }}
      />
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: 8,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
          <View
            className="bg-primary"
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
            }}
          />
          <Caption color="primary" style={{ fontWeight: '600' }} numberOfLines={1}>
            {t('finance.cycle_boundary_label')
              .replace('{account}', boundary.accountName)
              .replace('{start}', boundary.cycleStartDayKey)
              .replace('{end}', boundary.cycleEndDayKey)}
          </Caption>
        </View>

        {isOpen ? (
          <View style={{ flexDirection: 'row', gap: 4 }}>
            <Pressable
              onPress={() => onShift(boundary.cycleId, -1)}
              disabled={isShifting}
              className="border-border bg-card"
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 6,
                borderWidth: 1,
                opacity: isShifting ? 0.5 : 1,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 2,
              }}
            >
              <ChevronLeft size={12} color={colors.text} />
              <Micro style={{ fontWeight: '600' }}>1</Micro>
            </Pressable>
            <Pressable
              onPress={() => onShift(boundary.cycleId, 1)}
              disabled={isShifting}
              className="border-border bg-card"
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 6,
                borderWidth: 1,
                opacity: isShifting ? 0.5 : 1,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 2,
              }}
            >
              <Micro style={{ fontWeight: '600' }}>+1</Micro>
              <ChevronRight size={12} color={colors.text} />
            </Pressable>
          </View>
        ) : null}
      </View>
      <View
        className="bg-primary"
        style={{
          height: 1,
          opacity: 0.4,
          marginTop: 6,
        }}
      />
    </View>
  );
}
