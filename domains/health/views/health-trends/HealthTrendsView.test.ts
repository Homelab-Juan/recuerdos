import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'HealthTrendsView.tsx'), 'utf8');

describe('HealthTrendsView: plan 01-health.md §2.4 renditions', () => {
  it('derives the rendition from width only (no large-font summary branch)', () => {
    expect(SOURCE).toContain("import { useWideLayout } from '@/shared/hooks';");
    expect(SOURCE).toContain('const wide = useWideLayout();');
    expect(SOURCE).not.toContain('useResponsiveLayout');
  });

  it('shows one tracker chart at a time on mobile behind the chip selector', () => {
    expect(SOURCE).toContain("const [activeNumeric, setActiveNumeric] = useState<TrackerType>('steps');");
    expect(SOURCE).toContain("aria-label={t('health.trends_tracker_selector')}");
    expect(SOURCE).toContain('<NumericSection {...activeSection} />');
  });

  it('keeps the desktop 3 chart cards in a row (min-w 320)', () => {
    expect(SOURCE).toContain('<View className="flex-row flex-wrap gap-4">');
    expect(SOURCE).toContain('<View key={section.type} className="min-w-[320px] flex-1">');
  });

  it('renders measurements and the full injections table on both viewports (nothing hidden)', () => {
    expect(SOURCE).toContain('<InjectionsTable injections={injections} />');
    expect(SOURCE).toContain("t('health.trends_tracker_measurements')");
  });
});
