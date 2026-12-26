import { expect, test, type Page } from '@playwright/test';
import { ACCOUNTS, SCREENS, useSession } from './helpers';

/**
 * NFR 14: the same checks in Chromium (Chrome and Edge), Firefox and WebKit (Safari), from 360 to 1920 pixels.
 * Nothing here depends on one browser. The other specs cover behaviour in depth, in Chromium.
 */
const WIDTHS = [360, 768, 1280, 1920];

function watch(page: Page) {
  const errors: string[] = [];
  // WebKit reports a background request that stops because the person moved on as an access error.
  page.on('pageerror', (e) => /_rsc=.*access control checks/.test(e.message) || errors.push(`${new URL(page.url()).pathname}: ${e.message}`));
  // Something the page's own security policy refused: a script, style, picture or request it needs.
  page.on('console', (m) => { if (m.type() === 'error' && /content.security.policy/i.test(m.text())) errors.push(`${new URL(page.url()).pathname}: ${m.text()}`); });
  return errors;
}

for (const [email, paths] of SCREENS) {
  test(`${email.split('@')[0]}: every screen fits from 360 to 1920 pixels, in both languages`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors = watch(page);
    const problems: string[] = [];
    for (const locale of ['en', 'ar'] as const) {
      await useSession(page, email, locale);
      for (const p of paths) {
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.goto(p);
        await expect(page.getByRole('heading', { level: 1 }).first(), `${p} in ${locale}`).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          if (over > 1) problems.push(`${p} in ${locale} at ${width}px is ${over}px too wide`);
        }
      }
    }
    expect(problems).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('the menu, dialogs and forms work', async ({ page }) => {
  const errors = watch(page);
  await useSession(page, ACCOUNTS.administrator);
  await page.goto('/departments');
  await page.getByRole('button', { name: 'Add department' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/users');
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Courses' }).click();
  await expect(page).toHaveURL(/\/courses$/);
  expect(errors).toEqual([]);
});
