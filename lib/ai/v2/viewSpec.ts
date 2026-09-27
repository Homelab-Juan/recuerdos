/**
 * ViewSpec — the declarative contract between generation and rendering.
 *
 * A ViewSpec is DATA, not code. It is emitted by a planner (deterministic or
 * model-backed), validated by zod, persisted, and rendered by a fixed
 * hand-written registry of blocks. The model never produces JSX, imports, or
 * styles — which is what makes a generated view safe, accessible, and
 * refinable. See docs/decisions/0005-ai-chat-view-generation.md.
 */
import { z } from 'zod';

// ── Limits ────────────────────────────────────────────────────────────────────
// Declared before the schemas: these are referenced inside `zod` builders,
// which run at module evaluation time.

/** Max chart points per series. Bounds SVG path size and render cost. */
export const MAX_POINTS = 400;
/** Max blocks per view. Keeps a generated view scannable, not a wall. */
export const MAX_BLOCKS = 12;

// ── Primitives ────────────────────────────────────────────────────────────────

/** A chartable series: an ordered list of numeric points with a label. */
export const seriesSchema = z.object({
  label: z.string().max(120),
  /** One value per point. Non-finite values are rejected so charts stay valid. */
  values: z.array(z.number().finite()).max(MAX_POINTS),
  /** Optional per-point category labels (e.g. category names on a bar chart). */
  categories: z.array(z.string().max(60)).max(MAX_POINTS).optional(),
  /** Unit suffix for display, e.g. "EUR", "kg", "steps". */
  unit: z.string().max(16).optional(),
});

export type Series = z.infer<typeof seriesSchema>;

export const tableColumnSchema = z.object({
  key: z.string().max(64),
  header: z.string().max(80),
  /** Right-align and format as currency. */
  numeric: z.boolean().optional(),
  /** Cap the column so one long field cannot blow out the layout. */
  truncate: z.boolean().optional(),
});

export type TableColumn = z.infer<typeof tableColumnSchema>;

export const insightSchema = z.object({
  tone: z.enum(['neutral', 'positive', 'warning', 'critical']).default('neutral'),
  text: z.string().max(400),
});

export type Insight = z.infer<typeof insightSchema>;

// ── Blocks ────────────────────────────────────────────────────────────────────
//
// Every block is rendered by a real component in
// lib/ai/v2/blocks/registry.tsx. `id` is required so refinements can target a
// specific block ("make that chart a bar chart") without re-deriving position.

export const kpiBlockSchema = z.object({
  id: z.string().min(1).max(40),
  type: z.literal('kpi'),
  label: z.string().max(120),
  value: z.number().finite(),
  /** Pre-formatted display value; falls back to a locale default. */
  display: z.string().max(40).optional(),
  unit: z.string().max(16).optional(),
  /** Percentage change vs the comparison window. */
  delta: z.number().finite().optional(),
  /** Whether an increase is good (spending) or bad (savings). */
  deltaPositiveIsGood: z.boolean().optional(),
  hint: z.string().max(200).optional(),
});

/**
 * A stat inside a `statGroup`. Same shape as a KPI but without its own `type`
 * or required `id`, since the group supplies the semantics and the key.
 */
const statSchema = kpiBlockSchema.omit({ id: true, type: true }).extend({
  id: z.string().max(40).optional(),
});

export const statGroupBlockSchema = z.object({
  id: z.string().min(1).max(40),
  type: z.literal('statGroup'),
  title: z.string().max(120).optional(),
  stats: z.array(statSchema).min(1).max(6),
});

export const chartBlockSchema = z.object({
  id: z.string().min(1).max(40),
  type: z.enum(['bar', 'line', 'donut']),
  title: z.string().max(120).optional(),
  subtitle: z.string().max(200).optional(),
  series: z.array(seriesSchema).min(1).max(6),
  /** Explicit height so the model controls density without magic numbers. */
  height: z.number().int().min(80).max(420).optional(),
  /** Currency formatting hint for value labels. */
  format: z.enum(['number', 'currency', 'percent']).default('number'),
});

export const tableBlockSchema = z.object({
  id: z.string().min(1).max(40),
  type: z.literal('table'),
  title: z.string().max(120).optional(),
  columns: z.array(tableColumnSchema).min(1).max(8),
  rows: z.array(z.record(z.union([z.string(), z.number(), z.null()]))).max(200),
  /** Optional drill-down route per row, used by the renderer for pressable rows. */
  rowHrefKey: z.string().max(64).optional(),
});

export const listBlockSchema = z.object({
  id: z.string().min(1).max(40),
  type: z.literal('list'),
  title: z.string().max(120).optional(),
  items: z
    .array(
      z.object({
        title: z.string().max(160),
        subtitle: z.string().max(200).optional(),
        value: z.string().max(40).optional(),
        tone: z.enum(['neutral', 'positive', 'danger', 'primary']).optional(),
        icon: z.string().max(40).optional(),
      }),
    )
    .min(1)
    .max(100),
});

export const timelineBlockSchema = z.object({
  id: z.string().min(1).max(40),
  type: z.literal('timeline'),
  title: z.string().max(120).optional(),
  entries: z
    .array(
      z.object({
        /** `YYYY-MM-DD` or `YYYY-MM`; the renderer groups by granularity. */
        date: z.string().max(24),
        title: z.string().max(160),
        detail: z.string().max(200).optional(),
        amount: z.number().finite().optional(),
      }),
    )
    .min(1)
    .max(100),
});

export const textBlockSchema = z.object({
  id: z.string().min(1).max(40),
  type: z.literal('text'),
  /** Plain prose only. No markdown, no HTML — the renderer escapes by construction. */
  text: z.string().max(1200),
});

export const insightBlockSchema = z.object({
  id: z.string().min(1).max(40),
  type: z.literal('insight'),
  insight: insightSchema,
});

export const blockSchema = z.discriminatedUnion('type', [
  kpiBlockSchema,
  statGroupBlockSchema,
  chartBlockSchema,
  tableBlockSchema,
  listBlockSchema,
  timelineBlockSchema,
  textBlockSchema,
  insightBlockSchema,
]);

export type Block = z.infer<typeof blockSchema>;
export type BlockType = Block['type'];

// ── Spec ──────────────────────────────────────────────────────────────────────

export const viewSpecSchema = z.object({
  /** Stable identity so a refinement can supersede an earlier spec. */
  id: z.string().min(1).max(64),
  title: z.string().max(140),
  /** Optional one-line answer shown above the blocks. */
  summary: z.string().max(400).optional(),
  /** The SQL that produced `data`, kept for provenance and re-running. */
  sql: z.string().max(4000).optional(),
  blocks: z.array(blockSchema).min(1).max(MAX_BLOCKS),
  /** Set when the planner could not fully answer; surfaced honestly in the UI. */
  partial: z.boolean().optional(),
});

export type ViewSpec = z.infer<typeof viewSpecSchema>;

/**
 * Parse untrusted model output into a ViewSpec. Never throws: on failure it
 * returns the issues so the caller can decide between retry and degrade. The
 * retry-with-errors path is what the planner uses (see planner/refine.ts).
 */
export function parseViewSpec(
  input: unknown,
): { ok: true; spec: ViewSpec } | { ok: false; issues: string[] } {
  const result = viewSpecSchema.safeParse(input);
  if (result.success) return { ok: true, spec: result.data };

  const issues = result.error.issues.slice(0, 8).map((issue) => {
    const path = issue.path.join('.') || '(root)';
    return `${path}: ${issue.message}`;
  });
  return { ok: false, issues };
}

/**
 * Find a block by id. Refinements ("make that a bar chart") address blocks
 * by id rather than by index so insertion order never matters.
 */
export function findBlock(spec: ViewSpec, blockId: string): Block | undefined {
  return spec.blocks.find((block) => block.id === blockId);
}

/** Replace one block, preserving position. Returns null if the id is unknown. */
export function replaceBlock(spec: ViewSpec, blockId: string, next: Block): ViewSpec | null {
  const index = spec.blocks.findIndex((block) => block.id === blockId);
  if (index === -1) return null;
  const blocks = [...spec.blocks];
  blocks[index] = next;
  return { ...spec, blocks };
}

/** Remove a block. Returns null if the id is unknown. */
export function removeBlock(spec: ViewSpec, blockId: string): ViewSpec | null {
  if (!spec.blocks.some((block) => block.id === blockId)) return null;
  return { ...spec, blocks: spec.blocks.filter((block) => block.id !== blockId) };
}
