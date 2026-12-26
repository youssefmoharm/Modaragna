import { expect, test } from '@playwright/test';
import { ACCOUNTS, useSession } from './helpers';

test('an instructor asks for a room, sees rooms that fit, and the administrator books one', async ({ browser }) => {
  const ins = await browser.newPage();
  await useSession(ins, ACCOUNTS.instructor);
  await ins.goto('/requests');
  await ins.getByRole('button', { name: 'New request' }).click();
  const form = ins.getByRole('dialog');
  // A date a few weeks out, late in the day, so the demo timetable leaves rooms free.
  const d = new Date(Date.now() + 21 * 86_400_000).toISOString().slice(0, 10);
  await form.getByLabel('Date').fill(d);
  await form.getByLabel('From', { exact: true }).fill('17:00');
  await form.getByLabel('To', { exact: true }).fill('18:00');
  // A size of its own picks out this request when the suite runs more than once against one database.
  const size = String(41 + (Date.now() % 19));
  await form.getByLabel('People expected').fill(size);
  await form.getByLabel('Reason', { exact: true }).fill('Joint review session for both lab groups before the exam.');
  // Suggestions appear with their reasons while the form is filled in.
  await expect(form.getByRole('complementary').getByText(new RegExp(`seats for ${size} people`)).first()).toBeVisible();
  await form.getByRole('button', { name: 'Send request' }).click();
  await expect(ins.getByText('Request sent. The administrator has been told.')).toBeVisible();
  const mine = (p: typeof ins) => p.getByRole('row', { name: new RegExp(`${d}, 17:00`) }).filter({ hasText: `${size} people` });
  await expect(mine(ins).filter({ hasText: 'Waiting' })).toHaveCount(1);

  const admin = await browser.newPage();
  await useSession(admin, ACCOUNTS.administrator);
  await admin.goto('/requests');
  await mine(admin).filter({ hasText: 'Waiting' }).first().getByRole('button', { name: /Open/ }).click();
  const detail = admin.getByRole('dialog');
  await expect(detail.getByRole('heading', { name: 'How the priority was worked out' })).toBeVisible();
  await detail.getByRole('button', { name: 'Book this room' }).first().click();
  await expect(detail.getByText('Approved and booked.')).toBeVisible();
  // The list of waiting requests refreshes behind the pop-up; the confirmation must outlive that.
  await expect(admin.locator('tbody tr').filter({ hasText: `${size} people` }).filter({ hasText: 'Waiting' })).toHaveCount(0);
  await expect(detail.getByText('Approved and booked.')).toBeVisible();

  await ins.reload();
  await expect(mine(ins).filter({ hasText: 'Approved' })).not.toHaveCount(0);
});

test('a teaching assistant is refused a laboratory, even by calling the service directly', async ({ page }) => {
  await useSession(page, ACCOUNTS.ta);
  await page.goto('/requests');
  await expect(page.getByRole('heading', { name: 'Room requests' })).toBeVisible();
  const { items } = await (await page.request.get('/api/users/courses')).json();
  const res = await page.request.post('/api/timetable/requests', {
    data: {
      kind: 'one_off', courseId: items[0].id, date: new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10), startTime: '12:00', endTime: '13:00',
      expectedSize: 20, roomKind: 'laboratory', reasonCategory: 'specific_room', purpose: 'lab', reason: 'Trying to get a lab directly.',
    },
  });
  expect(res.status()).toBe(403);
});
