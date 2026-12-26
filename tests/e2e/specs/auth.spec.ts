import { expect, test } from '@playwright/test';
import { ACCOUNTS, notice, PASSWORD, signIn } from './helpers';

test('an unknown email gets the same message as a wrong password', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('University email').fill('nobody@modaragna.edu');
  await page.getByLabel('Password', { exact: true }).fill('not-the-password-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(notice(page)).toContainText('The email or password is not correct');
});

test('each role lands on its own home page', async ({ page }) => {
  const homes: [string, RegExp][] = [
    [ACCOUNTS.student, /\/today$/],
    [ACCOUNTS.instructor, /\/overview$/],
    [ACCOUNTS.administrator, /\/dashboard$/],
    [ACCOUNTS.ta, /\/overview$/],
    [ACCOUNTS.it, /\/dashboard$/],
  ];
  for (const [email, home] of homes) {
    await page.context().clearCookies();
    await signIn(page, email);
    await expect(page).toHaveURL(home);
  }
});

test('a student cannot open administration pages', async ({ page }) => {
  await signIn(page, ACCOUNTS.student);
  await page.goto('/users');
  await expect(page).toHaveURL(/\/today$/);
  const res = await page.request.get('/api/users/users');
  expect(res.status()).toBe(403);
});

test('signing out ends the session', async ({ page }) => {
  await signIn(page, ACCOUNTS.student);
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto('/today');
  await expect(page).toHaveURL(/\/login/);
});

test('switching to Arabic turns the layout right-to-left and is remembered', async ({ page }) => {
  await signIn(page, ACCOUNTS.student);
  await page.getByRole('button', { name: 'Switch to Arabic' }).first().click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.getByRole('navigation').first()).toContainText('الجدول الدراسي');
  // Saved on the account: a fresh sign-in comes back in Arabic. Then put it back.
  await page.context().clearCookies();
  await signIn(page, ACCOUNTS.student);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.getByRole('button', { name: 'التبديل إلى الإنجليزية' }).first().click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
});

test('what is typed or filled in before the page is ready still counts', async ({ page }) => {
  // A slow phone, or a password manager that is faster than the page: scripts arrive after the fields are filled.
  let release = () => {};
  const ready = new Promise<void>((r) => { release = r; });
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    await ready;
    await route.continue();
  });
  await page.goto('/login', { waitUntil: 'commit' });
  await page.getByLabel('University email').fill(ACCOUNTS.student);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  release();
  await page.getByRole('button', { name: 'Sign in' }).click({ timeout: 10_000 });
  await expect(page).not.toHaveURL(/\/login/);
});

test('a password never ends up in the page address, even when the page scripts do not load', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Password', { exact: true }).fill('secret-in-the-form');
  await page.getByLabel('Password', { exact: true }).press('Enter');
  await page.waitForLoadState();
  expect(page.url()).not.toContain('secret-in-the-form');
  await expect(page.locator('form')).toHaveAttribute('method', 'post');
  await context.close();
});

test('only the scripts of this site can run on a page', async ({ page }) => {
  const policy = async () => (await page.goto('/login'))!.headers()['content-security-policy']!;
  const [first, second] = [await policy(), await policy()];
  const code = (p: string) => /script-src 'self' 'nonce-([0-9a-f]{32})'(;|$)/.exec(p)?.[1];
  expect(code(first)).toBeTruthy();
  expect(code(second)).not.toBe(code(first));
  const ran = await page.evaluate(() => {
    const s = document.createElement('script');
    s.textContent = 'window.injected = true';
    document.body.append(s);
    return 'injected' in window;
  });
  expect(ran).toBe(false);
});
