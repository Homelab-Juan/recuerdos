import { Group } from '@mantine/core';
import { t } from '../copy/en';
import { domainByKey, type DomainKey } from './registry';
import { AppLink, useRoute } from './router';

/**
 * Mobile bottom tab bar (redesign task 08, SPEC Shell): the desktop
 * sidebar's mobile form — 68px bar (AppShell footer, hidden ≥sm;
 * Mantine adds env(safe-area-inset-bottom) to the configured 68px
 * footer height and pads for it, so this Group must NOT add the
 * inset again) with the registry items, Phosphor icon above an 11px
 * label, active item in the domain accent with `aria-current="page"`
 * (via AppLink). Domain settings tabs shorten to "Settings" so five
 * labels fit comfortably on a 390px phone.
 */
export function MobileTabBar({ domainKey }: { domainKey: DomainKey }) {
  const domain = domainByKey(domainKey);
  const { pathname } = useRoute();

  return (
    <Group
      h="100%"
      gap={0}
      wrap="nowrap"
      data-testid="mobile-tab-bar"
      style={{
        backgroundColor: 'var(--rz-topbar)',
        borderTop: '1px solid var(--rz-border)',
        boxSizing: 'border-box',
      }}
    >
      {domain.sections.map((section) => {
        const active = pathname === section.route;
        const Icon = section.icon;
        const label = section.key === 'settings' ? t('nav.settings') : t(section.labelKey);
        return (
          <AppLink
            key={section.key}
            to={section.route}
            data-testid={`mobile-tab-${domainKey}-${section.key}`}
            aria-label={t(section.labelKey)}
            style={{
              flex: 1,
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 2,
              height: 68,
              padding: '0 2px',
              textDecoration: 'none',
              touchAction: 'manipulation',
              color: active ? 'var(--rz-accent)' : 'var(--rz-text-soft)',
              fontSize: 11,
              fontWeight: active ? 600 : 500,
            }}
          >
            <Icon size={24} aria-hidden="true" />
            <span className="rz-tab-label">{label}</span>
          </AppLink>
        );
      })}
    </Group>
  );
}
