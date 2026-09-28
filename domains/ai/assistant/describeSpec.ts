/**
 * A generated view, as plain text.
 *
 * The chat screen can copy a view out, which is the only way to get an answer
 * into a note, a message or a spreadsheet. The text is derived from the ViewSpec
 * rather than from the rendered DOM, so it is the same data the chart shows and
 * needs no layout, no theme and no renderer to exist — which is what keeps this
 * module a pure function that a test can call directly.
 *
 * Raw figures are emitted unformatted so a paste into a sheet stays numeric. The
 * provenance SQL is deliberately excluded: it is disclosed behind its own
 * affordance, and copying a chart should not paste a query into a note.
 */
import { t } from '@/i18n';
import type { Block, ViewSpec } from '@/lib/ai/v2/viewSpec';

type Cell = string | number | null | undefined;

function cell(value: Cell): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'number' ? String(value) : value;
}

/** A header row plus one line per row, tab-separated. */
function asTable(headers: string[], rows: Cell[][]): string[] {
  return [headers.join('\t'), ...rows.map((row) => row.map(cell).join('\t'))];
}

function blockLines(block: Block): string[] {
  switch (block.type) {
    case 'kpi':
      return [`${block.label}: ${cell(block.display ?? block.value)}`];

    case 'statGroup':
      return [
        ...(block.title ? [block.title] : []),
        ...block.stats.map((stat) => `${stat.label}: ${cell(stat.display ?? stat.value)}`),
      ];

    case 'bar':
    case 'line':
    case 'donut': {
      const first = block.series[0];
      const categories = first?.categories ?? [];
      const rows = (first?.values ?? []).map((value, index) => [
        categories[index] ?? String(index + 1),
        value,
      ]);
      return [
        ...(block.title ? [block.title] : []),
        ...asTable([first?.label ?? 'label', first?.unit ?? 'value'], rows),
      ];
    }

    case 'table':
      return [
        ...(block.title ? [block.title] : []),
        ...asTable(
          block.columns.map((column) => column.header),
          block.rows.map((row) => block.columns.map((column) => row[column.key])),
        ),
      ];

    case 'list':
      return [
        ...(block.title ? [block.title] : []),
        ...block.items.map((item) => [item.title, item.subtitle, item.value].filter(Boolean).join(' — ')),
      ];

    case 'timeline':
      return [
        ...(block.title ? [block.title] : []),
        ...block.entries.map((entry) => [entry.date, entry.title, entry.detail].filter(Boolean).join(' — ')),
      ];

    case 'text':
    case 'insight':
      return block.type === 'text' ? block.text.split('\n') : block.insight.text.split('\n');

    default:
      return [];
  }
}

/** Whole view as text: title, summary, then every block in render order. */
export function describeSpecAsText(spec: ViewSpec): string {
  const lines: string[] = [spec.title];
  if (spec.summary) lines.push(spec.summary);
  if (spec.partial) lines.push(t('ai.copy_partial'));

  for (const block of spec.blocks) {
    const text = blockLines(block);
    if (text.length > 0) lines.push('', ...text);
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
