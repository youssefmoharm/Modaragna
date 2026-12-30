import { expect, test, type Page, type APIRequestContext } from '@playwright/test';

export const PASSWORD = process.env.DEMO_PASSWORD ?? 'Modaragna-2026';
export const ACCOUNTS = {
  student: 'ahmed.ali@modaragna.edu',
  instructor: 'hana.mostafa@modaragna.edu',
  ta: 'mohamed.reda@modaragna.edu',
  administrator: 'admin@modaragna.edu',
  facility: 'facility@modaragna.edu',
  it: 'it@modaragna.edu',
} as const;

export async function signIn(page: Page, email: string, locale: 'en' | 'ar' = 'en') {
  await page.context().addCookies([{ name: 'mod_locale', value: locale, url: process.env.BASE_URL ?? 'http://localhost:3000' }]);
  await page.goto('/login');
  await page.getByLabel(locale === 'ar' ? 'البريد الجامعي' : 'University email').fill(email);
  await page.getByLabel(locale === 'ar' ? 'كلمة المرور' : 'Password', { exact: true }).fill(PASSWORD);
  // Sign-in is rate limited per address (20 a minute). The suite signs in more often than a person
  // would, so when the limit answers, wait as long as it says and try again.
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.getByRole('button', { name: locale === 'ar' ? 'تسجيل الدخول' : 'Sign in' }).click();
    const limited = page.getByText(/Rate limit exceeded, retry in (\d+) seconds/);
    const outcome = await Promise.race([
      page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15_000 }).then(() => 'in' as const),
      limited.waitFor({ timeout: 15_000 }).then(() => 'limited' as const),
    ]).catch(() => 'unknown' as const);
    if (outcome !== 'limited') break;
    const seconds = Number((await limited.textContent())?.match(/(\d+) seconds/)?.[1] ?? 30);
    test.info().setTimeout(test.info().timeout + (seconds + 1) * 1000);
    await page.waitForTimeout((seconds + 1) * 1000);
  }
  await expect(page).not.toHaveURL(/\/login/);
  // The sign-in lands on / and then moves to the role's home page; wait for that so the next navigation does not race it.
  await page.waitForURL((u) => u.pathname !== '/' && !u.pathname.startsWith('/login'));
  if (locale === 'ar') {
    // Signing in applies the account's saved language; switch this browser only, without changing the account.
    await page.context().addCookies([{ name: 'mod_locale', value: 'ar', url: process.env.BASE_URL ?? 'http://localhost:3000' }]);
    await page.reload();
  }
}

type State = Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const sessions = new Map<string, State>();

/**
 * Signs in once per account and reuses the session, so long suites stay under the
 * sign-in rate limit (20 a minute from one address).
 */
export async function useSession(page: Page, email: string, locale: 'en' | 'ar' = 'en') {
  const saved = sessions.get(email);
  if (!saved) {
    await signIn(page, email);
    sessions.set(email, await page.context().storageState());
  } else {
    await page.context().addCookies(saved.cookies);
  }
  await page.context().addCookies([{ name: 'mod_locale', value: locale, url: process.env.BASE_URL ?? 'http://localhost:3000' }]);
}

/** Status and error messages on the page, leaving out Next.js's hidden route announcer. */
export const notice = (page: Page) => page.locator('main').locator('[role="status"], [role="alert"]');

/** Signs in through the API and returns the request context carrying the session cookie. */
export async function apiAs(request: APIRequestContext, email: string) {
  const res = await request.post('/api/users/auth/login', { data: { email, password: PASSWORD } });
  expect(res.ok()).toBeTruthy();
  return request;
}

/** The main screens of every role. */
export const SCREENS: [string, string[]][] = [
  [ACCOUNTS.student, ['/today', '/timetable', '/timetable?view=day', '/timetable?view=month', '/lectures', '/attendance', '/attendance/scan', '/ask', '/map']],
  [ACCOUNTS.instructor, ['/overview', '/teaching', '/timetable', '/lectures', '/requests', '/lab-access', '/maintenance']],
  [ACCOUNTS.facility, ['/overview', '/alarms', '/maintenance', '/maintenance/analytics', '/maintenance/technicians', '/twin', '/map', '/energy', '/reports', '/rooms', '/rooms?view=use']],
  [ACCOUNTS.ta, ['/overview', '/timetable', '/lab-access']],
  [ACCOUNTS.administrator, ['/dashboard', '/alarms', '/alarms/rules', '/timetable', '/timetable/changes', '/announcements', '/integrations', '/reports', '/assistant', '/patterns', '/users', '/departments', '/courses', '/campus', '/equipment', '/requests', '/lab-access', '/incidents']],
  [ACCOUNTS.it, ['/dashboard', '/dashboard?view=campus', '/alarms', '/integrations', '/maintenance', '/patterns', '/incidents', '/lab-access', '/users', '/campus/cameras', '/equipment', '/audit', '/notifications', '/settings']],
];
