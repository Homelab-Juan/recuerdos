import { Group, Text } from '@mantine/core';
import { t, type CopyKey } from '../copy/en';
import { domainByKey, type DomainKey } from './registry';
import { AppLink, useRoute } from './router';

/**
 * Legacy horizontal domain navbar. Since the desktop shell moved
 * navigation into the persistent sidebar (`Sidebar.tsx`), App no
 * longer mounts this component; it remains as the compact inline
 * variant for embedding the same registry links in narrow contexts.
 */
export function DomainNavbar({ domainKey }: { domainKey: DomainKey }) {
  const domain = domainByKey(domainKey);
  const { pathname } = useRoute();
  const navLabelKey: CopyKey =
    domainKey === 'finance'
      ? 'nav.financeSections'
      : domainKey === 'training'
        ? 'nav.trainingSections'
        : 'nav.healthSections';

  return (
    <Group
      h={48}
      px="md"
      gap={8}
      wrap="nowrap"
      visibleFrom="sm"
      component="nav"
      aria-label={t(navLabelKey)}
      data-testid="domain-navbar"
      style={{ borderBottom: '1px solid var(--rz-border)' }}
    >
      <Text size="xs" fw={600} c="dimmed" mr="md">
        {t(domain.labelKey)}
      </Text>
      {domain.sections.map((section) => {
        const active = pathname === section.route;
        const Icon = section.icon;
        return (
          <AppLink
            key={section.key}
            to={section.route}
            data-testid={`domain-nav-${domainKey}-${section.key}`}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              height: 48,
              touchAction: 'manipulation',
              padding: '0 14px',
              marginLeft: section.key === 'settings' ? 'auto' : undefined,
              marginBottom: -1,
              textDecoration: 'none',
              whiteSpace: 'nowrap',
              color: active ? 'var(--rz-text)' : 'var(--rz-text-soft)',
              fontWeight: active ? 600 : 500,
              borderBottom: active ? '2px solid var(--rz-accent)' : '2px solid transparent',
            }}
          >
            <Icon size={20} aria-hidden="true" />
            {t(section.labelKey)}
          </AppLink>
        );
      })}
    </Group>
  );
}
