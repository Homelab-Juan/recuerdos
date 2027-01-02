import {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from 'react';
import {
  ActionIcon,
  Avatar,
  Button,
  Drawer,
  Group,
  Menu,
  Stack,
  Text,
} from '@mantine/core';
import { CaretDown, Check, DotsThreeVertical, Gear, SignOut } from '@phosphor-icons/react';
import { t } from '../copy/en';
import {
  DOMAINS,
  GLOBAL_SETTINGS_ROUTE,
  domainByKey,
  summaryRoute,
  type DomainKey,
} from './registry';
import { AppLink, useRoute } from './router';
import { HealthBadge } from './HealthBadge';

function domainColor(key: DomainKey): string {
  return key === 'finance'
    ? 'var(--rz-finance)'
    : key === 'health'
      ? 'var(--rz-health)'
      : 'var(--rz-training)';
}

/** Menu item that renders a real <button> (Mantine's Menu.Item applies
 *  the menu row styles and keyboard handling; this component adds the
 *  native button element and an activation callback). */
const MenuActionButton = forwardRef<
  HTMLButtonElement,
  ComponentPropsWithoutRef<'button'> & { onActivate?: () => void }
>(function MenuActionButton({ onActivate, onClick, style, children, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      {...rest}
      style={{
        background: 'transparent',
        border: 'none',
        width: '100%',
        cursor: 'pointer',
        ...style,
      }}
      onClick={(event) => {
        onActivate?.();
        onClick?.(event);
      }}
    >
      {children}
    </button>
  );
});

/**
 * Two topbars, one identity.
 *
 * Desktop (≥sm) gets a slim workspace header: household name and
 * section crumb on the left, truthful API status and the account menu
 * on the right. Navigation lives in the persistent sidebar.
 *
 * Mobile (<sm) gets an iOS-portable header: serif wordmark, a domain
 * switcher showing the current domain, and a kebab that opens the
 * account sheet. Domain links keep no aria-current — the sidebar tabs
 * and mobile tab bar own the current section.
 */
export function Topbar({
  loginName,
  householdName,
  domainKey,
  onLogoutClick,
}: {
  loginName: string;
  householdName?: string;
  domainKey: DomainKey | 'global';
  onLogoutClick: () => void;
}) {
  const { pathname } = useRoute();
  const [menuOpened, setMenuOpened] = useState(false);
  const [userMenuOpened, setUserMenuOpened] = useState(false);
  const kebabRef = useRef<HTMLButtonElement>(null);

  const closeMenu = () => {
    setMenuOpened(false);
    kebabRef.current?.focus();
  };

  // Any route change closes the mobile sheet and user menu (focus
  // returns to the kebab only for explicit closes; navigation keeps
  // focus management with the shell route-a11y hook).
  useEffect(() => {
    setMenuOpened(false);
    setUserMenuOpened(false);
  }, [pathname]);

  const currentDomain = domainKey === 'global' ? undefined : domainByKey(domainKey);
  const currentSection = currentDomain?.sections.find((section) => section.route === pathname);
  const crumb = currentDomain
    ? `${t(currentDomain.labelKey)} / ${t(currentSection?.labelKey ?? currentDomain.sections[0].labelKey)}`
    : t('nav.settings');
  const CurrentDomainIcon = currentDomain?.icon;

  return (
    <>
      <div data-testid="topbar" style={{ height: '100%' }}>
        {/* Desktop: household context left, API status + account right */}
        <Group
          h="100%"
          px="md"
          justify="space-between"
          wrap="nowrap"
          visibleFrom="sm"
        >
          <div className="rz-topbar-context">
            {householdName ? (
              <span className="rz-topbar-household">{householdName}</span>
            ) : null}
            <span className="rz-topbar-crumb">{crumb}</span>
          </div>
          <Group gap="sm" wrap="nowrap">
            <HealthBadge />
            <Menu
              opened={userMenuOpened}
              onChange={setUserMenuOpened}
              shadow="md"
              width={220}
              position="bottom-end"
            >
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
                  component={AppLink}
                  to={GLOBAL_SETTINGS_ROUTE}
                  leftSection={<Gear size={16} aria-hidden="true" />}
                  data-testid="user-menu-settings"
                >
                  {t('nav.settings')}
                </Menu.Item>
                <Menu.Item
                  component={MenuActionButton}
                  leftSection={<SignOut size={16} aria-hidden="true" />}
                  data-testid="user-menu-logout"
                  onActivate={() => {
                    setUserMenuOpened(false);
                    onLogoutClick();
                  }}
                >
                  {t('auth.logout')}
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
        </Group>

        {/* Mobile: wordmark, domain switcher, kebab */}
        <Group h="100%" px="md" justify="space-between" wrap="nowrap" hiddenFrom="sm">
          <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
            <AppLink to="/" className="rz-mobile-brand">
              Recuerdos
            </AppLink>
            <Menu shadow="md" width={208} position="bottom-start">
              <Menu.Target>
                <Button
                  variant="subtle"
                  radius="xl"
                  data-testid="mobile-current-domain"
                  aria-label={t('nav.domains')}
                  aria-haspopup="menu"
                  leftSection={
                    CurrentDomainIcon ? (
                      <CurrentDomainIcon
                        size={18}
                        aria-hidden="true"
                        style={{ color: domainColor(domainKey as DomainKey) }}
                      />
                    ) : (
                      <Gear size={18} aria-hidden="true" />
                    )
                  }
                  rightSection={<CaretDown size={14} aria-hidden="true" />}
                  style={{
                    height: 36,
                    padding: '0 8px',
                    touchAction: 'manipulation',
                    color: 'var(--rz-text)',
                  }}
                >
                  <Text span size="sm" inherit fw={600}>
                    {currentDomain ? t(currentDomain.labelKey) : t('nav.settings')}
                  </Text>
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                {DOMAINS.map((domain) => {
                  const Icon = domain.icon;
                  const active = domainKey === domain.key;
                  return (
                    <Menu.Item
                      key={domain.key}
                      component={AppLink}
                      to={summaryRoute(domain.key)}
                      data-testid={`mobile-domain-switch-${domain.key}`}
                      leftSection={
                        <Icon
                          size={18}
                          aria-hidden="true"
                          style={{ color: domainColor(domain.key) }}
                        />
                      }
                      rightSection={
                        active ? <Check size={16} aria-hidden="true" /> : undefined
                      }
                      style={active ? { fontWeight: 600 } : undefined}
                    >
                      {t(domain.labelKey)}
                    </Menu.Item>
                  );
                })}
              </Menu.Dropdown>
            </Menu>
          </Group>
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
      </div>

      <Drawer
        opened={menuOpened}
        onClose={closeMenu}
        position="bottom"
        padding="md"
        closeButtonProps={{ 'aria-label': t('common.close') }}
        title={t('menu.title')}
        aria-label={t('menu.open')}
        data-testid="mobile-menu-panel"
        overlayProps={{ opacity: 0.55 }}
        styles={{ content: { paddingBottom: 'max(16px, env(safe-area-inset-bottom))' } }}
      >
        <Stack gap={2}>
          <Text className="rz-menu-heading">{t('menu.account')}</Text>
          <MenuRow>
            <Text size="sm">{t('account.signedInAs', { name: loginName })}</Text>
          </MenuRow>
          <MenuRow>
            <Text size="sm" style={{ flex: 1 }}>
              {t('menu.apiStatus')}
            </Text>
            <HealthBadge />
          </MenuRow>
          <AppLink
            to={GLOBAL_SETTINGS_ROUTE}
            data-testid="mobile-settings-link"
            className="rz-menu-link"
          >
            <Gear size={18} aria-hidden="true" />
            <span>{t('nav.settings')}</span>
          </AppLink>
          <button
            type="button"
            data-testid="mobile-logout-btn"
            className="rz-menu-link"
            onClick={() => {
              setMenuOpened(false);
              onLogoutClick();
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
  return <div className="rz-menu-row">{children}</div>;
}
