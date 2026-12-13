import type { MouseEvent } from 'react';
import { Avatar, Button, Group, Menu, Text, Title } from '@mantine/core';
import { CaretDown, Gear, SignOut } from '@phosphor-icons/react';
import { t } from '../copy/en';
import { DOMAINS, summaryRoute, type DomainKey } from './registry';
import { useRoute } from './router';
import { HealthBadge } from './HealthBadge';

/**
 * Desktop topbar (redesign task 05, SPEC Shell): wordmark, registry
 * domain links (accent dot each, active domain on surface-2), the
 * API status pill, and the user menu (initial avatar, username,
 * chevron) holding global Settings and Log out (through the
 * existing logout-with-pending gate in App). Below `sm` the domain
 * links and username collapse away for now — the mobile topbar and
 * kebab panel land in task 06.
 */
export function Topbar({
  loginName,
  domainKey,
  onLogoutClick,
}: {
  loginName: string;
  domainKey: DomainKey | 'global';
  onLogoutClick: () => void;
}) {
  const { pathname, navigate } = useRoute();

  const handleNav = (to: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    navigate(to);
  };

  return (
    <Group h="100%" px="md" justify="space-between" wrap="nowrap" data-testid="topbar">
      <Group gap="lg" wrap="nowrap">
        <Title order={3}>Recuerdos</Title>
        <Group gap={4} visibleFrom="sm" aria-label={t('nav.domains')} wrap="nowrap">
          {DOMAINS.map((domain) => {
            const to = summaryRoute(domain.key);
            const activeDomain = domainKey === domain.key;
            return (
              <a
                key={domain.key}
                href={to}
                data-testid={`domain-link-${domain.key}`}
                aria-current={pathname === to ? 'page' : undefined}
                onClick={handleNav(to)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  height: 36,
                  padding: '0 14px',
                  borderRadius: 8,
                  textDecoration: 'none',
                  color: activeDomain ? 'var(--rz-text)' : 'var(--rz-text-soft)',
                  fontWeight: activeDomain ? 600 : 500,
                  backgroundColor: activeDomain ? 'var(--rz-surface-2)' : 'transparent',
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    flex: 'none',
                    backgroundColor:
                      domain.key === 'finance' ? 'var(--rz-finance)' : 'var(--rz-health)',
                  }}
                />
                {t(domain.labelKey)}
              </a>
            );
          })}
        </Group>
      </Group>

      <Group gap="sm" wrap="nowrap">
        <HealthBadge />
        <Menu shadow="md" width={220} position="bottom-end">
          <Menu.Target>
            <Button
              variant="subtle"
              radius="xl"
              data-testid="user-menu-btn"
              aria-haspopup="menu"
              style={{
                height: 40,
                padding: '0 12px 0 6px',
                border: '1px solid var(--rz-border)',
                backgroundColor: 'var(--rz-surface)',
                color: 'var(--rz-text)',
              }}
            >
              <Avatar
                size="sm"
                radius="xl"
                aria-hidden="true"
                style={{ backgroundColor: 'var(--rz-surface-2)', color: 'var(--rz-text)' }}
              >
                {loginName.charAt(0).toUpperCase()}
              </Avatar>
              <Text span visibleFrom="sm" data-testid="current-user" inherit>
                {loginName}
              </Text>
              <CaretDown size={16} aria-hidden="true" />
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item
              leftSection={<Gear size={16} aria-hidden="true" />}
              data-testid="user-menu-settings"
              onClick={() => navigate('/settings')}
            >
              {t('nav.settings')}
            </Menu.Item>
            <Menu.Item
              leftSection={<SignOut size={16} aria-hidden="true" />}
              data-testid="user-menu-logout"
              onClick={onLogoutClick}
            >
              {t('auth.logout')}
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Group>
    </Group>
  );
}
