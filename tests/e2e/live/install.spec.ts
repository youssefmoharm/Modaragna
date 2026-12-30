import { expect, request, test, type Page } from '@playwright/test';

/** One story, in order: an empty campus becomes usable with the university's own data and real devices. */
test.describe.configure({ mode: 'serial' });

const PASSWORD = 'Rehearsal-pass-1';
const MAIL = process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025';
const csv = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(`\uFEFF${text}`, 'utf8') });

async function choosePassword(page: Page, link: string) {
  await page.goto(link);
  for (const box of await page.locator('input[type=password]').all()) await box.fill(PASSWORD);
  await page.locator('form button[type=submit]').click();
  await expect(page.locator('input[type=password]')).toHaveCount(0);
}
async function signIn(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('University email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login') && u.pathname !== '/');
}
async function importFile(page: Page, button: string, file: ReturnType<typeof csv>, expected: RegExp[]) {
  await page.getByRole('button', { name: button }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('CSV file').setInputFiles(file);
  await dialog.getByRole('button', { name: 'Check the file' }).click();
  await expect(dialog.getByText('Nothing is saved yet')).toBeVisible();
  for (const text of expected) await expect(dialog.getByRole('row', { name: text })).toBeVisible();
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog.getByText('Import finished.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();
}
/** The set-password link in the newest email to this person. */
async function linkFor(email: string): Promise<string> {
  const mail = await request.newContext();
  let link = '';
  await expect
    .poll(async () => {
      const found = await (await mail.get(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
      if (!found.messages?.length) return '';
      const message = await (await mail.get(`${MAIL}/api/v1/message/${found.messages[0].ID}`)).json();
      return (link = /https?:\/\/\S+token=[\w-]+/.exec(message.Text)?.[0] ?? '');
    }, { timeout: 80_000, intervals: [2000] })
    .not.toBe('');
  await mail.dispose();
  return link;
}

test('the first administrator chooses a password and sees what to set up', async ({ page }) => {
  await choosePassword(page, process.env.ADMIN_LINK!);
  await page.goto('/login');
  await expect(page.getByText('modaragna.edu')).toHaveCount(0); // no demo accounts on offer
  await signIn(page, 'admin@campus.test');
  await expect(page.getByRole('heading', { name: 'Set up your campus' })).toBeVisible();
  await expect(page.getByText('Demo environment')).toHaveCount(0);
});

test('imports rooms, people and courses, and skips the bad rows', async ({ page }) => {
  await signIn(page, 'admin@campus.test');
  await page.goto('/departments');
  await page.getByRole('button', { name: 'Add department' }).click();
  await page.getByRole('dialog').getByLabel('Code').fill('CS');
  await page.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Computer Science');
  await page.getByRole('dialog').locator('button[type=submit]').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.goto('/campus');
  await importFile(page, 'Import rooms', csv('rooms.csv', [
    'building_code,building_name,building_name_ar,latitude,longitude,name,kind,area_type,floor,capacity,department',
    'ENG,Engineering,الهندسة,30.0261,31.2118,Hall 101,classroom,,1,60,CS',
    'ENG,,,,,Lab 201,laboratory,,2,30,CS',
    'ENG,,,,,Cafeteria,shared_area,cafeteria,0,150,',
  ].join('\n')), [/^New buildings 1$/, /^New 3$/]);
  await expect(page.getByText('Hall 101')).toBeVisible();

  await page.goto('/users');
  await importFile(page, 'Import people', csv('people.csv', [
    'email,full_name,full_name_ar,role,student_number,department,card_number',
    'dr.hoda@campus.test,Hoda Kamal,هدى كمال,instructor,,CS,04:A2:1B:9C',
    'omar@campus.test,Omar Adel,عمر عادل,student,20260001,CS,',
    'sara@campus.test,Sara Nabil,سارة نبيل,student,20260002,CS,',
    'it@campus.test,Nour Said,نور سعيد,it administrator,,,',
    'broken,No Email,,student,,,',
  ].join('\n')), [/^New 4$/, /Line 6.*broken.*Not a valid email/]);

  await page.goto('/courses');
  await importFile(page, 'Import courses', csv('courses.csv', [
    'course_code,course_title,term,student_number,instructor_email',
    'CS101,Programming,Spring 2027,20260001,dr.hoda@campus.test',
    'CS101,Programming,Spring 2027,20260002,',
  ].join('\n')), [/^New courses 1$/, /^Students added 2$/, /^Instructors assigned 1$/]);
  await expect(page.getByRole('row', { name: /CS101.*Hoda Kamal/ })).toBeVisible();

  await page.goto('/timetable');
  await importFile(page, 'Import timetable', csv('timetable.csv', [
    'course_code,building_code,room,day,start_time,end_time',
    'CS101,ENG,Hall 101,Monday,10:00,11:30',
    'CS101,ENG,Lab 201,Mon,11:00,12:00',
  ].join('\n')), [/^New 1$/, /Line 3.*already has a class/]);
  await expect(page.getByText('CS101').first()).toBeVisible();
});

test('an instructor signs in from the welcome email, takes attendance, and a student checks in', async ({ page, browser }) => {
  const admin = await browser.newContext({ ignoreHTTPSErrors: true });
  const a = await admin.newPage();
  await signIn(a, 'admin@campus.test');
  await a.goto('/dashboard');
  await expect(a.getByRole('heading', { name: 'Campus operations' })).toBeVisible();
  await expect(a.getByRole('heading', { name: 'Set up your campus' })).toHaveCount(0); // every step now has data
  await admin.close();

  await choosePassword(page, await linkFor('dr.hoda@campus.test'));
  await signIn(page, 'dr.hoda@campus.test');
  const teaching = await (await page.request.get('/api/attendance/teaching')).json();
  const { occurrence } = await (await page.request.post(`/api/attendance/sessions/${teaching.sessions[0].id}/open`)).json();
  expect(occurrence.method).toBe('qr_code');
  const qr = await (await page.request.get(`/api/attendance/occurrences/${occurrence.id}/qr`)).json();
  expect(qr.url).toMatch(/^https:\/\//);

  const phone = await browser.newContext({ ignoreHTTPSErrors: true });
  const p = await phone.newPage();
  await choosePassword(p, await linkFor('omar@campus.test'));
  await signIn(p, 'omar@campus.test');
  const code = new URL(qr.url).searchParams.get('c');
  const sent = await p.request.post('/api/attendance/submit-qr', { data: { sessionOccurrenceId: occurrence.id, code } });
  expect(await sent.json()).toMatchObject({ accepted: true });
  await phone.close();

  await page.goto(`/teaching/${occurrence.id}`);
  await expect(page.getByText('Omar Adel').first()).toBeVisible();
  const roster = await (await page.request.get(`/api/attendance/occurrences/${occurrence.id}`)).json();
  expect(roster).toMatchObject({ enrolled: 2, present: 1 });

  // A recording is saved, and its transcript becomes minutes to review.
  await page.goto('/lectures');
  await page.getByRole('button', { name: 'Upload a recording' }).first().click();
  const upload = page.getByRole('dialog');
  await upload.getByLabel('Course').selectOption({ label: 'CS101 · Programming' });
  await upload.getByLabel('Lecture title').fill('Loops');
  await upload.getByLabel('Recording or slides').setInputFiles({ name: 'loops.wav', mimeType: 'audio/wav', buffer: Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVEfmt '), Buffer.alloc(4000)]) });
  await upload.getByLabel('Transcript').fill('Today we study loops. A for loop repeats a block of code a fixed number of times. A while loop repeats until its condition is false.');
  await upload.getByRole('button', { name: 'Upload a recording' }).click();
  const recordings = async () => (await (await page.request.get('/api/lectures/recordings')).json()).items;
  await expect.poll(async () => (await recordings())[0]?.status, { timeout: 60_000, intervals: [2000] }).toBe('ready');

  // Lab rules are shown, but there is nothing that pretends to open a door.
  await page.goto('/lab-access');
  await expect(page.getByText('Lab 201').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Simulate entry' })).toHaveCount(0);
});

test('IT connects a people counter and its number appears; without it there is no number', async ({ page, playwright }) => {
  await choosePassword(page, await linkFor('it@campus.test'));
  await signIn(page, 'it@campus.test');
  const area = async () => (await (await page.request.get('/api/occupancy/areas/current')).json()).items[0];
  expect(await area()).toMatchObject({ name: 'Cafeteria', count: null });

  await page.goto('/campus/cameras');
  await page.getByRole('button', { name: 'Register camera' }).first().click();
  await page.getByRole('dialog').getByLabel('Label').fill('Cafeteria door');
  await page.getByRole('dialog').getByRole('button', { name: 'Register camera' }).click();
  await page.getByRole('button', { name: 'Create key' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Create key' }).click();
  const key = await page.getByRole('dialog').locator('#ck-key').inputValue();
  expect(key).toMatch(/^mdk_/);

  const device = await playwright.request.newContext({ baseURL: process.env.BASE_URL ?? 'https://localhost', ignoreHTTPSErrors: true });
  expect((await device.post('/api/occupancy/counters/report', { data: { people: 37 } })).status()).toBe(401);
  expect((await device.post('/api/occupancy/counters/report', { headers: { authorization: `Bearer ${key}` }, data: { people: 37 } })).status()).toBe(200);
  await device.dispose();
  await expect.poll(async () => (await area()).count, { timeout: 75_000, intervals: [3000] }).toBe(37);
});

test('IT connects a door reader, and a card opens the door or raises an incident', async ({ page, playwright }) => {
  await signIn(page, 'it@campus.test');
  await page.goto('/lab-access');
  await expect(page.getByText('No door readers are connected.')).toBeVisible();
  await page.getByRole('button', { name: 'Add a reader' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Laboratory').selectOption({ label: 'ENG · Lab 201' });
  await dialog.getByLabel('Door', { exact: true }).fill('Main door');
  await dialog.getByRole('button', { name: 'Add a reader' }).click();
  const key = await dialog.locator('#dr-key').inputValue();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('row', { name: /Main door.*No card yet/ })).toBeVisible();

  const reader = await playwright.request.newContext({ baseURL: process.env.BASE_URL ?? 'https://localhost', ignoreHTTPSErrors: true });
  const swipe = async (card: string, bearer = key) => reader.post('/api/campus/lab-access/door', { headers: { authorization: `Bearer ${bearer}` }, data: { card } });
  expect((await swipe('04A21B9C', 'mdr_wrong')).status()).toBe(401);
  // The instructor's own card; whether it opens depends only on the laboratory's opening hours at this moment.
  const known = await (await swipe('04a21b9c')).json();
  expect([{ open: true, reason: 'unrestricted' }, { open: false, reason: 'outside_hours' }]).toContainEqual(known);
  expect(await (await swipe('FFFFFFFF')).json()).toEqual({ open: false, reason: 'unknown_card' });
  await reader.dispose();

  await page.goto('/lab-access?view=log');
  await expect(page.getByRole('row', { name: /Hoda Kamal.*Door reader/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Unknown card.*Refused.*Door reader/ })).toBeVisible();
  await page.goto('/incidents');
  await expect(page.getByRole('row', { name: /Unknown card/ })).toBeVisible();
});
