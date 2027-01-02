import { t, type CopyKey } from '../copy/en';
import {
  DOMAINS,
  GLOBAL_SECTION,
  domainByKey,
  summaryRoute,
  type DomainKey,
} from './registry';
import { AppLink } from './router';

function sectionsLabelKey(domainKey: DomainKey): CopyKey {
  return domainKey === 'finance'
    ? 'nav.financeSections'
    : domainKey === 'training'
      ? 'nav.trainingSections'
      : 'nav.healthSections';
}

/**
 * Desktop shell (≥sm): the persistent ledger sidebar. The brand mark
 * sits above a three-way domain switch and the active domain's
 * section links; global settings and the truthful API status live at
 * the foot. Mobile never renders this navigation — the bottom tab bar,
 * topbar domain menu and kebab cover the same routes.
 */
export function Sidebar({ domainKey }: { domainKey: DomainKey | 'global' }) {
  const activeDomain = domainKey === 'global' ? undefined : domainByKey(domainKey);
  const GlobalIcon = GLOBAL_SECTION.icon;

  return (
    <aside className="rz-sidebar" data-testid="sidebar">
      <AppLink to="/" className="rz-brand">
        <span className="rz-brand-mark" aria-hidden="true">
          R
        </span>
        <span>
          <span className="rz-brand-name">Recuerdos</span>
          <span className="rz-brand-tag">{t('shell.tagline')}</span>
        </span>
      </AppLink>

      <div>
        <div className="rz-sidebar-heading">{t('nav.domains')}</div>
        <nav className="rz-domain-switch" aria-label={t('nav.domains')}>
          {DOMAINS.map((domain) => {
            const Icon = domain.icon;
            const active = domainKey === domain.key;
            return (
              <AppLink
                key={domain.key}
                to={summaryRoute(domain.key)}
                className="rz-domain-link"
                data-testid={`domain-link-${domain.key}`}
                data-domain-key={domain.key}
                data-active={active ? 'true' : 'false'}
              >
                <Icon size={20} aria-hidden="true" />
                <span>{t(domain.labelKey)}</span>
              </AppLink>
            );
          })}
        </nav>
      </div>

      {activeDomain && (
        <div>
          <div className="rz-sidebar-heading">{t(activeDomain.labelKey)}</div>
          <nav
            className="rz-sidebar-nav"
            aria-label={t(sectionsLabelKey(activeDomain.key))}
          >
            {activeDomain.sections.map((section) => {
              const Icon = section.icon;
              return (
                <AppLink
                  key={section.key}
                  to={section.route}
                  className="rz-nav-row"
                  data-testid={`domain-nav-${activeDomain.key}-${section.key}`}
                >
                  <Icon size={19} aria-hidden="true" />
                  <span>{t(section.labelKey)}</span>
                </AppLink>
              );
            })}
          </nav>
        </div>
      )}

      <div className="rz-sidebar-rule" />
      <nav className="rz-sidebar-nav" aria-label={t('nav.settings')}>
        <AppLink
          to={GLOBAL_SECTION.route}
          className="rz-nav-row"
          data-testid="sidebar-settings"
        >
          <GlobalIcon size={19} aria-hidden="true" />
          <span>{t(GLOBAL_SECTION.labelKey)}</span>
        </AppLink>
      </nav>
      {/* The API status lives in the topbar only (one pill, not two);
          the rail's foot is left free for the chat FAB. */}
    </aside>
  );
}
