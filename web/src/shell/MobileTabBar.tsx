import { Group } from '@mantine/core';
import { t } from '../copy/en';
import { domainByKey, type DomainKey } from './registry';
import { AppLink, useRoute } from './router';

/**
 * Mobile bottom tab bar (redesign task 08, SPEC Shell): the domain
 * navbar's mobile form — 68px bar (AppShell footer, hidden ≥sm;
 * Mantine adds env(safe-area-inset-bottom) to the configured 68px
 * footer height and pads for it, so this Group must NOT add the
 * inset again) with four registry items, Phosphor icon above an
 * 11px label, active item in the domain accent with
 * `aria-current="page"` (via AppLink).
 */
export function MobileTabBar({ domainKey }: { domainKey: DomainKey }) {
  const domain = domainByKey(domainKey);
  const { pathname, navigate } = useRoute();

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
        return (
          <AppLink
            key={section.key}
            to={section.route}
            data-testid={`mobile-tab-${domainKey}-${section.key}`}
            // iOS momentum scrolling swallows the first tap's click
            // (the tap only stops the scroll), so a tap during
            // scrolling would need a second tap to navigate.
            // Navigate on touch/pen pointerdown (touch-start fires
            // even mid-momentum); the trailing click then hits the
            // router's same-route no-op. Mouse/keyboard keep the
            // normal click path in AppLink.
            onPointerDown={(e) => {
              if (e.pointerType === 'touch' || e.pointerType === 'pen') {
                navigate(section.route);
              }
            }}
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 2,
              height: 68,
              textDecoration: 'none',
              touchAction: 'manipulation',
              color: active ? 'var(--rz-accent)' : 'var(--rz-text-soft)',
              fontSize: 11,
              fontWeight: active ? 600 : 500,
            }}
          >
            <Icon size={24} aria-hidden="true" />
            {t(section.labelKey)}
          </AppLink>
        );
      })}
    </Group>
  );
}
