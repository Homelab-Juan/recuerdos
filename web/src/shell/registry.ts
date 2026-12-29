import type { ComponentType } from 'react';
import {
  ArrowsLeftRight,
  Browser,
  CalendarCheck,
  ChatCircleText,
  ChartLine,
  Gear,
  ListChecks,
  Barbell,
  SquaresFour,
  Wallet,
  type IconProps,
} from '@phosphor-icons/react';
import type { CopyKey } from '../copy/en';

/**
 * The single typed domain registry (redesign D1, ADR 0015 D3).
 * Topbar, domain navbar, mobile tab bar and kebab all render from
 * this list; a future domain is one entry here. Labels are copy
 * dictionary keys (D3), never raw strings. Routes are param-free:
 * detail views open as sheets.
 */
export type DomainKey = 'finance' | 'health' | 'training';

export type NavIcon = ComponentType<IconProps>;

export interface NavSection {
  key: string;
  route: string;
  labelKey: CopyKey;
  icon: NavIcon;
}

export interface DomainDef {
  key: DomainKey;
  labelKey: CopyKey;
  /** CSS variable the domain accent switches (theme.css `[data-domain]`;
   *  all domains intentionally share --rz-accent, switched by attribute). */
  accentVar: string;
  sections: NavSection[];
}

export const GLOBAL_SETTINGS_ROUTE = '/settings';

export const GLOBAL_SECTION: NavSection = {
  key: 'global-settings',
  route: GLOBAL_SETTINGS_ROUTE,
  labelKey: 'nav.settings',
  icon: Gear,
};

export const DOMAINS: DomainDef[] = [
  {
    key: 'finance',
    labelKey: 'nav.finance',
    accentVar: '--rz-accent',
    sections: [
      { key: 'summary', route: '/finance/summary', labelKey: 'nav.summary', icon: SquaresFour },
      {
        key: 'transactions',
        route: '/finance/transactions',
        labelKey: 'nav.transactions',
        icon: ArrowsLeftRight,
      },
      { key: 'accounts', route: '/finance/accounts', labelKey: 'nav.accounts', icon: Wallet },
      {
        key: 'commitments',
        route: '/finance/commitments',
        labelKey: 'nav.commitments',
        icon: CalendarCheck,
      },
      {
        key: 'settings',
        route: '/finance/settings',
        labelKey: 'nav.financeSettings',
        icon: Gear,
      },
    ],
  },
  {
    key: 'health',
    labelKey: 'nav.health',
    accentVar: '--rz-accent',
    sections: [
      { key: 'summary', route: '/health/summary', labelKey: 'nav.summary', icon: SquaresFour },
      { key: 'trends', route: '/health/trends', labelKey: 'nav.trends', icon: ChartLine },
      {
        key: 'measurements',
        route: '/health/measurements',
        labelKey: 'nav.measurements',
        icon: ListChecks,
      },
      { key: 'settings', route: '/health/settings', labelKey: 'nav.healthSettings', icon: Gear },
    ],
  },
  {
    key: 'training',
    labelKey: 'nav.training',
    accentVar: '--rz-accent',
    sections: [
      { key: 'summary', route: '/training/summary', labelKey: 'nav.summary', icon: SquaresFour },
      { key: 'workouts', route: '/training/workouts', labelKey: 'nav.workouts', icon: Barbell },
      { key: 'plans', route: '/training/plans', labelKey: 'nav.plans', icon: CalendarCheck },
      // ADR 0026 S4: the coach — the training plane's conversational
      // surface; its proposals land as cards that write the document.
      { key: 'coach', route: '/training/coach', labelKey: 'nav.trainingCoach', icon: ChatCircleText },
      // ADR 0025 D2: the embedded openGym training plane lives in the
      // same domain as its feed — one entry here wires the navbar, the
      // mobile tab bar and the router (App renders it as an iframe).
      { key: 'opengym', route: '/training/opengym', labelKey: 'nav.trainingOpengym', icon: Browser },
      { key: 'settings', route: '/training/settings', labelKey: 'nav.trainingSettings', icon: Gear },
    ],
  },
];

export function domainByKey(key: DomainKey): DomainDef {
  const domain = DOMAINS.find((d) => d.key === key);
  if (!domain) throw new Error(`unknown domain: ${key}`);
  return domain;
}

export function summaryRoute(key: DomainKey): string {
  return domainByKey(key).sections[0].route;
}

export interface SectionMatch {
  domainKey: DomainKey | 'global';
  section: NavSection;
}

/** Exact-match a pathname against every registry section (incl. global). */
export function matchSection(pathname: string): SectionMatch | undefined {
  if (pathname === GLOBAL_SETTINGS_ROUTE) {
    return { domainKey: 'global', section: GLOBAL_SECTION };
  }
  for (const domain of DOMAINS) {
    const section = domain.sections.find((s) => s.route === pathname);
    if (section) return { domainKey: domain.key, section };
  }
  return undefined;
}
