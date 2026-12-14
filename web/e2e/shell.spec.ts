import { expect, test, type Page } from '@playwright/test';

/**
 * Shell regression evidence (iOS standalone safe-area fix):
 * - Desktop (>=sm): no mobile tab bar / FAB; the inline header
 *   creation buttons are the affordance and stay visible.
 * - Mobile (390px): tab bar + FAB visible; the three inline header
 *   buttons that duplicate the FAB's action are hidden; the Summary
 *   new-account action (different action), the contextual empty-state
 *   action, and Finance Settings actions remain available.
 * - Geometry: exactly one safe-area compensation. Chromium
 *   automation resolves env(safe-area-inset-bottom) to 0 and CDP
 *   device-metrics safeArea overrides do not synthesize a non-zero
 *   inset in this stack (verified empirically), so the non-zero
 *   iPhone geometry itself is covered by the physical checklist.
 *   What is pinned here at any inset: the Mantine footer-height
 *   variable contains no env() (Mantine adds the inset itself),
 *   the tab-bar Group carries no inline inset padding, footer and
 *   tab bar share one background, and the FAB sits 16px above the
 *   tab bar.
 */

const OWNER = 'owner1';
const OWNER_PW = 'owner-password-123';

async function loginUI(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('login-screen')).toBeVisible();
  await page.getByTestId('login-name').fill(OWNER);
  await page.getByTestId('login-password').fill(OWNER_PW);
  await page.getByTestId('login-btn').click();
  await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
}

test('shell: desktop affordances, mobile FAB-only creation, single-inset geometry', async ({
  page,
}) => {
  test.setTimeout(180_000);

  await test.step('desktop: inline creation buttons visible, tab bar and FAB hidden', async () => {
    await loginUI(page);
    await expect(page.getByTestId('mobile-tab-bar')).toBeHidden();
    await expect(page.getByTestId('primary-action-btn')).toBeHidden();
    await expect(page.getByTestId('summary-add-transaction-btn')).toBeVisible();

    await page.getByTestId('domain-nav-finance-transactions').click();
    await expect(page.getByTestId('txn-add-btn')).toBeVisible();

    await page.getByTestId('domain-nav-finance-accounts').click();
    await expect(page.getByTestId('new-account-btn')).toBeVisible();
  });

  await test.step('mobile: FAB replaces inline buttons, distinct/contextual actions remain', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('mobile-tab-finance-summary').click();
    await expect(page.getByTestId('summary-total')).toBeVisible({ timeout: 15_000 });

    await expect(page.getByTestId('mobile-tab-bar')).toBeVisible();
    await expect(page.getByTestId('primary-action-btn')).toBeVisible();
    await expect(page.getByTestId('summary-add-transaction-btn')).toBeHidden();
    // Distinct action (account sheet), not the Summary FAB's transaction sheet.
    await expect(page.getByTestId('summary-new-account-btn')).toBeVisible();

    await page.getByTestId('mobile-tab-finance-transactions').click();
    await expect(page.getByTestId('primary-action-btn')).toBeVisible();
    await expect(page.getByTestId('txn-add-btn')).toBeHidden();
    // Contextual empty-state action is preserved on mobile.
    await expect(page.getByTestId('transactions-empty')).toBeVisible();
    await expect(
      page.getByTestId('transactions-empty').getByRole('button', { name: 'Add transaction' }),
    ).toBeVisible();

    await page.getByTestId('mobile-tab-finance-accounts').click();
    await expect(page.getByTestId('primary-action-btn')).toBeVisible();
    await expect(page.getByTestId('new-account-btn')).toBeHidden();

    // Finance Settings has no FAB: its actions stay available on mobile.
    await page.getByTestId('mobile-tab-finance-settings').click();
    await expect(page.getByTestId('finance-panel')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByLabel('New category')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add category' })).toBeVisible();
  });

  await test.step('geometry: one inset compensation, 68px content, FAB 16px above tab bar', async () => {
    await page.getByTestId('mobile-tab-finance-summary').click();
    await expect(page.getByTestId('summary-total')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('primary-action-btn')).toBeVisible();

    const geo = await page.evaluate(() => {
      const tab = document.querySelector('[data-testid="mobile-tab-bar"]') as HTMLElement | null;
      const footer = document.querySelector('footer');
      const fab = document.querySelector('[data-testid="primary-action-btn"]');
      if (!tab || !footer || !fab) return null;
      const tabRect = tab.getBoundingClientRect();
      const footerRect = footer.getBoundingClientRect();
      const fabRect = fab.getBoundingClientRect();
      const item = tab.querySelector('a');
      const itemRect = item ? item.getBoundingClientRect() : null;
      const rootStyle = getComputedStyle(document.documentElement);
      return {
        footerHeightVar: rootStyle.getPropertyValue('--app-shell-footer-height'),
        tabInlinePaddingBottom: tab.style.paddingBottom,
        tabHeight: Math.round(tabRect.height),
        tabItemHeight: itemRect ? Math.round(itemRect.height) : null,
        footerHeight: Math.round(footerRect.height),
        footerBottomGap: Math.round(innerHeight - footerRect.bottom),
        fabGapAboveFooter: Math.round(footerRect.top - fabRect.bottom),
        footerBg: getComputedStyle(footer).backgroundColor,
        tabBg: getComputedStyle(tab).backgroundColor,
      };
    });
    expect(geo).toBeTruthy();
    // Mantine owns the inset: the configured height must not embed env().
    expect(geo!.footerHeightVar).not.toContain('env(');
    // The inner tab bar must not add its own inset padding.
    expect(geo!.tabInlinePaddingBottom).toBe('');
    // Footer total is the plain configured 68px at inset 0 (on iOS
    // standalone Mantine makes it 68px + one inset, total). The inner
    // Group fills the footer content box (67px: minus the footer's
    // 1px top border) and each tab item keeps its full 68px height.
    expect(geo!.footerHeight).toBe(68);
    expect(geo!.tabHeight).toBe(67);
    expect(geo!.tabItemHeight).toBe(68);
    expect(geo!.footerBottomGap).toBe(0);
    // FAB bottom sits 16px above the footer top edge at any inset.
    expect(geo!.fabGapAboveFooter).toBe(16);
    // The reserved inset strip paints the tab-bar colour, not body's.
    expect(geo!.footerBg).toBe(geo!.tabBg);
  });

  await test.step('health on mobile uses the same shell', async () => {
    await page.goto('/health/summary');
    await expect(page.getByTestId('mobile-tab-bar')).toBeVisible();
    await expect(page.getByTestId('mobile-tab-health-summary')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible({ timeout: 15_000 });
  });
});
