import type { Id } from '@/lib/convex/queries';

/**
 * Brand a runtime category-id string as a Convex Id<'finance_categories'>.
 * BudgetTreeNode.categoryId is typed as a plain string, but the year-grid's
 * disclosure state and helpers use branded sets. This helper centralizes the
 * cast so it doesn't scatter across the component and pure helpers.
 */
export function asCategoryId(id: string): Id<'finance_categories'> {
  return id as Id<'finance_categories'>;
}
