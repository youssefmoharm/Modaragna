import { expect, test } from '@playwright/test';
import { ACCOUNTS, signIn, useSession } from './helpers';

test('IT can read accounts but not create one, and the attempt is refused and audited', async ({ page }) => {
  await useSession(page, ACCOUNTS.it);
  await page.goto('/users');
  await expect(page.getByRole('heading', { name: 'Users' })).toBeVisible();
  // The screen offers no way to create an account...
  await expect(page.getByRole('button', { name: 'New user' })).toHaveCount(0);
  // ...and calling the service directly is refused, not just hidden.
  const res = await page.request.post('/api/users/users', { data: { email: `nope.${Date.now()}@modaragna.edu`, fullName: 'No Pe', role: 'administrator' } });
  expect(res.status()).toBe(403);
  await expect
    .poll(async () => {
      await page.goto('/audit?result=denied');
      return page.locator('tbody tr').first().textContent();
    })
    .toContain('it@modaragna.edu');
});

test('a teaching assistant sees only the classes they assist and no admin screens', async ({ page }) => {
  await signIn(page, ACCOUNTS.ta);
  await expect(page).toHaveURL(/\/overview$/);
  await page.goto('/timetable');
  await expect(page.locator('main').getByRole('button', { name: /CSE471/ }).first()).toBeVisible();
  await expect(page.getByText('CSE331')).toHaveCount(0);
  await page.goto('/users');
  await expect(page).not.toHaveURL(/\/users/);
  expect((await page.request.get('/api/users/users')).status()).toBe(403);
});

test('the administrator adds a department and sees restricted and unavailable rooms', async ({ page }) => {
  await useSession(page, ACCOUNTS.administrator);
  await page.goto('/departments');
  const code = `E${String(Date.now()).slice(-5)}`;
  await page.getByRole('button', { name: 'Add department' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Code').fill(code);
  await dialog.getByLabel('Name', { exact: true }).fill('End to end studies');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: code, exact: true })).toBeVisible();
  // A department in use cannot be deleted; this new one can.
  await page.getByRole('row', { name: new RegExp(code) }).getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('cell', { name: code, exact: true })).toHaveCount(0);

  await page.goto('/campus');
  await page.getByRole('link', { name: /Faculty of Engineering 1/ }).click();
  await expect(page.getByRole('row', { name: /Networks Lab E301/ })).toContainText('Restricted');
  await page.getByRole('link', { name: /Central Library/ }).click();
  await expect(page.getByRole('row', { name: /Seminar Room L301/ })).toContainText('Air conditioning repair');
});
