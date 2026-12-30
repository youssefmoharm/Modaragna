import { expect, test } from '@playwright/test';
import { ACCOUNTS, useSession } from './helpers';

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
