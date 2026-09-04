import { test, expect } from '@playwright/test';

test('Recuerdos loads', async ({ page }) => {
  await page.goto('/');

  await expect(page).toHaveTitle(/Recuerdos/i);
});
