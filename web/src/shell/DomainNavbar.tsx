import { Group, Text } from '@mantine/core';
import { t, type CopyKey } from '../copy/en';
import { domainByKey, type DomainKey } from './registry';
import { AppLink, useRoute } from './router';

/**
 * Desktop domain navbar (redesign task 07, SPEC Shell): 48px row
 * under the topbar with the small uppercase domain label, registry
 * section links (icon + label), the active tab in full-contrast
 * text with a 2px underline in the domain accent (`--rz-accent`,
 * switched by `data-domain`) and `aria-current="page"` (via
 * AppLink), and the domain's Settings tab right-aligned. Hidden
 * below `sm` (the bottom tab bar replaces it, task 08) and absent
 * on global routes (App only mounts it for finance/health).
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
      <Text
        size="xs"
        fw={600}
        c="dimmed"
        mr="md"
        style={{ textTransform: 'uppercase', letterSpacing: '0.08em' }}
      >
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
