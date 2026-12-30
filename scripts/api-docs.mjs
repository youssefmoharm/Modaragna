// Writes docs/api.md from the routes in the code: every public endpoint, and the roles that may call it.
// Run after adding or changing a route: node scripts/api-docs.mjs (needs a built packages/contracts).
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PERMISSIONS } from '../packages/contracts/dist/index.js';

const PREFIX = { 'notification-service': 'notifications', 'report-service': 'reports', 'user-service': 'users', 'lecture-service': 'lectures' };
const files = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? files(join(d, n)) : n.endsWith('.ts') ? [join(d, n)] : []));
const roles = (perms) => {
  const all = [...new Set(perms.flatMap((p) => PERMISSIONS[p] ?? []))];
  return all.length === 6 ? 'every role' : all.map((r) => r.replaceAll('_', ' ')).join(', ');
};
const permsIn = (text) => [...(/(?:requirePermission|guard)\(([^)]*)\)/.exec(text)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1]);
let out = `# API\n\nEvery endpoint the web app and other clients can call, under \`/api\`. Generated from the code by\n\`node scripts/api-docs.mjs\`; do not edit by hand.\n
- **Sign-in:** \`POST /api/users/auth/login\` sets the session cookies. Everything else needs them.
- **Bodies** are JSON and checked with Zod. An error is \`{ "error": { "code", "message", "details"? } }\`; the app translates the code.
- **Lists** take \`page\` and \`pageSize\` where there can be many rows, and answer with \`total\`.
- **Roles:** the service itself refuses anyone else with 403 and writes the refusal to the audit log. "Signed in"
  means that any role may call it and the service answers only with that person's own records or public campus facts.
- Routes under \`/internal\` are for the services only. The gateway blocks them, so they are not listed.\n`;
let count = 0;
for (const svc of readdirSync('services').filter((n) => n.endsWith('-service')).sort()) {
  const rows = [];
  for (const file of files(`services/${svc}/src`)) {
    const src = readFileSync(file, 'utf8');
    const guards = Object.fromEntries([...src.matchAll(/const (\w+) = \{ preHandler: ([^\n]+)/g)].map((m) => [m[1], permsIn(m[2])]));
    for (const m of src.matchAll(/app\.(get|post|put|patch|delete)(?:<[^(]*>)?\(\s*'([^']+)',\s*([^\n]{0,260})/g)) {
      const [, method, path, rest] = m;
      if (path.startsWith('/internal') || path === '/health') continue;
      const first = /^(?:\{ \.\.\.)?(\w+),/.exec(rest)?.[1];
      const perms = first && guards[first] ? guards[first] : permsIn(rest.split('=>')[0]);
      const who = perms.length ? roles(perms) : path.startsWith('/auth/') || /door$|counters\/report|jwks/.test(path) ? 'see note' : 'signed in';
      rows.push(`| ${method.toUpperCase()} | \`/api/${PREFIX[svc] ?? svc.replace('-service', '')}${path === '/' ? '' : path}\` | ${who} |`);
    }
  }
  count += rows.length;
  if (rows.length) out += `\n## ${svc[0].toUpperCase()}${svc.slice(1).replace('-', ' ')}\n\n| Method | Path | Who |\n|---|---|---|\n${rows.join('\n')}\n`;
}
out += `\n"See note": sign-in and password routes are open and rate limited, and device routes take the device's private key instead of a session.\n`;
writeFileSync('docs/api.md', out);
console.log(`${count} endpoints`);
