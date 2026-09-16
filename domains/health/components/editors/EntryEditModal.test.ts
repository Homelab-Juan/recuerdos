import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'EntryEditModal.tsx'), 'utf8');

describe('EntryEditModal: FA2 measurements grouping + desktop injection form (audit §7.10, proposal §7.10)', () => {
  it('derives the desktop form from width while large-font mode stays single-column', () => {
    expect(SOURCE).toContain("import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';");
    expect(SOURCE).toContain('const { singleColumn } = useResponsiveLayout();');
    expect(SOURCE).toContain('const wide = useWideLayout();');
    expect(SOURCE).toContain('const desktopForm = wide && !singleColumn;');
  });

  it('caps the sheet at 480px on desktop and leaves it near-full-screen on mobile', () => {
    expect(SOURCE).toContain('width={wide ? 480 : undefined}');
  });

  it('groups measurement fields into body vs circumferences sections (shared FormSection)', () => {
    expect(SOURCE).toContain("import { FormSection } from '@/shared/ui/components/sheets/FormSection';");
    expect(SOURCE).toContain('const CIRCUMFERENCE_MEASUREMENT_FIELDS = new Set([');
    expect(SOURCE).toContain('function groupMeasurementFields(fields: string[]): MeasurementGroup[] {');
    expect(SOURCE).toContain("t('health.measurements_section_body')");
    expect(SOURCE).toContain("t('health.measurements_section_circumferences')");
  });

  it('starts the first measurement group open on mobile and lets the user toggle each group', () => {
    expect(SOURCE).toContain('[group.id, index === 0]');
    expect(SOURCE).toContain('const toggleMeasurementSection = React.useCallback(');
    expect(SOURCE).toContain('open={measurementOpenSections[group.id] ?? false}');
    expect(SOURCE).toContain('onToggle={toggleMeasurementSection}');
  });

  it('only collapses into sections when more than one group exists (single-group forms stay flat)', () => {
    expect(SOURCE).toContain(') : measurementGroups.length > 1 ? (');
  });

  it('lays the injection form out as two columns on desktop (medication+dose | site) with side effects below', () => {
    expect(SOURCE).toContain('desktopForm ? (');
    expect(SOURCE).toContain('<View className="flex-row gap-6">');
    expect(SOURCE).toContain('<View style={{ flex: 1, gap: 10 }}>{medicationBlock}{doseBlock}</View>');
    expect(SOURCE).toContain('<View style={{ flex: 1, gap: 10 }}>{siteBlock}</View>');
    expect(SOURCE).toContain('{injectionSideEffectsBlock}');
    expect(SOURCE).toContain('<View style={{ gap: 10 }}>{medicationBlock}{doseBlock}{siteBlock}{injectionSideEffectsBlock}</View>');
  });
});
