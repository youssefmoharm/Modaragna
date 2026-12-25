import { expect, test } from '@playwright/test';
import { ACCOUNTS, useSession } from './helpers';

test('on a phone the navigation folds into a menu and pages do not scroll sideways', async ({ page }) => {
  await useSession(page, ACCOUNTS.student);
  for (const p of ['/today', '/timetable', '/lectures', '/attendance/scan']) {
    await page.goto(p);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${p} scrolls sideways`).toBeLessThanOrEqual(1);
  }
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Lectures' })).toBeVisible();
});

test('on a phone the main screens are one tap away at the bottom of the page', async ({ page }) => {
  await useSession(page, ACCOUNTS.student);
  await page.goto('/today');
  await page.getByRole('navigation', { name: 'Main screens' }).getByRole('link', { name: 'Lectures' }).click();
  await expect(page).toHaveURL(/\/lectures$/);
});

test('on a phone an administrator can read wide tables without the page scrolling sideways', async ({ page }) => {
  await useSession(page, ACCOUNTS.administrator);
  for (const p of ['/twin', '/requests', '/users', '/campus']) {
    await page.goto(p);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${p} scrolls sideways`).toBeLessThanOrEqual(1);
  }
});
