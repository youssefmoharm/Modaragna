import rateLimit from '@fastify/rate-limit';
import { simulateExternals, transcriptionConfigured, type Platform } from '@modaragna/contracts';
import { createService, every } from '@modaragna/service-kit';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { UserConfig } from './config.js';
import { loadKeys } from './tokens.js';
import { authRoutes } from './routes/auth.js';
import { userRoutes } from './routes/users.js';
import { courseRoutes } from './routes/courses.js';
import { departmentRoutes } from './routes/departments.js';
import { auditRoutes } from './routes/audit.js';
import { internalRoutes } from './routes/internal.js';
import { importRoutes } from './routes/imports.js';
import { sendWelcomeEmails } from './password-link.js';
import { syncFromSis } from './sis.js';
import { recordAudit } from './audit.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function buildApp(config: UserConfig, opts: { jobs?: boolean } = {}) {
  const keys = await loadKeys(config.JWT_PRIVATE_KEY);
  const ctx = await createService({
    name: 'user',
    schema: 'users',
    config,
    migrationsDir: process.env.MIGRATIONS_DIR ?? path.resolve(here, '../migrations'),
    localVerifyKey: async () => keys.publicKey,
    localAudit: (sql, entry) => recordAudit(sql, entry),
  });
  await ctx.app.register(rateLimit, { global: false });
  ctx.app.get('/.well-known/jwks.json', async () => ({ keys: [keys.jwk] }));
  authRoutes(ctx, keys);
  userRoutes(ctx);
  courseRoutes(ctx);
  departmentRoutes(ctx);
  auditRoutes(ctx);
  internalRoutes(ctx);
  importRoutes(ctx);
  ctx.app.get('/platform', { preHandler: ctx.authenticate }, async (): Promise<Platform> => ({ simulated: simulateExternals(), transcription: transcriptionConfigured() }));

  if (opts.jobs !== false) {
    // Imported accounts get their set-password link here, a few at a time.
    every(ctx.sql, 'users.welcome', 60, () => sendWelcomeEmails(ctx), ctx.app.log);
    // Live installations have no student information system connected: courses come from imports.
    if (simulateExternals()) every(ctx.sql, 'users.sis-sync', config.SIS_SYNC_MINUTES * 60, async () => {
      const r = await syncFromSis(ctx);
      ctx.app.log.info(r, 'SIS sync finished');
    }, ctx.app.log, false);
    // Expired reset tokens and long-revoked sessions are cleaned daily.
    every(ctx.sql, 'users.cleanup', 24 * 3600, async () => {
      await ctx.sql`delete from password_resets where expires_at < now() - interval '1 day'`;
      await ctx.sql`delete from sessions where revoked_at < now() - interval '30 days' or last_active_at < now() - interval '30 days'`;
    }, ctx.app.log);
  }
  return ctx;
}
