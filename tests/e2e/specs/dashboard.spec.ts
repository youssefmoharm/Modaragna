import { expect, test } from '@playwright/test';
import { ACCOUNTS, useSession } from './helpers';

test('the administrator filters the operations dashboard, and figures follow the filter', async ({ page }) => {
  await useSession(page, ACCOUNTS.administrator);
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Campus operations', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Rooms right now' })).toBeVisible();
  await page.locator('summary', { hasText: 'Filters' }).click();
  await page.getByLabel('Room type').selectOption('laboratory');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page).toHaveURL(/roomKind=laboratory/);
  // Only laboratories are left, so the classroom count is zero.
  await expect(page.getByRole('table').filter({ hasText: 'Networks Lab E301' }).first()).toBeVisible();
  const res = await page.request.get('/api/timetable/dashboard?roomKind=laboratory');
  const d = await res.json();
  expect(d.campus.classrooms).toBe(0);
  expect(d.campus.laboratories).toBeGreaterThan(0);
  await page.getByRole('link', { name: 'Clear filters' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

test('instructors get their own overview and cannot read the operations dashboard', async ({ page }) => {
  await useSession(page, ACCOUNTS.instructor);
  await page.goto('/overview');
  await expect(page.getByRole('heading', { name: 'My overview', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();
  expect((await page.request.get('/api/timetable/dashboard')).status()).toBe(403);
});

test('the IT dashboard opens on system health and can switch to campus operations', async ({ page }) => {
  await useSession(page, ACCOUNTS.it);
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Campus operations', level: 1 })).toHaveCount(0);
  await page.getByRole('main').getByRole('link', { name: 'Campus operations' }).first().click();
  await expect(page).toHaveURL(/view=campus/);
  await expect(page.getByRole('heading', { name: 'Campus operations', level: 1 })).toBeVisible();
});
