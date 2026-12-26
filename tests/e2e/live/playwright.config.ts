import { defineConfig, devices } from '@playwright/test';

/**
 * Rehearsal of a clean live installation (nothing simulated, no demo data). Run once against an empty stack:
 *   ADMIN_LINK=<link printed by seed --first-admin> BASE_URL=https://localhost MAILPIT_URL=http://127.0.0.1:8025 \
 *     pnpm --filter @modaragna/e2e run test:live
 */
export default defineConfig({
  testDir: '.',
  timeout: 90_000,
  workers: 1,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.BASE_URL ?? 'https://localhost',
    // On localhost the gateway uses its own certificate.
    ignoreHTTPSErrors: true,
    locale: 'en-GB',
    timezoneId: 'Africa/Cairo',
    trace: 'retain-on-failure',
  },
});
