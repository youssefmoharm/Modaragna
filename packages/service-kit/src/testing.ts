import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { TOKEN_AUDIENCE, TOKEN_ISSUER } from './auth.js';
import type { Role } from '@modaragna/contracts';

/** Test helper: a key pair and a signer for user access tokens. */
export async function testKeys() {
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { extractable: true });
  const sign = (sub: string, role: Role, extra: Record<string, unknown> = {}) =>
    new SignJWT({ role, sid: crypto.randomUUID(), email: `${sub}@test.edu`, name: sub, ...extra })
      .setProtectedHeader({ alg: 'EdDSA' })
      .setSubject(sub)
      .setIssuer(TOKEN_ISSUER)
      .setAudience(TOKEN_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);
  return { publicKey, privateKey, jwk: await exportJWK(publicKey), sign };
}

/**
 * Integration tests run against a real Postgres database (see scripts/test-db.sh).
 * TEST_DATABASE_URL_TEMPLATE wins; otherwise the dev template is pointed at modaragna_test.
 * Returns false when no database is configured, so a suite can skip itself with a clear reason.
 */
export function useTestDatabase(): boolean {
  const explicit = process.env.TEST_DATABASE_URL_TEMPLATE;
  const dev = process.env.DATABASE_URL_TEMPLATE;
  const template = explicit ?? (dev ? dev.replace(/\/[^/?]+(\?|$)/, '/modaragna_test$1') : undefined);
  if (!template) return false;
  process.env.DATABASE_URL_TEMPLATE = template;
  delete process.env.DATABASE_URL;
  process.env.INTERNAL_SERVICE_SECRET ??= 'test-internal-secret-0123456789abcdef0123';
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'silent';
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = '9'; // nothing listens there: emails fail quietly in tests
  return true;
}

/** Empties every table in the service's schema. TRUNCATE skips row triggers, so audit tables can be reset. */
export async function resetSchema(sql: import('./db.js').Sql): Promise<void> {
  const rows = await sql<{ tablename: string }[]>`select tablename from pg_tables where schemaname = current_schema() and tablename <> 'schema_migrations'`;
  if (rows.length) await sql.unsafe(`truncate ${rows.map((r) => `"${r.tablename}"`).join(', ')} restart identity cascade`);
}

/**
 * Stands in for the User Service and any other peer: serves the test signing key at
 * /.well-known/jwks.json, records every other request (audit writes, notifications) and answers it.
 * Each answer is matched by path prefix, in order; an answer may be a function of the path and body,
 * so one fake can answer per user or per id. null answers 404; no answer at all answers 503.
 * Point a service at it with USER_SERVICE_URL / <NAME>_SERVICE_URL.
 */
export async function fakePeers(jwk: Record<string, unknown>, answers: Record<string, unknown> = {}) {
  const { createServer } = await import('node:http');
  const calls: { method: string; path: string; body: unknown }[] = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0]!;
      if (path === '/.well-known/jwks.json') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [{ ...jwk, alg: 'EdDSA', use: 'sig' }] }));
        return;
      }
      let body: unknown = raw;
      try { body = raw ? JSON.parse(raw) : null; } catch { /* keep text */ }
      calls.push({ method: req.method ?? 'GET', path, body });
      const found = Object.entries(answers).find(([p]) => path.startsWith(p))?.[1];
      const answer = typeof found === 'function' ? (found as (path: string, body: unknown) => unknown)(path, body) : found;
      if (answer === null) {
        res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 'not_found' } }));
        return;
      }
      if (answer === undefined) {
        res.writeHead(503, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 'unavailable' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const addr = server.address() as import('node:net').AddressInfo;
  return { url: `http://127.0.0.1:${addr.port}`, calls, close: () => new Promise<void>((r) => server.close(() => r())) };
}

type Reply = { status: number; body: any; headers: Record<string, unknown> }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Send = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown) => Promise<Reply>;

/**
 * Builds one service on the test database with every peer faked, and signs requests for it.
 * `as(role, userId)` sends as a signed-in user and `service` as another Modaragna service.
 * Call it after useTestDatabase(), with `() => import('../src/main.js')` behind `build`,
 * because services read their addresses from the environment when they start.
 */
export async function testService<C extends import('./server.js').ServiceContext>(build: () => Promise<C>, answers: Record<string, unknown> = {}) {
  const { signServiceToken } = await import('./auth.js');
  const { SERVICES } = await import('@modaragna/contracts');
  const keys = await testKeys();
  const peers = await fakePeers(keys.jwk as Record<string, unknown>, { '/internal/audit': {}, '/internal/notify': { delivered: 1 }, ...answers });
  for (const name of Object.keys(SERVICES)) process.env[`${name.toUpperCase()}_SERVICE_URL`] = peers.url;
  const ctx = await build();
  await resetSchema(ctx.sql);
  const sender = (authorization: () => Promise<string>): Send => async (method, url, payload) => {
    const r = await ctx.app.inject({ method, url, headers: { authorization: await authorization() }, ...(payload === undefined ? {} : { payload: payload as object }) });
    let body: unknown = r.body;
    try { body = JSON.parse(r.body); } catch { /* a file or an image */ }
    return { status: r.statusCode, body, headers: r.headers };
  };
  return {
    ctx,
    peers,
    keys,
    as: (role: Role, userId: string) => sender(async () => `Bearer ${await keys.sign(userId, role)}`),
    service: sender(async () => `Service ${await signServiceToken('test', process.env.INTERNAL_SERVICE_SECRET!)}`),
    /** Notifications the service asked for so far. */
    notified: () => peers.calls.filter((c) => c.path === '/internal/notify').map((c) => c.body as { type: string; titleKey: string; roles?: string[]; userIds?: string[]; params?: Record<string, unknown> }),
    close: async () => {
      await ctx.app.close();
      await peers.close();
    },
  };
}
