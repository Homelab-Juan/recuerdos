import { getLocale, t } from '@/i18n';
import { Body, Caption } from '@/ui/components';
import { Modal } from '@/ui/components/Modal';
import { useTheme } from '@/ui/theme';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

const MONTH_FORMATTER = { month: 'short' as const };
const MONTH_LONG_FORMATTER = { month: 'long' as const };

function getMonthName(monthIndex: number, format: 'short' | 'long'): string {
  const d = new Date(2024, monthIndex, 1);
  return format === 'long'
    ? new Intl.DateTimeFormat(getLocale(), MONTH_LONG_FORMATTER).format(d)
    : new Intl.DateTimeFormat(getLocale(), MONTH_FORMATTER).format(d);
}

type FinanceMonthNavigatorProps = {
  year: number;
  month: number;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onPrevYear: () => void;
  onNextYear: () => void;
  onSelectMonth: (month: number) => void;
  onSelectYear: (year: number) => void;
  onGoToCurrentMonth: () => void;
};

const SHORT_MONTH_NAMES = Array.from({ length: 12 }, (_, i) => getMonthName(i, 'short'));

export function FinanceMonthNavigator({
  year,
  month,
  onPrevMonth,
  onNextMonth,
  onPrevYear,
  onNextYear,
  onSelectMonth,
  onSelectYear,
  onGoToCurrentMonth,
}: FinanceMonthNavigatorProps) {
  const { colors } = useTheme();
  const [pickerVisible, setPickerVisible] = useState(false);

  const monthName = useMemo(() => getMonthName(month - 1, 'long'), [month]);

  return (
    <>
      <View style={[styles.container, { borderColor: colors.border, backgroundColor: colors.card }]}>
        <Pressable onPress={onPrevYear} style={styles.arrowButton}>
          <Body color="subtext" style={styles.arrowText}>{'\u25C0'}</Body>
        </Pressable>
        <Pressable onPress={onPrevMonth} style={styles.arrowButton}>
          <Body color="subtext" style={styles.arrowText}>{'\u2039'}</Body>
        </Pressable>
        <Pressable onPress={() => setPickerVisible(true)} onLongPress={onGoToCurrentMonth} style={styles.labelButton}>
          <View style={styles.labelRow}>
            <Caption style={styles.monthLabel}>{monthName}</Caption>
            <Caption style={styles.monthLabel}>
              {getLocale() === 'es' ? ` de ${year}` : ` ${year}`}
            </Caption>
          </View>
        </Pressable>
        <Pressable onPress={onNextMonth} style={styles.arrowButton}>
          <Body color="subtext" style={styles.arrowText}>{'\u203A'}</Body>
        </Pressable>
        <Pressable onPress={onNextYear} style={styles.arrowButton}>
          <Body color="subtext" style={styles.arrowText}>{'\u25B6'}</Body>
        </Pressable>
      </View>

      <Modal visible={pickerVisible} onClose={() => setPickerVisible(false)}>
        <View style={styles.pickerContent}>
          <Caption style={[styles.pickerTitle, { color: colors.subtext }]}>
            {t('finance.select_month')}
          </Caption>

          <View style={styles.yearRow}>
            <Pressable onPress={() => onSelectYear(year - 1)} style={styles.yearArrowButton}>
              <Body color="subtext" style={styles.arrowText}>{'\u25C0'}</Body>
            </Pressable>
            <Body style={styles.pickerYearLabel}>{String(year)}</Body>
            <Pressable onPress={() => onSelectYear(year + 1)} style={styles.yearArrowButton}>
              <Body color="subtext" style={styles.arrowText}>{'\u25B6'}</Body>
            </Pressable>
          </View>

          <View style={styles.monthGrid}>
            {SHORT_MONTH_NAMES.map((monthName, index) => {
              const monthNumber = index + 1;
              const isSelected = monthNumber === month;
              return (
                <Pressable
                  key={monthNumber}
                  onPress={() => {
                    onSelectMonth(monthNumber);
                    setPickerVisible(false);
                  }}
                  style={[
                    styles.monthButton,
                    {
                      backgroundColor: isSelected ? colors.primary : colors.card,
                      borderColor: isSelected ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <Caption
                    style={{
                      color: isSelected ? '#fff' : colors.text,
                      fontWeight: '600',
                    }}
                  >
                    {monthName}
                  </Caption>
                </Pressable>
              );
            })}
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 20,
    borderWidth: 1,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  arrowButton: {
    padding: 6,
  },
  arrowText: {
    fontWeight: '700',
  },
  labelButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  labelRow: {
    flexDirection: 'row' as const,
  },
  monthLabel: {
    fontWeight: '700',
  },
  pickerContent: {
    paddingVertical: 8,
    alignItems: 'center',
  },
  pickerTitle: {
    marginBottom: 12,
    letterSpacing: 1,
  },
  yearRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    marginBottom: 16,
  },
  yearArrowButton: {
    padding: 8,
  },
  pickerYearLabel: {
    fontWeight: '700',
    minWidth: 60,
    textAlign: 'center',
  },
  monthGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    justifyContent: 'center',
  },
  monthButton: {
    width: '30%',
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
