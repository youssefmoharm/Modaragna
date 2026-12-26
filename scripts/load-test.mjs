#!/usr/bin/env node
// Many people using the platform at once (NFR 1, 2 and 8). Run it against a test installation, never the real one:
//
//   BASE_URL=http://localhost:8080 node scripts/load-test.mjs --users 1000 --minutes 3 [--read-seconds 30]
//
// Each virtual person opens a screen of their role, reads it for 30 seconds on average, then opens another. The screens
// are the real pages with real data. The people share the 6 demo accounts, because signing in is rate limited.
import { parseArgs } from 'node:util';

const { values: o } = parseArgs({ options: { users: { type: 'string', default: '1000' }, minutes: { type: 'string', default: '3' }, 'read-seconds': { type: 'string', default: '30' }, 'ramp-seconds': { type: 'string', default: '30' } } });
const base = process.env.BASE_URL ?? 'http://localhost:8080';
const password = process.env.DEMO_PASSWORD ?? 'Modaragna-2026';
const users = Number(o.users);
const ramp = Number(o['ramp-seconds']) * 1000;
const read = Number(o['read-seconds']) * 1000;

// Share of people, account, screens and data they read. A campus is mostly students.
const ROLES = [
  [0.85, 'ahmed.ali@modaragna.edu', ['/today', '/timetable', '/lectures', '/attendance'], ['/api/notifications/unread-count', '/api/attendance/now']],
  [0.1, 'hana.mostafa@modaragna.edu', ['/overview', '/teaching', '/lectures', '/requests'], ['/api/notifications/unread-count', '/api/attendance/teaching']],
  [0.02, 'facility@modaragna.edu', ['/twin', '/energy', '/rooms'], ['/api/occupancy/areas/current', '/api/twin/map']],
  [0.02, 'admin@modaragna.edu', ['/dashboard', '/twin', '/users'], ['/api/occupancy/areas/current']],
  [0.01, 'it@modaragna.edu', ['/dashboard', '/campus/cameras', '/audit'], ['/api/occupancy/areas/current']],
];
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cookies = new Map();
for (const [, email] of ROLES) {
  const res = await fetch(`${base}/api/users/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ email, password }) });
  if (!res.ok) throw new Error(`${email} could not sign in: ${res.status} ${await res.text()}`);
  cookies.set(email, res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '));
}

const times = new Map();
const failures = new Map();
async function get(path, email, kind) {
  const started = performance.now();
  let status = 0;
  try {
    const res = await fetch(base + path, { headers: { cookie: cookies.get(email) }, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    status = res.status;
    await res.arrayBuffer();
  } catch (err) {
    status = err.name;
  }
  if (status !== 200) return void failures.set(`${path} ${status}`, (failures.get(`${path} ${status}`) ?? 0) + 1);
  const took = performance.now() - started;
  for (const key of new Set([kind, path])) {
    if (!times.has(key)) times.set(key, []);
    times.get(key).push(took);
  }
}

// The current count is read alone every half second, as NFR 2 is about that one answer.
const end = Date.now() + ramp + Number(o.minutes) * 60_000;
const count = (async () => {
  while (Date.now() < end) {
    await get('/api/occupancy/areas/current', 'facility@modaragna.edu', 'current count');
    await sleep(500);
  }
})();
const person = async (i) => {
  await sleep((i / users) * ramp);
  let r = i / users;
  const [, email, screens, data] = ROLES.find(([share]) => (r -= share) < 0) ?? ROLES[0];
  while (Date.now() < end) {
    await Promise.all([get(pick(screens), email, 'pages'), get(pick(data), email, 'data')]);
    await sleep(read * (0.5 + Math.random()));
  }
};
await Promise.all([count, ...Array.from({ length: users }, (_, i) => person(i))]);

const at = (list, p) => Math.round(list[Math.min(list.length - 1, Math.floor(list.length * p))]);
const total = ['pages', 'data', 'current count'].reduce((n, k) => n + (times.get(k)?.length ?? 0), 0);
const failed = [...failures.values()].reduce((a, b) => a + b, 0);
console.log(`${users} people for ${o.minutes} min, a new screen every ${o['read-seconds']} s each: ${total} answers, ${failed} failures`);
console.table(Object.fromEntries([...times].map(([k, v]) => { v.sort((a, b) => a - b); return [k, { count: v.length, 'half within (ms)': at(v, 0.5), '95% within (ms)': at(v, 0.95), '99% within (ms)': at(v, 0.99) }]; })));
for (const [k, n] of failures) console.log(`failed ${n} times: ${k}`);
const ok = failed / Math.max(1, total + failed) < 0.01 && at(times.get('pages'), 0.95) <= 2000 && at(times.get('current count'), 0.95) <= 500;
console.log(ok ? 'Targets met: pages within 2 s, current count within 500 ms, under 1% failures.' : 'Targets NOT met.');
process.exit(ok ? 0 : 1);
