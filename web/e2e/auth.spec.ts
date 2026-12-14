import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * M6 authentication/household browser evidence. Runs against the Go
 * binary serving the production build with a REAL database provisioned
 * by the documented CLI bootstrap (`recuerdos admin bootstrap`, see
 * e2e/run-auth-e2e.sh) — no test-only accounts are seeded over HTTP.
 * Owner credentials below are the ones that runner bootstraps.
 */

const OWNER = 'owner1';
const OWNER_PW = 'owner-password-123';
const MEMBER = 'member1';
const MEMBER_PW = 'member-password-123';

async function logoutUI(page: Page) {
  await page.getByTestId('user-menu-btn').click();
  await page.getByTestId('user-menu-logout').click();
  await expect(page.getByTestId('login-screen')).toBeVisible({ timeout: 15_000 });
}

/** Household management lives in the Settings tab (since the
 * household-card move); navigate there and assert it rendered.
 * Idempotent since the router (task 02): after a reload on
 * `/settings` the gear would toggle away, so only click it when the
 * panel is not already open. */
async function openSettings(page: Page) {
  // Wait for the authenticated header (route settled), then only
  // toggle via the gear when not already on /settings.
  await expect(page.getByTestId('user-menu-btn')).toBeVisible({ timeout: 15_000 });
  if (!(await page.getByTestId('household-panel').isVisible().catch(() => false))) {
    await page.getByTestId('user-menu-btn').click();
    await page.getByTestId('user-menu-settings').click();
  }
  await expect(page.getByTestId('household-panel')).toBeVisible({ timeout: 15_000 });
}

async function extractToken(page: Page, testId: string): Promise<string> {
  const text = (await page.getByTestId(testId).innerText()) ?? '';
  const match = text.match(/[A-Za-z0-9_-]{43}/);
  expect(match, `token not found in: ${text}`).toBeTruthy();
  return match![0];
}

test('full flow: CLI-bootstrapped owner invites member, revokes, sessions die', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  // 1–2. Owner login via UI; wrong password is generic first.
  await page.goto('/');
  await expect(page.getByTestId('login-screen')).toBeVisible();
  await expect(page.getByTestId('poc-panel')).toHaveCount(0);
  await page.getByTestId('login-name').fill(OWNER);
  await page.getByTestId('login-password').fill('wrong-password-123');
  await page.getByTestId('login-btn').click();
  await expect(page.getByTestId('login-error')).toContainText('Invalid login identifier or password');

  await page.getByTestId('login-password').fill(OWNER_PW);
  await page.getByTestId('login-btn').click();
  await openSettings(page);
  await expect(page.getByTestId('current-user')).toContainText(OWNER);

  // Session cookie is HttpOnly + SameSite=Lax (name in test env).
  const cookies = await page.context().cookies();
  const sessionCookie = cookies.find((c) => c.name.includes('recuerdos_session'));
  expect(sessionCookie, 'session cookie present').toBeTruthy();
  expect(sessionCookie!.httpOnly).toBe(true);
  expect(sessionCookie!.sameSite).toBe('Lax');

  // 3. Session restoration after reload.
  await page.reload();
  await openSettings(page);
  await expect(page.getByTestId('current-user')).toContainText(OWNER);

  // 4. Owner creates an invitation; raw token shown once in the UI.
  await page.getByTestId('create-invite-btn').click();
  await expect(page.getByTestId('created-invite-token')).toBeVisible();
  const inviteToken = await extractToken(page, 'created-invite-token');

  // 5–6. Second user (fresh browser context) accepts and lands logged in.
  const memberContext: BrowserContext = await browser.newContext();
  const memberPage = await memberContext.newPage();
  await memberPage.goto(`/?invite=${inviteToken}`);
  await expect(memberPage.getByTestId('invite-screen')).toBeVisible();
  await memberPage.getByTestId('invite-login').fill(MEMBER);
  await memberPage.getByTestId('invite-password').fill(MEMBER_PW);
  await memberPage.getByTestId('invite-accept-btn').click();
  await openSettings(memberPage);
  await expect(memberPage.getByTestId('members-list')).toContainText(OWNER);
  await expect(memberPage.getByTestId('members-list')).toContainText(MEMBER);

  // 8 (member side). Member cannot create invitations — UI hides it and
  // the API refuses even with a valid CSRF token.
  await expect(memberPage.getByTestId('create-invite-btn')).toHaveCount(0);
  await expect(memberPage.getByTestId('member-note')).toBeVisible();
  const memberApiStatus = await memberPage.evaluate(async () => {
    const csrfRes = await fetch('/api/v1/auth/csrf');
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    const res = await fetch('/api/v1/household/invitations', {
      method: 'POST',
      headers: { 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' },
      body: '{}',
    });
    return res.status;
  });
  expect(memberApiStatus).toBe(403);

  // 7. Owner sees both members (after reload — the owner tab fetched
  // its member list before the invite was accepted in the other context).
  await page.reload();
  await openSettings(page);
  await expect(page.getByTestId('members-list')).toContainText(MEMBER);

  // 9–10. Owner revokes the member; member's old session dies immediately.
  await page.getByTestId(`revoke-member-btn-${MEMBER}`).click();
  await expect(page.getByTestId('members-list')).toContainText('revoked', { timeout: 15_000 });
  const meStatus = await memberPage.evaluate(async () => {
    const res = await fetch('/api/v1/me');
    return res.status;
  });
  expect(meStatus).toBe(401);
  await memberPage.goto('/');
  await expect(memberPage.getByTestId('login-screen')).toBeVisible({ timeout: 15_000 });
  await memberContext.close();

  // 11. Logout invalidates the owner's session.
  await logoutUI(page);
  const afterLogout = await page.evaluate(async () => {
    const res = await fetch('/api/v1/me');
    return res.status;
  });
  expect(afterLogout).toBe(401);

  // 12. A fresh browser context exposes no previous principal's data.
  const freshContext: BrowserContext = await browser.newContext();
  const freshPage = await freshContext.newPage();
  await freshPage.goto('/');
  await expect(freshPage.getByTestId('login-screen')).toBeVisible();
  await expect(freshPage.getByTestId('household-panel')).toHaveCount(0);
  await expect(freshPage.getByTestId('current-user')).toHaveCount(0);
  await freshContext.close();
});

test('invalid invitation shows clear feedback', async ({ page }) => {
  await page.goto('/?invite=not-a-real-token');
  await expect(page.getByTestId('invite-screen')).toBeVisible();
  await page.getByTestId('invite-login').fill('member1');
  await page.getByTestId('invite-password').fill(MEMBER_PW);
  await page.getByTestId('invite-accept-btn').click();
  await expect(page.getByTestId('invite-error')).toContainText('invalid or has expired');
});

test('mobile kebab: opens panel and navigates to global settings', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByTestId('login-screen')).toBeVisible();
  await page.getByTestId('login-name').fill(OWNER);
  await page.getByTestId('login-password').fill(OWNER_PW);
  await page.getByTestId('login-btn').click();
  await expect(page.getByTestId('mobile-menu-btn')).toBeVisible();
  await expect(page.getByTestId('mobile-current-domain')).toContainText('Finance');
  // Bottom tab bar + interim FAB on finance summary (task 08;
  // the FAB opens the Add sheet from task 12).
  await expect(page.getByTestId('mobile-tab-bar')).toBeVisible();
  await expect(page.getByTestId('mobile-tab-finance-summary')).toHaveAttribute('aria-current', 'page');
  await page.getByTestId('primary-action-btn').click();
  await expect(page.getByRole('dialog', { name: 'Add transaction' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByTestId('mobile-tab-finance-transactions').click();
  await expect(page).toHaveURL(/\/finance\/transactions$/);
  await page.getByTestId('mobile-tab-finance-accounts').click();
  await expect(page).toHaveURL(/\/finance\/accounts$/);
  await page.getByTestId('mobile-tab-finance-summary').click();
  await expect(page).toHaveURL(/\/finance\/summary$/);
  // Domain switching lives on the topbar dropdown, not the kebab.
  await page.getByTestId('mobile-current-domain').click();
  await expect(page.getByTestId('mobile-domain-switch-health')).toBeVisible();
  await page.getByTestId('mobile-domain-switch-health').click();
  await expect(page).toHaveURL(/\/health\/summary$/);
  await expect(page.getByTestId('mobile-tab-health-trends')).toBeVisible();
  await expect(page.getByTestId('mobile-current-domain')).toContainText('Health');
  await page.getByTestId('mobile-menu-btn').click();
  await expect(page.getByTestId('mobile-settings-link')).toBeVisible();
  await page.getByTestId('mobile-settings-link').click();
  await expect(page.getByTestId('household-panel')).toBeVisible();
  await expect(page).toHaveURL(/\/settings$/);
  // Kebab (not the desktop user menu) is the mobile entry point.
  await expect(page.getByTestId('user-menu-btn')).toBeHidden();
});

test('X-Poc-Principal grants no identity in the auth deployment', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('login-screen')).toBeVisible();
  const status = await page.evaluate(async () => {
    const res = await fetch('/api/v1/me', { headers: { 'X-Poc-Principal': 'alice' } });
    return res.status;
  });
  expect(status).toBe(401);
});
