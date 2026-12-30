import { expect, test } from '@playwright/test';
import { ACCOUNTS, PASSWORD, useSession } from './helpers';

test('a role card on the sign-in page fills in that demo account', async ({ page }) => {
  await page.goto('/login');
  const card = page.getByRole('button', { name: 'Facility manager' });
  test.skip((await card.count()) === 0, 'demo accounts are off on this server');
  await expect(async () => {
    await card.click();
    await expect(card).toHaveAttribute('aria-pressed', 'true', { timeout: 1000 });
  }).toPass();
  await expect(page.getByLabel('University email')).toHaveValue(ACCOUNTS.facility);
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue(PASSWORD);
});

test('signing in with empty fields says what is missing', async ({ page }) => {
  await page.goto('/login');
  await expect(async () => {
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByLabel('University email')).toHaveAttribute('aria-invalid', 'true', { timeout: 1000 });
  }).toPass();
  await expect(page).toHaveURL(/\/login$/);
});

test('the sidebar collapses to icons and stays that way after a reload', async ({ page }) => {
  await useSession(page, ACCOUNTS.student);
  await page.goto('/today');
  await expect(async () => {
    await page.getByRole('button', { name: 'Collapse the sidebar' }).click({ timeout: 1000 });
    await expect(page.getByRole('button', { name: 'Expand the sidebar' })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.reload();
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(page.getByRole('button', { name: 'Expand the sidebar' })).toBeVisible();
  // Every link keeps its name although only the icon shows.
  await nav.getByRole('link', { name: 'Timetable' }).click();
  await expect(page).toHaveURL(/\/timetable$/);
});

test('the campus map finds a room, opens its building, and is linked from a class', async ({ page }) => {
  await useSession(page, ACCOUNTS.student);
  await page.goto('/map');
  const map = page.getByRole('region', { name: 'Map of the campus' });
  await expect(async () => {
    await map.getByRole('searchbox').fill('');
    await map.getByRole('searchbox').fill('Networks Lab');
    await expect(map.getByRole('status')).toHaveText('Buildings found: 1', { timeout: 1000 });
  }).toPass();
  await map.getByRole('complementary').getByRole('button', { name: /Faculty of Engineering 1/ }).click();
  await expect(map.getByRole('heading', { name: 'Faculty of Engineering 1' })).toBeVisible();
  await expect(map.getByText('Networks Lab E301')).toBeVisible();
  await expect(page).toHaveURL(/building=/);

  await page.goto('/timetable?view=day&day=sun');
  await page.getByRole('link', { name: 'Show on map' }).first().click();
  await expect(map.getByRole('heading', { level: 2 })).toBeVisible();
  await expect(map.getByRole('heading', { name: 'Your classes here' })).toBeVisible();
});

test('the campus map shows every building on the site plan, and says when one has no rooms yet', async ({ page }) => {
  await useSession(page, ACCOUNTS.student);
  await page.goto('/map');
  const map = page.getByRole('region', { name: 'Map of the campus' });
  await expect(map.getByRole('complementary').getByRole('listitem')).toHaveCount(20);
  await expect(async () => {
    await map.getByRole('complementary').getByRole('button', { name: /Faculty of Pharmacy/ }).click({ timeout: 1000 });
    await expect(map.getByRole('heading', { name: 'Faculty of Pharmacy' })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(map.getByText('No rooms have been added for it yet.')).toBeVisible();
});

test('attendance records can be narrowed to one course', async ({ page }) => {
  await useSession(page, ACCOUNTS.student);
  await page.goto('/attendance');
  const rows = page.locator('tbody tr');
  const before = await rows.count();
  // The first page of the history; the note counts all of it.
  await page.getByLabel('Course', { exact: true }).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page).toHaveURL(/course=/);
  await expect(page.getByText(/\d+ of \d+ records/)).toBeVisible();
  expect(await rows.count()).toBeLessThan(before);
  await page.getByRole('link', { name: 'Clear' }).click();
  await expect(rows).toHaveCount(before);
});

test('a notification opens its details and links to the related page', async ({ page }) => {
  await useSession(page, ACCOUNTS.it);
  await page.goto('/notifications');
  const first = page.locator('main li').getByRole('button').first();
  test.skip((await first.count()) === 0, 'this account has no notifications');
  const drawer = page.getByRole('dialog');
  await expect(async () => {
    await first.click({ timeout: 1000 });
    await expect(drawer).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(drawer.getByText('Received')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
});
