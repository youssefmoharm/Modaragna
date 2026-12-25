import { expect, test } from '@playwright/test';
import { ACCOUNTS, useSession } from './helpers';

test('a teaching assistant is refused a restricted lab, IT gets the incident and resolves it', async ({ browser }) => {
  const ta = await browser.newPage();
  await useSession(ta, ACCOUNTS.ta);
  await ta.goto('/lab-access');
  await expect(ta.getByText(/No door hardware is connected/).first()).toBeVisible();
  // The demo grants this TA the networks lab; the computing lab belongs to another department.
  const own = ta.getByRole('article', { name: /Networks Lab E301/ });
  await expect(own.getByText(/You have access until/)).toBeVisible();
  const other = ta.getByRole('article', { name: /Computing Lab S210/ });
  await other.getByRole('button', { name: 'Simulate entry' }).click();
  await expect(other.getByText(/^Refused: .*IT was alerted\./)).toBeVisible();

  const it = await browser.newPage();
  await useSession(it, ACCOUNTS.it);
  await it.goto('/incidents');
  const row = it.getByRole('row').filter({ hasText: 'Eng. Mohamed Reda' }).filter({ hasText: 'Computing Lab S210' }).first();
  await row.getByRole('button', { name: /Open incident/ }).click();
  const detail = it.getByRole('dialog');
  await expect(detail.getByText(/Self-check \(simulated\)/).first()).toBeVisible();
  const ack = detail.getByRole('button', { name: 'Acknowledge' });
  if (await ack.isVisible()) {
    await ack.click();
    await expect(detail.getByText('Saved.')).toBeVisible();
  }
  await detail.getByLabel('Resolution').fill('Confirmed with the TA: wrong lab on the timetable. No misuse.');
  await detail.getByRole('button', { name: 'Resolve' }).click();
  await expect(detail.getByText('Confirmed with the TA: wrong lab on the timetable. No misuse.').first()).toBeVisible();
});

test('the administrator grants temporary lab access and can revoke it', async ({ page }) => {
  await useSession(page, ACCOUNTS.administrator);
  await page.goto('/lab-access');
  await page.getByRole('button', { name: 'Grant access' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('Laboratory').selectOption({ label: 'ENG · Networks Lab E301' });
  await dlg.getByLabel('Person').selectOption({ label: 'Aya Tarek · Teaching assistant' });
  await dlg.getByLabel('Reason for access').fill('Covering the networking lab sessions this week.');
  await dlg.getByLabel(/Ends on/).fill(new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10));
  await dlg.getByRole('button', { name: 'Grant access' }).click();
  await expect(dlg.getByText('Access granted.')).toBeVisible();
  await page.keyboard.press('Escape');
  const row = page.getByRole('row').filter({ hasText: 'Covering the networking lab sessions this week.' }).filter({ hasText: 'Active' }).first();
  await row.getByRole('button', { name: /Revoke/ }).click();
  await page.getByRole('dialog').getByLabel('Reason for revoking').fill('Sessions moved back to the CSE lab.');
  await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Sessions moved back to the CSE lab.' }).first()).toBeVisible();
});

test('lab access permissions hold when the services are called directly', async ({ page }) => {
  await useSession(page, ACCOUNTS.instructor);
  await page.goto('/lab-access');
  const { items } = await (await page.request.get('/api/campus/lab-access/labs')).json();
  const lab = items[0].id;
  // Only IT can simulate for someone else; only the administrator grants or sees the log.
  expect((await page.request.post('/api/campus/lab-access/simulate', { data: { userId: '00000000-0000-4000-8000-000000000001', spaceId: lab } })).status()).toBe(403);
  expect((await page.request.post('/api/campus/lab-access/grants', { data: { spaceId: lab, userId: '00000000-0000-4000-8000-000000000001', reason: 'Granting myself.' } })).status()).toBe(403);
  expect((await page.request.get('/api/campus/lab-access/attempts')).status()).toBe(403);
  expect((await page.request.get('/api/campus/incidents')).status()).toBe(403);
});
