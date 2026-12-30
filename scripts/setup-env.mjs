#!/usr/bin/env node
// Creates .env with fresh secrets. Never commit the result.
//
//   node scripts/setup-env.mjs                 a demo on this machine
//   node scripts/setup-env.mjs --live --domain campus.example.edu --smtp-host smtp.example.edu \
//        --mail-from "Modaragna <no-reply@example.edu>" [--smtp-port 587] [--smtp-user name] [--tz Africa/Cairo] \
//        [--speech small]   speech-to-text on this server (tiny, base, small, medium, large-v3-turbo-q5_0)
//                                              a live installation: nothing simulated, HTTPS, real email
//   SMTP_PASSWORD in the environment is copied into .env, so it never shows in the shell history.
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    force: { type: 'boolean' }, live: { type: 'boolean' }, domain: { type: 'string' }, tz: { type: 'string' }, speech: { type: 'string' },
    'smtp-host': { type: 'string' }, 'smtp-port': { type: 'string', default: '587' }, 'smtp-user': { type: 'string', default: '' }, 'mail-from': { type: 'string' },
  },
});
const SPEECH_MODELS = ['tiny', 'base', 'small', 'medium', 'large-v3-turbo-q5_0'];
const target = positionals[0] ?? '.env';
const stop = (message) => {
  console.error(message);
  process.exit(1);
};
if (existsSync(target) && !o.force) {
  console.log(`${target} already exists. Use --force to overwrite.`);
  process.exit(o.live ? 1 : 0);
}
if (o.live) {
  // New secrets would lock the services out of a database that already holds real data.
  if (existsSync(target) && /^SIMULATE_EXTERNALS=false/m.test(readFileSync(target, 'utf8')))
    stop(`${target} belongs to a live installation. Overwriting it would lock the services out of their database. Edit it by hand, or move it away first.`);
  const missing = ['domain', 'smtp-host', 'mail-from'].filter((k) => !o[k]);
  if (missing.length) stop(`A live installation needs: ${missing.map((k) => `--${k}`).join(', ')}`);
  // localhost is for rehearsing on one machine; Caddy then uses its own certificate.
  if (o.domain !== 'localhost' && !/^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z][a-z0-9-]+$/i.test(o.domain)) stop('--domain must be a host name such as campus.example.edu, without https://');
  if (!/@[^\s@]+\.[^\s@]+/.test(o['mail-from'])) stop('--mail-from must contain an email address');
  if (o.speech !== undefined && !SPEECH_MODELS.includes(o.speech)) stop(`--speech must be one of: ${SPEECH_MODELS.join(', ')}`);
  if (!/^\d{1,5}$/.test(o['smtp-port'])) stop('--smtp-port must be a number');
}

const { privateKey } = generateKeyPairSync('ed25519');
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim().replace(/\n/g, '\\n');
const dbPassword = randomBytes(18).toString('base64url');
const settings = {
  JWT_PRIVATE_KEY: `"${pem}"`,
  INTERNAL_SERVICE_SECRET: randomBytes(32).toString('hex'),
  SERVICE_DB_PASSWORD: dbPassword,
  POSTGRES_PASSWORD: randomBytes(18).toString('base64url'),
};
// Single quotes: Docker Compose then takes the value as it is, dollar signs included.
const quote = (v) => (v.includes("'") ? stop('Quotation marks (\') are not supported in these values. Edit .env by hand.') : `'${v}'`);
if (o.live)
  Object.assign(settings, {
    COMPOSE_FILE: 'docker-compose.yml:docker-compose.live.yml',
    SIMULATE_EXTERNALS: 'false',
    DEMO_ACCOUNTS: 'false',
    COOKIE_SECURE: 'true',
    SITE_ADDRESS: o.domain,
    GATEWAY_PORT: '80',
    GATEWAY_TLS_PORT: '443',
    PUBLIC_APP_URL: `https://${o.domain}`,
    PUBLIC_APP_URL_DOCKER: `https://${o.domain}`,
    SMTP_HOST_DOCKER: o['smtp-host'],
    SMTP_PORT_DOCKER: o['smtp-port'],
    SMTP_SECURE: o['smtp-port'] === '465' ? 'true' : 'false',
    SMTP_USER: quote(o['smtp-user']),
    SMTP_PASSWORD: quote(process.env.SMTP_PASSWORD ?? ''),
    MAIL_FROM: quote(o['mail-from']),
    ...(o.tz ? { CAMPUS_TZ: o.tz } : {}),
    // Six hours is enough for a long lecture on a few processor cores.
    ...(o.speech ? { COMPOSE_PROFILES: 'speech', SPEECH_MODEL: o.speech, ASR_URL: 'http://speech:8080/v1/audio/transcriptions', ASR_TIMEOUT_MINUTES: '360' } : {}),
  });

let out = readFileSync(new URL('../.env.example', import.meta.url), 'utf8').replace(/^(DATABASE_URL_TEMPLATE=.*:)change-me@/m, (_, start) => `${start}${dbPassword}@`);
const added = [];
for (const [key, value] of Object.entries(settings)) {
  const line = new RegExp(`^${key}=.*$`, 'm');
  // Functions as replacements: a "$" in a password must stay a plain character.
  if (line.test(out)) out = out.replace(line, () => `${key}=${value}`);
  else added.push(`${key}=${value}`);
}
if (added.length) out = `${out.trimEnd()}\n\n# --- Live installation -------------------------------------------------------\n${added.join('\n')}\n`;
writeFileSync(target, out, { mode: 0o600 });
console.log(`Wrote ${target}`);
if (o.live)
  console.log(`Next:
  docker compose up -d --build --wait
  docker compose run --rm seed --first-admin you@example.edu "Your Name"`);
