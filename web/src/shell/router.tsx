import { useCallback, useEffect, useMemo, useRef, useState, type AnchorHTMLAttributes, type MouseEvent } from 'react';
import { t } from '../copy/en';
import {
  domainByKey,
  matchSection,
  summaryRoute,
  type DomainKey,
  type NavSection,
} from './registry';

/**
 * Hand-rolled History-API router over the static registry (D1,
 * ADR 0015 D3). No router dependency; routes stay param-free.
 * `/invite/:token` is matched before registry logic and never
 * swallowed (the invite flow itself lives in App.tsx).
 */
export interface RouteMatch {
  /** Canonical path after any redirect. */
  path: string;
  domainKey: DomainKey | 'global';
  section: NavSection;
  /** Original pathname when this match came from a redirect. */
  redirectedFrom?: string;
}

export type ResolvedPath =
  | { kind: 'invite' }
  | { kind: 'match'; match: RouteMatch };

function normalize(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith('/')) return pathname.slice(0, -1);
  return pathname === '' ? '/' : pathname;
}

function toMatch(
  sectionPath: string,
  redirectedFrom?: string,
): RouteMatch {
  const found = matchSection(sectionPath);
  if (!found) throw new Error(`unregistered route: ${sectionPath}`);
  return {
    path: sectionPath,
    domainKey: found.domainKey,
    section: found.section,
    ...(redirectedFrom ? { redirectedFrom } : {}),
  };
}

/**
 * Pure resolution: pathname → invite sentinel or registry match,
 * applying the redirect map (`/` → last-used domain summary via the
 * offline hint, else finance summary; `/finance`|`/health` → their
 * summary; unknown → finance summary).
 */
export function resolvePathname(
  pathname: string,
  lastDomain: DomainKey | null,
): ResolvedPath {
  const path = normalize(pathname);
  if (path === '/invite' || path.startsWith('/invite/')) return { kind: 'invite' };
  if (path === '/') {
    return { kind: 'match', match: toMatch(summaryRoute(lastDomain ?? 'finance'), '/') };
  }
  if (path === '/finance') {
    return { kind: 'match', match: toMatch(summaryRoute('finance'), '/finance') };
  }
  if (path === '/health') {
    return { kind: 'match', match: toMatch(summaryRoute('health'), '/health') };
  }
  if (matchSection(path)) return { kind: 'match', match: toMatch(path) };
  return { kind: 'match', match: toMatch(summaryRoute('finance'), path) };
}

export function useRoute(): { pathname: string; navigate: (path: string) => void } {
  const [pathname, setPathname] = useState(() =>
    typeof window === 'undefined' ? '/' : window.location.pathname,
  );

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((path: string) => {
    if (normalize(path) === normalize(window.location.pathname)) return;
    window.history.pushState({}, '', path);
    setPathname(path);
    // pushState fires no popstate: broadcast so every useRoute()
    // instance (App, Topbar, AppLink) stays in sync.
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, []);

  return { pathname, navigate };
}

/**
 * Referenced by `navigate` callers that only have a path string
 * (e.g. view-state replacements in App.tsx before the shell lands).
 * Prefer the `navigate` returned by useRoute inside components.
 */
export function navigateTo(path: string): void {
  if (normalize(path) === normalize(window.location.pathname)) return;
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/**
 * Applies redirects in the URL bar (replaceState, so Back is never
 * trapped) and memoizes the match. Callers pass the raw pathname
 * from useRoute plus the last-used-domain hint.
 */
export function useResolvedRoute(
  pathname: string,
  lastDomain: DomainKey | null,
): ResolvedPath {
  const resolved = useMemo(
    () => resolvePathname(pathname, lastDomain),
    [pathname, lastDomain],
  );
  useEffect(() => {
    if (resolved.kind !== 'match') return;
    if (normalize(pathname) !== resolved.match.path) {
      window.history.replaceState({}, '', resolved.match.path);
    }
  }, [pathname, resolved]);
  return resolved;
}

/**
 * Shell route a11y (D1): on every route change after the first,
 * reset scroll, move focus to the page `<h1>` (a page-provided one
 * wins over the shell's sr-only fallback `#shell-page-title`), and
 * announce the section label through the persistent aria-live
 * region (`[data-testid="route-announcer"]`).
 */
export function useShellRouteA11y(match: RouteMatch | null): void {
  const first = useRef(true);
  useEffect(() => {
    if (!match) return;
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo(0, 0);
    const main = document.querySelector('main');
    const pageTitle = main?.querySelector<HTMLElement>('h1:not(#shell-page-title)');
    const target = pageTitle ?? document.getElementById('shell-page-title');
    target?.focus({ preventScroll: true });
    const live = document.querySelector('[data-testid="route-announcer"]');
    if (live) live.textContent = t(match.section.labelKey);
  }, [match]);
}

export interface AppLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  to: string;
}

/**
 * Real anchor with client-side navigation (D8). Modified clicks
 * (ctrl/cmd/shift/middle) fall through to the browser. The current
 * route gets `aria-current="page"`.
 */
export function AppLink({ to, onClick, children, ...rest }: AppLinkProps) {
  const { pathname, navigate } = useRoute();
  const active = normalize(pathname) === normalize(to);

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    navigate(to);
  };

  return (
    <a href={to} onClick={handleClick} aria-current={active ? 'page' : undefined} {...rest}>
      {children}
    </a>
  );
}

export { domainByKey };
