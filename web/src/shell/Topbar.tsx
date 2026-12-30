import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import {
  ActionIcon,
  Avatar,
  Button,
  Drawer,
  Group,
  Menu,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { CaretDown, Check, DotsThreeVertical, Gear, SignOut } from '@phosphor-icons/react';
import { t } from '../copy/en';
import { DOMAINS, summaryRoute, type DomainDef, type DomainKey } from './registry';
import { useRoute } from './router';
import { HealthBadge } from './HealthBadge';

/**
 * Topbar (redesign tasks 05–06, SPEC Shell).
 * Desktop (≥sm): wordmark, registry domain links (accent dot each,
 * active on surface-2), API status pill, and the user menu (initial
 * avatar, username, chevron) holding global Settings and the gated
 * Log out. Mobile (<sm): wordmark, a domain dropdown button (dot +
 * current domain + chevron) that switches domain directly, and a
 * 44px kebab opening a scrim panel (ACCOUNT rows only: signed-in
 * user, API status, Global settings, Log out; 52px rows). Domain
 * links carry no aria-current — the
 * domain navbar tab (task 07) owns it per section route.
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
  const [menuOpened, setMenuOpened] = useState(false);
  const kebabRef = useRef<HTMLButtonElement>(null);

  const closeMenu = () => {
    setMenuOpened(false);
    kebabRef.current?.focus();
  };

  // Any route change closes the mobile panel (focus returns to kebab
  // only for explicit closes; navigation keeps focus management with
  // the shell route-a11y hook).
  useEffect(() => {
    setMenuOpened(false);
  }, [pathname]);

  const handleNav = (to: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    navigate(to);
  };

  const currentDomain: DomainDef | undefined = DOMAINS.find((d) => d.key === domainKey);

  return (
    <>
      <Group h={56} px="md" justify="space-between" wrap="nowrap" data-testid="topbar">
        {/* Desktop left: wordmark + domain links */}
        <Group gap="lg" wrap="nowrap" visibleFrom="sm">
          <Title order={3}>Recuerdos</Title>
          <Group gap={4} aria-label={t('nav.domains')} wrap="nowrap">
            {DOMAINS.map((domain) => {
              const to = summaryRoute(domain.key);
              const activeDomain = domainKey === domain.key;
              return (
                <a
                  key={domain.key}
                  href={to}
                  data-testid={`domain-link-${domain.key}`}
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

        {/* Mobile left: wordmark + domain switcher dropdown */}
        <Group gap="sm" wrap="nowrap" hiddenFrom="sm">
          <Title order={3}>Recuerdos</Title>
          <Menu shadow="md" width={200} position="bottom-start">
            <Menu.Target>
              <Button
                variant="subtle"
                radius="xl"
                data-testid="mobile-current-domain"
                aria-label={t('nav.domains')}
                leftSection={
                  <span
                    aria-hidden="true"
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      flex: 'none',
                      backgroundColor:
                        domainKey === 'finance'
                          ? 'var(--rz-finance)'
                          : domainKey === 'health'
                            ? 'var(--rz-health)'
                            : 'var(--rz-text-muted)',
                    }}
                  />
                }
                rightSection={<CaretDown size={14} aria-hidden="true" />}
                style={{
                  height: 36,
                  padding: '0 8px',
                  touchAction: 'manipulation',
                  color: 'var(--rz-text)',
                }}
              >
                <Text span size="sm" inherit>
                  {currentDomain ? t(currentDomain.labelKey) : t('nav.settings')}
                </Text>
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              {DOMAINS.map((domain) => (
                <Menu.Item
                  key={domain.key}
                  data-testid={`mobile-domain-switch-${domain.key}`}
                  leftSection={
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
                  }
                  rightSection={
                    domainKey === domain.key ? <Check size={16} aria-hidden="true" /> : undefined
                  }
                  onClick={() => navigate(summaryRoute(domain.key))}
                >
                  {t(domain.labelKey)}
                </Menu.Item>
              ))}
            </Menu.Dropdown>
          </Menu>
        </Group>

        {/* Desktop right: API pill + user menu */}
        <Group gap="sm" wrap="nowrap" visibleFrom="sm">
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
                <Text span data-testid="current-user" inherit>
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

        {/* Mobile right: kebab */}
        <Group hiddenFrom="sm">
          <ActionIcon
            ref={kebabRef}
            variant="subtle"
            size={44}
            aria-label={t('menu.open')}
            aria-haspopup="dialog"
            aria-expanded={menuOpened}
            data-testid="mobile-menu-btn"
            onClick={() => setMenuOpened(true)}
            style={{ color: 'var(--rz-text)' }}
          >
            <DotsThreeVertical size={22} aria-hidden="true" />
          </ActionIcon>
        </Group>
      </Group>

      <Drawer
        opened={menuOpened}
        onClose={closeMenu}
        position="top"
        padding="md"
        closeButtonProps={{ 'aria-label': t('common.close') }}
        title={t('menu.title')}
        aria-label={t('menu.open')}
        data-testid="mobile-menu-panel"
        overlayProps={{ opacity: 0.55 }}
        styles={{ content: { paddingBottom: 'max(16px, env(safe-area-inset-bottom))' } }}
      >
        <Stack gap={4}>
          <Text
            size="xs"
            fw={600}
            c="dimmed"
            mt="sm"
            style={{ textTransform: 'uppercase', letterSpacing: '0.08em' }}
          >
            {t('menu.account')}
          </Text>
          <MenuRow>
            <Text size="sm">{t('account.signedInAs', { name: loginName })}</Text>
          </MenuRow>
          <MenuRow>
            <Text size="sm" style={{ flex: 1 }}>
              {t('menu.apiStatus')}
            </Text>
            <HealthBadge />
          </MenuRow>
          <a
            href="/settings"
            data-testid="mobile-settings-link"
            onClick={handleNav('/settings')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              minHeight: 52,
              padding: '0 8px',
              borderRadius: 8,
              textDecoration: 'none',
              color: 'var(--rz-text)',
            }}
          >
            <Gear size={18} aria-hidden="true" />
            <span>{t('nav.settings')}</span>
          </a>
          <button
            type="button"
            data-testid="mobile-logout-btn"
            onClick={() => {
              setMenuOpened(false);
              onLogoutClick();
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              minHeight: 52,
              padding: '0 8px',
              borderRadius: 8,
              border: 'none',
              background: 'transparent',
              color: 'var(--rz-text)',
              font: 'inherit',
              textAlign: 'left',
              cursor: 'pointer',
              width: '100%',
            }}
          >
            <SignOut size={18} aria-hidden="true" />
            <span>{t('auth.logout')}</span>
          </button>
        </Stack>
      </Drawer>
    </>
  );
}

function MenuRow({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        minHeight: 52,
        padding: '0 8px',
      }}
    >
      {children}
    </div>
  );
}
