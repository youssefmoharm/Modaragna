import { z } from 'zod';
import { simulateExternals } from '@modaragna/contracts';
import { loadConfig } from '@modaragna/service-kit';

export const config = () => {
  const c = loadConfig(4001, {
    /** Ed25519 private key (PKCS#8 PEM) used to sign access tokens. */
    JWT_PRIVATE_KEY: z.string().min(40),
    ACCESS_TOKEN_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
    COOKIE_SECURE: z.enum(['true', 'false']).default('false'),
    /**
     * Sign-ins allowed per minute from one network address. A campus usually shares one public address, so a
     * live site needs room for a whole lecture hall; the lock after five wrong passwords protects each account.
     */
    SIGN_IN_PER_MINUTE: z.coerce.number().int().min(5).max(6000).default(simulateExternals() ? 20 : 300),
    SIS_SYNC_MINUTES: z.coerce.number().int().min(1).default(15),
  });
  // A live site served over HTTPS must never hand out session cookies that also travel over plain HTTP.
  if (!simulateExternals() && c.PUBLIC_APP_URL.startsWith('https://') && c.COOKIE_SECURE !== 'true')
    throw new Error('Invalid environment configuration:\n  COOKIE_SECURE: must be true when PUBLIC_APP_URL is https and SIMULATE_EXTERNALS is false');
  return c;
};
export type UserConfig = ReturnType<typeof config>;
