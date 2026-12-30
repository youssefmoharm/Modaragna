import { expect, test, type Page } from '@playwright/test';
import { ACCOUNTS, SCREENS, useSession } from './helpers';

/** The campus workflows from start to finish, on screen, each with the role that does the step. */
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const inDays = (n: number) => {
  const date = new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  return { date, weekday: DAYS[new Date(`${date}T12:00:00Z`).getUTCDay()]! };
};
const open = async (page: Page, email: string) => {
  await useSession(page, email);
  return page;
};
const json = async (page: Page, url: string) => (await page.request.get(url)).json();

test('timetable: a clash is refused, a class is added, tried, called off and removed, and students see it', async ({ browser }) => {
  test.setTimeout(90_000);
  const admin = await open(await browser.newPage(), ACCOUNTS.administrator);
  // Tomorrow, so the calling off is never in the past. The evening is free in the demo timetable.
  const { date, weekday } = inDays(1);
  const { items: courses } = await json(admin, '/api/users/courses');
  const course = courses.find((c: { code: string }) => c.code === 'CSE471');
  await admin.goto('/timetable');
  const before = (await json(admin, '/api/timetable/sessions')).items;
  // A run that stopped half way leaves its class behind; start clean.
  for (const x of before.filter((y: { startTime: string }) => y.startTime === '19:00')) await admin.request.delete(`/api/timetable/sessions/${x.id}`);
  const busy = before.find((x: { course: { code: string } }) => x.course.code !== 'CSE471');

  await admin.getByRole('button', { name: 'Add class' }).click();
  const form = admin.getByRole('dialog');
  await form.getByLabel('Course').selectOption(course.id);
  await form.getByLabel('Room').selectOption(busy.roomId);
  await form.getByLabel('Day').selectOption(busy.weekday);
  await form.getByLabel('Starts').fill(busy.startTime);
  await form.getByLabel('Ends').fill(busy.endTime);
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toBeVisible();
  // The building closes at 22:00.
  await form.getByLabel('Day').selectOption(weekday);
  await form.getByLabel('Starts').fill('21:30');
  await form.getByLabel('Ends').fill('22:30');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('alert')).toContainText(/not open|closed/);
  await form.getByLabel('Starts').fill('19:00');
  await form.getByLabel('Ends').fill('20:00');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByText('The timetable is updated and the people affected have been notified.')).toBeVisible();

  const student = await open(await browser.newPage(), ACCOUNTS.student);
  await student.goto(`/timetable?view=day&date=${date}`);
  await expect(student.getByText(/19:00/).first()).toBeVisible();

  // What would happen if it moved: shown without saving anything.
  await admin.goto(`/timetable?view=day&date=${date}`);
  const id = (await json(admin, '/api/timetable/sessions')).items.find((x: { startTime: string }) => x.startTime === '19:00').id;
  await admin.goto(`/timetable?view=day&date=${date}&simulate=${id}`);
  const trial = admin.getByRole('dialog');
  await trial.getByLabel('Starts').fill('20:00');
  await trial.getByLabel('Ends').fill('21:00');
  await trial.getByRole('button', { name: 'Show the effect' }).click();
  await expect(trial.getByText('People affected')).toBeVisible();
  await expect(trial.getByText(/That day after the change/)).toBeVisible();
  await trial.getByRole('button', { name: 'Discard' }).click();

  const card = () => admin.locator('main').getByRole('button').filter({ hasText: '19:00' }).first();
  await admin.goto(`/timetable?date=${date}`);
  await card().click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Call off this date' }).click();
  await admin.getByRole('dialog').getByLabel('Reason').fill('The hall is used for an exam.');
  await admin.getByRole('dialog').getByRole('button', { name: 'Call off this date' }).click();
  await expect(admin.getByText(/The class is called off on/)).toBeVisible();
  await student.reload();
  await expect(student.getByText('Called off').first()).toBeVisible();
  await expect.poll(async () => JSON.stringify(await json(student, '/api/notifications'))).toContain('The hall is used for an exam.');
  // Students can do none of this through the API either.
  expect((await student.request.delete(`/api/timetable/sessions/${id}`)).status()).toBe(403);

  await card().click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Edit every week' }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(admin.getByText('The class has been removed.')).toBeVisible();
  await admin.goto('/timetable/changes');
  await expect(admin.getByRole('row').filter({ hasText: 'Removed' }).first()).toContainText('CSE471');
});

async function report(page: Page, title: string, danger: boolean) {
  await page.goto('/maintenance');
  await page.getByRole('button', { name: 'Report a fault' }).first().click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Room', { exact: true }).selectOption({ label: 'ENG E102' });
  await form.getByLabel('Kind of fault').selectOption(danger ? 'electrical' : 'furniture');
  await form.getByLabel('Short title').fill(title);
  await form.getByLabel('What happens').fill('Seen this morning in the second row, next to the window.');
  if (danger) {
    await form.getByLabel('Yes, there is danger now').check({ force: true });
    await form.getByLabel('No', { exact: true }).last().check({ force: true });
  }
  await form.getByRole('button', { name: 'Send report' }).click();
  await expect(form.getByText(/^Reported as MT-/)).toBeVisible();
  const { items } = await json(page, '/api/campus/maintenance?status=open');
  return items.find((x: { title: string }) => x.title === title) as { id: string; priority: string };
}

test('maintenance: reported, reviewed, assigned, repaired, refused by the reporter, repaired again and closed', async ({ browser }) => {
  test.setTimeout(90_000);
  const title = `Broken seat ${Date.now() % 1_000_000}`;
  const hana = await open(await browser.newPage(), ACCOUNTS.instructor);
  const ticket = await report(hana, title, false);
  // The reporter cannot move the ticket, on screen or through the API.
  await hana.goto(`/maintenance/${ticket.id}`);
  await expect(hana.getByRole('button', { name: 'Assign a technician' })).toHaveCount(0);
  expect((await hana.request.post(`/api/campus/maintenance/${ticket.id}/actions`, { data: { action: 'review' } })).status()).toBe(403);

  const tarek = await open(await browser.newPage(), ACCOUNTS.facility);
  await tarek.goto(`/maintenance/${ticket.id}`);
  const act = async (page: Page, name: string, fill?: (d: ReturnType<Page['getByRole']>) => Promise<unknown>) => {
    await page.locator('main').getByRole('button', { name, exact: true }).click();
    const d = page.getByRole('dialog');
    await fill?.(d);
    await d.getByRole('button', { name, exact: true }).click();
    await expect(d).toHaveCount(0);
  };
  await act(tarek, 'Review');
  await act(tarek, 'Assign a technician', (d) => d.getByLabel('Technician').selectOption({ index: 1 }));
  await act(tarek, 'Start work');
  await act(tarek, 'Add a comment', async (d) => {
    await d.getByLabel('Comment').fill('Spare part is in store B.');
    await d.getByLabel('Only for the maintenance team').check();
  });
  await act(tarek, 'Mark as fixed', (d) => d.getByLabel('What was done').fill('Replaced the hinge of the seat.'));

  await expect.poll(async () => JSON.stringify(await json(hana, '/api/notifications'))).toContain('Replaced the hinge');
  await hana.reload();
  await expect(hana.getByText('Spare part is in store B.')).toHaveCount(0);
  await act(hana, 'It is not fixed', (d) => d.getByLabel('Reason').fill('The seat still falls down.'));
  await tarek.reload();
  await expect(tarek.getByText('The seat still falls down.')).toBeVisible();
  await act(tarek, 'Assign a technician', (d) => d.getByLabel('Technician').selectOption({ index: 1 }));
  await act(tarek, 'Start work');
  await act(tarek, 'Mark as fixed', (d) => d.getByLabel('What was done').fill('Replaced the whole seat.'));
  await hana.reload();
  await act(hana, 'Confirm it works');
  await expect(hana.getByText('Confirmed and closed')).toBeVisible();
});

test('critical maintenance raises a critical alarm, which is acknowledged, investigated and closed', async ({ browser }) => {
  test.setTimeout(90_000);
  const title = `Sparks from the socket ${Date.now() % 1_000_000}`;
  const ta = await open(await browser.newPage(), ACCOUNTS.ta);
  const ticket = await report(ta, title, true);
  expect(ticket.priority).toBe('emergency');

  const tarek = await open(await browser.newPage(), ACCOUNTS.facility);
  await expect
    .poll(async () => (await json(tarek, '/api/notifications/alarms?status=open&severity=critical&pageSize=100')).items.some((a: { params: unknown }) => JSON.stringify(a.params).includes(title)), { timeout: 20_000 })
    .toBe(true);
  await tarek.goto('/alarms?severity=critical');
  await tarek.getByRole('link', { name: new RegExp(title) }).first().click();
  await expect(tarek).toHaveURL(/\/alarms\/[0-9a-f-]{36}/);
  const id = tarek.url().split('/').at(-1);
  // Teaching staff have no part in this alarm.
  expect([403, 404]).toContain((await ta.request.post(`/api/notifications/alarms/${id}/actions`, { data: { action: 'acknowledge' } })).status());

  const act = async (name: string, text?: string) => {
    await tarek.locator('main').getByRole('button', { name, exact: true }).click();
    const d = tarek.getByRole('dialog');
    await d.waitFor({ timeout: 1500 }).catch(() => null);
    if (await d.count()) {
      if (text) await d.getByRole('textbox').fill(text);
      await d.getByRole('button', { name, exact: true }).click();
      await expect(d).toHaveCount(0);
    }
  };
  const history = tarek.getByRole('list').filter({ hasText: 'Detected' }).last();
  await act('Acknowledge');
  await expect(history.getByText('Acknowledged')).toBeVisible();
  await act('Start investigating');
  await expect(history.getByText('Investigation started')).toBeVisible();
  await act('Resolve', 'Power to the row was cut and the socket replaced.');
  await expect(history.getByText('Resolved', { exact: true })).toBeVisible();
  await act('Close');
  await expect(tarek.getByText('This alarm is closed.')).toBeVisible();
});

for (const [email, paths] of SCREENS) {
  test(`language: ${email.split('@')[0]} switches on any page and stays there, in both directions`, async ({ page }) => {
    test.setTimeout(120_000);
    for (const locale of ['ar', 'en'] as const) {
      await useSession(page, email, locale);
      for (const p of paths) {
        await page.goto(p);
        await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
        const text = await page.locator('main').innerText();
        expect(text, `${p} in ${locale}`).not.toMatch(/\{\w+\}|undefined|\bNaN\b|Invalid Date/);
        const h1 = await page.locator('h1').first().innerText();
        if (locale === 'ar') expect(h1, p).toMatch(/[\u0600-\u06ff]/);
        else expect(h1, p).not.toMatch(/[\u0600-\u06ff]/);
      }
    }
    // The switch itself keeps the page and its filters.
    const here = paths.at(-1)!;
    await page.goto(here);
    await page.getByRole('banner').getByText('العربية').click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    expect(page.url().endsWith(here)).toBe(true);
    await page.getByRole('banner').getByText('English').click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  });
}
