import { expect, test } from '@playwright/test';
import { ACCOUNTS, useSession } from './helpers';

test('an instructor reports a fault, IT works on it and resolves it, and the reporter is told', async ({ browser }) => {
  const title = `Smart board frozen ${Date.now() % 100000}`;
  const ins = await browser.newPage();
  await useSession(ins, ACCOUNTS.instructor);
  await ins.goto('/maintenance');
  await expect(ins.getByRole('heading', { name: 'Maintenance', level: 1 })).toBeVisible();
  await ins.getByRole('button', { name: 'Report a fault' }).click();
  await ins.getByLabel('Room').selectOption({ label: 'ENG E101' });
  await ins.getByLabel('Equipment').selectOption({ label: 'Smart board' });
  await ins.getByLabel('Short title').fill(title);
  await ins.getByLabel('What happens').fill('The smart board stops responding to touch after a few minutes.');
  await ins.getByRole('button', { name: 'Send report' }).click();
  // A rerun of the suite on the same data may make this a repeat report; both say it was sent.
  await expect(ins.getByRole('dialog').getByRole('status')).toContainText(/^Reported\./);
  // Instructors cannot move tickets, on screen or through the API.
  const mine = await (await ins.request.get('/api/campus/maintenance?status=open')).json();
  const id = mine.items.find((t: { title: string }) => t.title === title).id;
  expect((await ins.request.post(`/api/campus/maintenance/${id}/status`, { data: { status: 'in_progress' } })).status()).toBe(403);

  const it = await browser.newPage();
  await useSession(it, ACCOUNTS.it);
  await it.goto('/maintenance');
  const row = it.getByRole('row').filter({ hasText: title });
  await row.getByRole('button', { name: `Start work: ${title}` }).click();
  await expect(row.getByText('In progress')).toBeVisible();
  await row.getByRole('button', { name: `Resolve: ${title}` }).click();
  await it.getByLabel('What was done').fill('Recalibrated the touch layer and updated the driver.');
  await it.getByRole('dialog').getByRole('button', { name: 'Resolve' }).click();
  await expect(it.getByRole('row').filter({ hasText: title })).toHaveCount(0);

  // While the dialog closes, the table behind it is hidden from getByRole, so the check above can pass
  // before the service has answered. Give the notification a moment to arrive.
  await expect.poll(async () => (await ins.request.get('/api/notifications')).text()).toContain('Recalibrated the touch layer');
});

test('the administrator asks the assistant, and each answer shows its source', async ({ page }) => {
  await useSession(page, ACCOUNTS.administrator);
  await page.goto('/assistant');
  await expect(page.getByRole('heading', { name: 'Operations assistant', level: 1 })).toBeVisible();
  await page.getByLabel('Your question').fill('Which labs are free right now?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.getByText(/laboratories are free right now|No laboratory is free right now/)).toBeVisible();
  await expect(page.getByText('/dashboard', { exact: true })).toBeVisible();
  await page.getByLabel('Your question').fill('What is the weather tomorrow?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.getByText('I don’t recognise that question. Try one of these:')).toBeVisible();
});

test('the assistant refuses what IT may not see, and instructors cannot use it', async ({ page, browser }) => {
  await useSession(page, ACCOUNTS.it);
  await page.goto('/assistant');
  await page.getByLabel('Your question').fill('Show pending urgent requests');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.getByText('Your role cannot see the records this question needs, so there is no answer.')).toBeVisible();
  const ins = await browser.newPage();
  await useSession(ins, ACCOUNTS.instructor);
  expect((await ins.request.post('/api/timetable/assistant/ask', { data: { question: 'Which labs are free right now?' } })).status()).toBe(403);
});

test('unusual patterns state their rules and show the repeat projector fault', async ({ page }) => {
  await useSession(page, ACCOUNTS.it);
  await page.goto('/patterns');
  await expect(page.getByRole('heading', { name: 'Unusual patterns', level: 1 })).toBeVisible();
  await expect(page.getByText('The same room and item reported 3 or more times in 30 days.')).toBeVisible();
  await expect(page.getByRole('cell', { name: /ENG E101 · Projector/ })).toBeVisible();
});
