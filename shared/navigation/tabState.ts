export type TabStateOptions<Slug extends string> = {
  slugs: readonly Slug[];
  defaultSlug: Slug;
};

export type TabState<Slug extends string> = {
  slugs: readonly Slug[];
  defaultSlug: Slug;
  parse: (value: unknown) => Slug;
  indexOf: (slug: Slug) => number;
  slugAt: (index: number) => Slug;
  href: <Pathname extends string>(
    pathname: Pathname,
    slug: Slug,
  ) => `${Pathname}?tab=${string}`;
};

export function createTabState<const Slug extends string>({
  slugs,
  defaultSlug,
}: TabStateOptions<Slug>): TabState<Slug> {
  const defaultIndex = Math.max(slugs.indexOf(defaultSlug), 0);

  return {
    slugs,
    defaultSlug,
    parse(value) {
      if (typeof value === 'string' && (slugs as readonly string[]).includes(value)) {
        return value as Slug;
      }
      return defaultSlug;
    },
    indexOf(slug) {
      const index = slugs.indexOf(slug);
      return index >= 0 ? index : defaultIndex;
    },
    slugAt(index) {
      return slugs[index] ?? defaultSlug;
    },
    href(pathname, slug) {
      return `${pathname}?tab=${encodeURIComponent(slug)}`;
    },
  };
}

/**
 * Builds a route href from a query-param map. Empty, missing and repeated
 * values are normalized (the first value wins) so callers can pass
 * `useSearchParams()` output unchanged. Returns the bare pathname when no
 * param survives.
 */
export function buildQueryHref<Pathname extends string>(
  pathname: Pathname,
  params: Record<string, string | string[] | undefined>,
): Pathname | `${Pathname}?${string}` {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    const single = Array.isArray(value) ? value[0] : value;
    if (typeof single === 'string' && single.length > 0) {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(single)}`);
    }
  }
  return (parts.length > 0
    ? `${pathname}?${parts.join('&')}`
    : pathname) as Pathname | `${Pathname}?${string}`;
}
