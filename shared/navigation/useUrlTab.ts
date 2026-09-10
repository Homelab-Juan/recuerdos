import { useGlobalSearchParams, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';

import { buildQueryHref, type TabState } from './tabState';

type UrlTabOptions = {
  /**
   * Query params copied from the current URL into the pushed href, so a
   * sibling URL state (e.g. `?view=`) survives a tab change.
   */
  keepParams?: readonly string[];
};

/**
 * Binds a `createTabState` family to the router: the active tab derives from
 * `?tab=` (invalid values fall back to the default) and every change pushes
 * exactly one history entry. Press + momentum duplicates are deduped until the
 * URL catches up with the requested slug.
 */
export function useUrlTab<Slug extends string, Pathname extends string>(
  tabState: TabState<Slug>,
  pathname: Pathname,
  options: UrlTabOptions = {},
): {
  activeSlug: Slug;
  activeIndex: number;
  handleChangeTab: (index: number) => void;
} {
  const router = useRouter();
  const params = useGlobalSearchParams();
  const activeSlug = tabState.parse(params.tab);
  const activeIndex = tabState.indexOf(activeSlug);
  const pendingSlugRef = useRef<Slug | null>(null);
  const keepParams = options.keepParams;

  useEffect(() => {
    pendingSlugRef.current = null;
  }, [activeSlug]);

  const handleChangeTab = useCallback(
    (index: number) => {
      const slug = tabState.slugAt(index);
      if (slug === activeSlug) {
        pendingSlugRef.current = null;
        return;
      }
      if (pendingSlugRef.current === slug) return;
      pendingSlugRef.current = slug;

      const kept: Record<string, string | string[] | undefined> = {};
      for (const key of keepParams ?? []) {
        kept[key] = params[key];
      }
      router.push(buildQueryHref(pathname, { tab: slug, ...kept }) as Href);
    },
    [activeSlug, keepParams, params, pathname, router, tabState],
  );

  return { activeSlug, activeIndex, handleChangeTab };
}
