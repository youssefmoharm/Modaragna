import { expect, test } from '@playwright/test';
import { ACCOUNTS, useSession } from './helpers';

test('the administrator sees room forecasts with their method, and room use from real headcounts', async ({ page }) => {
  await useSession(page, ACCOUNTS.administrator);
  await page.goto('/rooms');
  await expect(page.getByRole('heading', { name: 'Room use and forecast', level: 1 })).toBeVisible();
  await expect(page.getByText(/How the forecast works: each weekly class is expected to draw the average of its last 4 meetings/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Expected shortages and tight rooms' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Laboratory demand' })).toBeVisible();
  await page.getByRole('link', { name: 'Past 4 weeks' }).click();
  const table = page.getByRole('table');
  await expect(table.getByRole('columnheader', { name: 'Seats filled' })).toBeVisible();
  // The seeded attendance history gives the networks lab real headcounts.
  await expect(table.getByRole('row').filter({ hasText: 'Networks Lab E301' }).getByText(/%$/).first()).toBeVisible();
});

test('room forecasts are refused to teaching staff, also when the service is called directly', async ({ page }) => {
  await useSession(page, ACCOUNTS.instructor);
  await page.goto('/teaching');
  expect((await page.request.get('/api/timetable/insights/forecast')).status()).toBe(403);
  expect((await page.request.get('/api/timetable/insights/rooms')).status()).toBe(403);
});
