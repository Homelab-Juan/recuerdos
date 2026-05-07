import type { ReactNode } from 'react';

export type DomainConfig = {
  id: string;
  route: string;
  title: string;
  screen?: () => ReactNode;
};

const DOMAINS: Record<string, DomainConfig> = {
  workouts: {
    id: 'workouts',
    route: '/workouts',
    title: 'Ejercicio',
  },
  health: {
    id: 'health',
    route: '/health',
    title: 'Salud',
  },
  finance: {
    id: 'finance',
    route: '/finance',
    title: 'Finanzas',
  },
  social: {
    id: 'social',
    route: '/social',
    title: 'Social',
  },
  routines: {
    id: 'routines',
    route: '/routines',
    title: 'Rutinas',
  },
};

export function getDomain(id: string): DomainConfig | undefined {
  return DOMAINS[id];
}

export function getAllDomains(): readonly DomainConfig[] {
  return Object.values(DOMAINS);
}

export function getDomainRoutes(): readonly string[] {
  return Object.values(DOMAINS).map(d => d.route);
}

export function isValidDomain(id: string): boolean {
  return id in DOMAINS;
}
