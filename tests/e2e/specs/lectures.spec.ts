import { expect, test } from '@playwright/test';
import { ACCOUNTS, useSession } from './helpers';

/** A small real PDF with one page per slide, written by hand so the test needs no files. */
function slides(pages: string[][]): Buffer {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  pages.forEach((lines, i) => {
    const text = lines.map((l, n) => `BT /F1 ${n ? 18 : 32} Tf 60 ${460 - n * 50} Td (${l}) Tj ET`).join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 960 540] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const at = objects.map((o, i) => {
    const start = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return start;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const DECK = slides([
  ['Tidal energy', 'A tidal barrage is a dam that captures energy from the sea.', 'Tides follow the moon, so the output is known years ahead.'],
  ['Turbines', 'A bulb turbine is a turbine that sits inside the water flow.', 'The rotor turns slowly, which protects fish from the blades.'],
  ['Costs', 'Capital expenditure is the largest share of the cost.', 'Maintenance under water needs special ships and calm weather.'],
  ['Environment', 'An estuary is a river mouth where salt and fresh water mix.', 'A barrage changes the mud banks that wading birds feed on.'],
]);

test('slides become minutes that the instructor publishes and a student can ask about', async ({ page, browser }) => {
  const title = `Tidal energy ${Date.now()}`;
  await useSession(page, ACCOUNTS.instructor);
  await page.goto('/lectures');
  await page.getByRole('button', { name: 'Upload a recording' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#u-title').fill(title);
  await dialog.locator('#u-file').setInputFiles({ name: 'tidal.pdf', mimeType: 'application/pdf', buffer: DECK });
  await dialog.locator('button[type=submit]').click();
  await expect(dialog.getByText('Uploaded.')).toBeVisible();

  const find = async () => (await (await page.request.get('/api/lectures/recordings')).json()).items.find((r: { title: string }) => r.title === title);
  await expect.poll(async () => (await find())?.status, { timeout: 20_000 }).toBe('ready');
  const recording = await find();
  await page.goto(`/lectures/recordings/${recording.id}`);
  await expect(page.getByRole('link', { name: /Open the slides/ })).toBeVisible();
  await expect(page.getByText('Text of the slides')).toBeVisible();
  const { minutes, transcript } = await (await page.request.get(`/api/minutes/recordings/${recording.id}`)).json();
  expect(transcript).toMatchObject({ source: 'slides', language: 'en' });
  expect(minutes.content.quiz.length).toBeGreaterThanOrEqual(5);

  await page.getByRole('button', { name: 'Publish to students' }).first().click();
  await expect.poll(async () => (await (await page.request.get(`/api/minutes/recordings/${recording.id}`)).json()).minutes.status).toBe('published');

  // A student of that course, whoever it is in the demo data.
  const student = await browser.newPage();
  await useSession(student, ACCOUNTS.student);
  const mine = (await (await student.request.get('/api/minutes/published')).json()).items.some((m: { lectureTitle: string }) => m.lectureTitle === title);
  const answer = await (await student.request.post('/api/search/ask', { data: { question: 'What is a tidal barrage?' } })).json();
  if (mine) {
    expect(answer.sources[0].lectureTitle).toBe(title);
    expect(answer.answer).toMatch(/^(Tidal energy: )?A tidal barrage is a dam/);
  } else expect(answer.sources.map((s: { lectureTitle: string }) => s.lectureTitle)).not.toContain(title);
  await student.close();
  // Leave the demo data as it was.
  expect((await page.request.delete(`/api/lectures/recordings/${recording.id}`)).ok()).toBe(true);
});

test('a file that only pretends to be slides is refused with the reason', async ({ page }) => {
  await useSession(page, ACCOUNTS.instructor);
  await page.goto('/lectures');
  await page.getByRole('button', { name: 'Upload a recording' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#u-title').fill('Not slides');
  await dialog.locator('#u-file').setInputFiles({ name: 'fake.pdf', mimeType: 'application/pdf', buffer: Buffer.from('MZ this is a program') });
  await dialog.locator('button[type=submit]').click();
  await expect(dialog.getByRole('alert')).toBeVisible();
});

test('a report downloads in the language of the reader', async ({ page }) => {
  await useSession(page, ACCOUNTS.administrator, 'ar');
  const made = await page.request.post('/api/reports/', { data: { type: 'prediction_accuracy', from: '2026-01-01', to: '2026-01-31' } });
  expect(made.status()).toBe(201);
  const { report } = await made.json();
  await page.goto(`/reports/${report.id}`);
  await expect(page.getByRole('columnheader', { name: 'متوسط الخطأ %' })).toBeVisible();
  const href = await page.getByRole('link', { name: 'CSV' }).getAttribute('href');
  expect(await (await page.request.get(href!)).text()).toContain('المبنى,الاسم,متوسط الخطأ %');
  const pdf = await page.request.get((await page.getByRole('link', { name: 'PDF' }).getAttribute('href'))!);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');
});
