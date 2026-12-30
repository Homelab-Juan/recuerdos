/**
 * The vendored lib names muscle groups by slug (`front-delts`,
 * `trapezius`). Slugs are fine in the document and the catalogue; on screen
 * they read as machine copy. These helpers turn a slug into the words a
 * person reads, and count them truthfully (1 group / 2 groups).
 *
 * Shared on purpose: the dashboard's "Ready to train" card and the S3f body
 * map's read-only announcement both speak muscle names.
 */

export function muscleLabel(slug: string): string {
  return slug.replace(/[-_]+/g, ' ').trim();
}

export function muscleList(slugs: string[]): string {
  return slugs.map(muscleLabel).join(', ');
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
