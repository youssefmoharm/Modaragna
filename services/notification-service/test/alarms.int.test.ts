/** Smart Alarm over a real Postgres database, with every other service faked. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALARM_EVENT_TYPES, ALARM_RULES, hasNotificationText, renderNotification, type AlarmRule } from '@modaragna/contracts';
import { signServiceToken } from '@modaragna/service-kit';
import { testService, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const people = [
  { id: id(1), email: 'fac@test.edu', locale: 'en', role: 'facility_manager', fullName: 'Farida', fullNameAr: 'فريدة' },
  { id: id(2), email: 'adm@test.edu', locale: 'ar', role: 'administrator', fullName: 'Adel', fullNameAr: null },
  { id: id(3), email: 'it@test.edu', locale: 'en', role: 'it_administrator', fullName: 'Nour', fullNameAr: null },
];
const [FAC, ADM, IT] = [id(1), id(2), id(3)];

describe('alarm words', () => {
  it('has a title, a text and an action in both languages for every event', () => {
    for (const t of ALARM_EVENT_TYPES) for (const part of ['title', 'body', 'action']) expect(hasNotificationText(`alarm.${t}.${part}`), `${t}.${part}`).toBe(true);
  });
  it('quotes the alarm in the reader’s language', () => {
    const p = { alarm: 'occupancy.over_threshold', severity: 'high', area: 'Library', areaAr: 'المكتبة', value: 104, people: 52, capacity: 50 };
    expect(renderNotification('en', 'alarm_new.title', p)).toBe('High: Library is at 104% of capacity');
    expect(renderNotification('ar', 'alarm_new.title', p)).toBe('عالٍ: المكتبة عند 104٪ من السعة');
  });
});

describe.skipIf(!hasDb)('Smart alarms', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  let lookupDown = false;
  const setup = () =>
    testService(async () => (await import('../src/main.js')).buildApp({ jobs: false, pushSend: async () => ({ status: 201, text: '' }) }), {
      '/internal/users/lookup': (_p: string, b: unknown) => {
        if (lookupDown) return undefined;
        const { ids, roles } = b as { ids?: string[]; roles?: string[] };
        return { items: people.filter((p) => ids?.includes(p.id) || roles?.includes(p.role)) };
      },
      '/internal/users/': (path: string) => {
        const p = people.find((x) => path.includes(x.id));
        return p ? { user: { ...p, active: true } } : null;
      },
    });
  beforeAll(async () => { t = await setup(); });
  afterAll(() => t?.close());
  const fac = () => t.as('facility_manager', FAC);
  const adm = () => t.as('administrator', ADM);
  const it_ = () => t.as('it_administrator', IT);
  const send = async (source: string, event: Record<string, unknown>) => {
    const res = await t.ctx.app.inject({
      method: 'POST', url: '/internal/events', headers: { authorization: `Service ${await signServiceToken(source, process.env.INTERNAL_SERVICE_SECRET!)}` },
      payload: { id: randomUUID(), occurredAt: new Date().toISOString(), params: {}, ...event },
    });
    return { status: res.statusCode, body: res.json() };
  };
  const busy = (value: number, extra: object = {}) =>
    send('occupancy', { type: 'occupancy.over_threshold', key: 'library', value, params: { area: 'Library', people: value, capacity: 100 }, place: 'LIB Library', simulated: true, ...extra });
  const inbox = async (who: ReturnType<typeof fac>) => (await who('GET', '/?limit=100')).body.items as { type: string; titleKey: string; severity: string; quiet: boolean; params: Record<string, unknown> }[];
  const act = (who: ReturnType<typeof fac>, alarm: string, body: object) => who('POST', `/alarms/${alarm}/actions`, body);
  let alarm = '';

  it('opens no alarm below the threshold, and one above it, telling the responsible team', async () => {
    expect((await busy(85)).body.outcome).toBe('below_threshold');
    const r = await busy(92);
    expect(r.body.outcome).toBe('created');
    alarm = r.body.alarmId;
    const { body } = await fac()('GET', `/alarms/${alarm}`);
    expect(body.alarm).toMatchObject({ status: 'active', severity: 'medium', category: 'occupancy', source: 'occupancy', simulated: true, assignedTeam: 'facility_manager', reference: 'AL-00001' });
    expect(body.history.map((h: { action: string }) => h.action)).toEqual(['detected', 'notified']);
    expect((await inbox(fac())).filter((n) => n.type === 'smart_alarm')).toHaveLength(1);
    expect(await inbox(it_())).toHaveLength(0);
  });

  it('counts an event sent twice once', async () => {
    const same = randomUUID();
    expect((await busy(93, { id: same })).body.outcome).toBe('repeated');
    expect((await busy(93, { id: same })).body).toEqual({ outcome: 'duplicate', alarmId: alarm });
    expect((await fac()('GET', `/alarms/${alarm}`)).body.alarm.occurrences).toBe(2);
  });

  it('joins repeats quietly and speaks up again only when it gets worse', async () => {
    await busy(95);
    expect(await inbox(fac())).toHaveLength(1);
    await busy(104);
    const list = await inbox(fac());
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ titleKey: 'alarm_raised.title', severity: 'high' });
    await busy(91); // still busy, less so: the alarm keeps its highest severity
    expect((await fac()('GET', `/alarms/${alarm}`)).body.alarm.severity).toBe('high');
  });

  it('opens one alarm when many events arrive at the same moment', async () => {
    const all = await Promise.all(Array.from({ length: 12 }, () => send('occupancy', { type: 'occupancy.over_threshold', key: 'cafeteria', value: 101, params: {} })));
    expect(new Set(all.map((r) => r.body.alarmId)).size).toBe(1);
    expect(all.filter((r) => r.body.outcome === 'created')).toHaveLength(1);
    expect(await t.ctx.sql`select 1 from alarms where key = 'cafeteria'`).toHaveLength(1);
  });

  it('refuses an event from a service that does not own it, and one that is not known', async () => {
    expect((await send('campus', { type: 'occupancy.over_threshold', key: 'x', value: 200 })).status).toBe(403);
    expect((await send('occupancy', { type: 'something.else', key: 'x' })).status).toBe(400);
    expect((await adm()('POST', '/internal/events', {})).status).toBe(401);
  });

  it('follows the lifecycle and refuses steps out of order', async () => {
    expect((await act(fac(), alarm, { action: 'resolve', text: 'Done with it.' })).status).toBe(409);
    expect((await act(fac(), alarm, { action: 'investigate' })).status).toBe(409);
    const ack = await act(fac(), alarm, { action: 'acknowledge' });
    expect(ack.body.alarm).toMatchObject({ status: 'acknowledged', assignedTo: FAC, nextEscalationAt: null });
    expect((await act(fac(), alarm, { action: 'acknowledge' })).status).toBe(409);
    expect((await act(fac(), alarm, { action: 'investigate', text: 'On my way.' })).body.alarm.status).toBe('investigating');
    expect((await act(fac(), alarm, { action: 'resolve' })).status).toBe(400); // needs words
    expect((await act(fac(), alarm, { action: 'resolve', text: 'Opened the second reading room.' })).body.alarm).toMatchObject({ status: 'resolved', resolution: 'Opened the second reading room.' });
    expect((await act(fac(), alarm, { action: 'reopen', text: 'It filled up again.' })).body.alarm).toMatchObject({ status: 'investigating', resolution: null });
    await act(fac(), alarm, { action: 'resolve', text: 'Really done now.' });
    const closed = await act(adm(), alarm, { action: 'close' });
    expect(closed.body.alarm.status).toBe('closed');
    expect(closed.body.allowed).toEqual(['note']);
    expect(closed.body.history.at(-1)).toMatchObject({ action: 'closed', from: 'resolved', to: 'closed', actor: { fullName: 'Adel' } });
    expect(t.peers.calls.some((c) => c.path === '/internal/audit' && (c.body as { action: string }).action === 'alarm_resolved')).toBe(true);
  });

  it('lets only one of two people acknowledge at the same time', async () => {
    const a = (await send('campus', { type: 'maintenance.urgent', key: 'race', severity: 'high', params: { title: 'Leak', room: 'E101' } })).body.alarmId;
    const both = await Promise.all([act(fac(), a, { action: 'acknowledge' }), act(it_(), a, { action: 'acknowledge' })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('keeps the history append-only', async () => {
    await expect(t.ctx.sql`update alarm_actions set text = 'x'`).rejects.toThrow(/append-only/);
    await expect(t.ctx.sql`delete from alarm_actions`).rejects.toThrow(/append-only/);
  });

  it('shows each role its own field only', async () => {
    const lab = (await send('campus', { type: 'lab.incident', key: 'i1', severity: 'high', params: { lab: 'Networks Lab', person: 'Omar', count: 3 }, informed: ['it_administrator'] })).body.alarmId;
    expect((await fac()('GET', `/alarms/${lab}`)).status).toBe(403);
    expect((await act(fac(), lab, { action: 'acknowledge' })).status).toBe(403);
    expect((await fac()('GET', '/alarms?status=all')).body.items.every((a: { category: string }) => ['occupancy', 'maintenance', 'room'].includes(a.category))).toBe(true);
    expect((await it_()('GET', `/alarms/${lab}`)).status).toBe(200);
    expect((await t.as('student', id(9))('GET', '/alarms')).status).toBe(403);
    expect((await t.as('instructor', id(9))('GET', '/alarms/summary')).status).toBe(403);
    // IT had already been told by the campus service, so the alarm did not tell them again.
    expect((await inbox(it_())).filter((n) => n.params.alarm === 'lab.incident')).toHaveLength(0);
  });

  it('escalates an unanswered alarm a limited number of times, and never after an acknowledgement', async () => {
    const a = (await send('campus', { type: 'maintenance.urgent', key: 'esc', severity: 'critical', params: { title: 'Sparks', room: 'E101' } })).body.alarmId;
    const count = async () => (await inbox(adm())).filter((n) => n.titleKey === 'alarm_escalated.title').length;
    await t.ctx.alarms.tick();
    expect(await count()).toBe(0); // not due yet
    for (let i = 0; i < 5; i++) {
      await t.ctx.sql`update alarms set next_escalation_at = now() - interval '1 second' where id = ${a} and next_escalation_at is not null`;
      await Promise.all([t.ctx.alarms.tick(), t.ctx.alarms.tick()]);
    }
    expect(await count()).toBe(2);
    expect((await adm()('GET', '/alarms?escalated=true')).body.items.map((x: { id: string }) => x.id)).toEqual([a]);
    const b = (await send('campus', { type: 'maintenance.urgent', key: 'esc2', severity: 'critical', params: {} })).body.alarmId;
    await act(fac(), b, { action: 'acknowledge' });
    await t.ctx.alarms.tick();
    expect(await count()).toBe(2);
  });

  it('resolves itself when the condition ends, and continues the same alarm when it comes straight back', async () => {
    const off = { type: 'occupancy.sensor_offline', key: 'cam1', params: { camera: 'LIB-1', area: 'Library', minutes: 10 }, informed: ['it_administrator'] };
    const a = (await send('occupancy', off)).body.alarmId;
    expect((await send('occupancy', { ...off, phase: 'cleared' })).body).toEqual({ outcome: 'cleared', alarmId: a });
    expect((await it_()('GET', `/alarms/${a}`)).body.alarm).toMatchObject({ status: 'resolved', resolvedBy: null });
    expect((await send('occupancy', off)).body).toEqual({ outcome: 'continued', alarmId: a });
    expect((await send('occupancy', { ...off, key: 'cam2', phase: 'cleared' })).body.outcome).toBe('nothing_open');
  });

  it('finishes telling people later when the user service was away', async () => {
    lookupDown = true;
    const a = (await send('campus', { type: 'maintenance.urgent', key: 'late', severity: 'high', params: {} })).body.alarmId;
    lookupDown = false;
    expect((await fac()('GET', `/alarms/${a}`)).body.alarm.status).toBe('detected');
    await t.ctx.sql`update alarms set detected_at = now() - interval '1 minute' where id = ${a}`;
    await t.ctx.alarms.tick();
    expect((await fac()('GET', `/alarms/${a}`)).body.alarm.status).toBe('active');
  });

  it('assigns to a team or to one of its members, and raises severity only upwards', async () => {
    const a = (await send('campus', { type: 'maintenance.overdue', key: 'as', severity: 'high', params: { title: 'Lamp', room: 'E1', reference: 'MT-1' } })).body.alarmId;
    expect((await act(fac(), a, { action: 'assign', team: 'it_administrator', userId: FAC })).body.error.code).toBe('not_in_team');
    expect((await act(fac(), a, { action: 'assign', team: 'it_administrator', userId: IT })).body.alarm).toMatchObject({ assignedTeam: 'it_administrator', assignee: { fullName: 'Nour' } });
    expect((await inbox(it_())).some((n) => n.titleKey === 'alarm_assigned.title')).toBe(true);
    expect((await act(fac(), a, { action: 'escalate', severity: 'medium', text: 'Not so bad.' })).status).toBe(400);
    expect((await act(fac(), a, { action: 'escalate', severity: 'critical', text: 'Water near the panel.' })).body.alarm.severity).toBe('critical');
    expect((await inbox(adm())).some((n) => n.titleKey === 'alarm_raised.title')).toBe(true);
  });

  it('respects quiet hours, muting and lowest severity, except for a critical alarm', async () => {
    const all = { minSeverity: 'high', mutedCategories: ['occupancy'], quietFrom: '00:00', quietTo: '23:59' };
    expect((await fac()('PUT', '/alarms/settings', all)).status).toBe(200);
    expect((await fac()('PUT', '/alarms/settings', { ...all, quietTo: null })).status).toBe(400);
    await fac()('PUT', '/preferences', { items: [{ type: 'smart_alarm', enabled: false, email: false }] });
    const before = (await inbox(fac())).length;
    await send('occupancy', { type: 'occupancy.over_threshold', key: 'hall', value: 104, params: {} });
    expect(await inbox(fac())).toHaveLength(before);
    await send('occupancy', { type: 'occupancy.over_threshold', key: 'hall', value: 130, params: {} });
    const now = await inbox(fac());
    expect(now).toHaveLength(before + 1);
    expect(now[0]).toMatchObject({ severity: 'critical', quiet: false });
    // Only the sound of it: a permitted alarm in quiet hours is stored without popping up.
    await fac()('PUT', '/preferences', { items: [{ type: 'smart_alarm', enabled: true, email: true }] });
    await fac()('PUT', '/alarms/settings', { ...all, mutedCategories: [] });
    await send('campus', { type: 'maintenance.urgent', key: 'quiet', severity: 'high', params: {} });
    expect((await inbox(fac()))[0]).toMatchObject({ severity: 'high', quiet: true });
    const [mail] = await t.ctx.sql`select email_state, email_due_at > now() as later from notifications where user_id = ${FAC} and quiet order by created_at desc limit 1`;
    expect(mail).toEqual({ emailState: 'waiting', later: true });
  });

  it('lets only the administrator change a rule, checks it, and applies it to the next event', async () => {
    const rule = { enabled: true, severity: 'high', thresholds: { high: 50 }, roles: ['facility_manager'], escalateAfterMinutes: 5, escalateTo: ['administrator'] };
    expect((await fac()('PUT', '/alarms/rules/occupancy.over_threshold', rule)).status).toBe(403);
    expect((await adm()('PUT', '/alarms/rules/occupancy.over_threshold', { ...rule, thresholds: { medium: 80, high: 60 } })).status).toBe(400);
    expect((await adm()('PUT', '/alarms/rules/occupancy.over_threshold', { ...rule, escalateTo: [] })).status).toBe(400);
    expect((await adm()('PUT', '/alarms/rules/lab.incident', { ...rule, thresholds: null })).body.error.code).toBe('role_cannot_see_category');
    expect((await adm()('PUT', '/alarms/rules/occupancy.over_threshold', rule)).status).toBe(200);
    expect((await send('occupancy', { type: 'occupancy.over_threshold', key: 'atrium', value: 55, params: {} })).body.outcome).toBe('created');
    await adm()('PUT', '/alarms/rules/occupancy.over_threshold', { ...rule, enabled: false });
    expect((await send('occupancy', { type: 'occupancy.over_threshold', key: 'gate', value: 200, params: {} })).body.outcome).toBe('rule_off');
    expect(t.peers.calls.some((c) => c.path === '/internal/audit' && (c.body as { action: string }).action === 'alarm_rule_changed')).toBe(true);
  });

  it('lists with search, filters, sorting and pages, and sums up what is open', async () => {
    const all = (await adm()('GET', '/alarms?status=all&limit=100')).body;
    expect(all.total).toBe(all.items.length);
    expect((await adm()('GET', '/alarms?status=all&limit=2&page=2')).body.items).toHaveLength(2);
    expect((await adm()('GET', '/alarms?status=all&q=al-1')).body.items.map((x: { number: number }) => x.number)).toContain(1);
    expect((await adm()('GET', `/alarms?status=all&q=${encodeURIComponent('Networks')}`)).body.total).toBe(1);
    expect((await adm()('GET', '/alarms?status=all&q=%25')).body.total).toBe(0);
    const open = (await adm()('GET', '/alarms?severity=critical')).body;
    expect(open.items.every((x: { severity: string; status: string }) => x.severity === 'critical' && !['resolved', 'closed'].includes(x.status))).toBe(true);
    const s = (await adm()('GET', '/alarms/summary')).body;
    expect(s.critical).toBe(open.total);
    expect(s.open).toBe((await adm()('GET', '/alarms?limit=1')).body.total);
    expect(s.daily).toHaveLength(14);
  });

  it('resolves news by itself and forgets old event ids', async () => {
    const a = (await send('timetable', { type: 'timetable.session_changed', key: 's1', params: { course: 'CSE101' } })).body.alarmId;
    await t.ctx.sql`update alarms set auto_resolve_at = now() - interval '1 minute' where id = ${a}`;
    await t.ctx.alarms.tick();
    expect((await adm()('GET', `/alarms/${a}`)).body.alarm.status).toBe('resolved');
    await t.ctx.sql`update alarm_events set received_at = now() - interval '31 days'`;
    await t.ctx.alarms.removeOldEvents();
    expect(await t.ctx.sql`select 1 from alarm_events`).toHaveLength(0);
  });

  it('raises an alarm when a service stops answering three times, and clears it when it is back', async () => {
    await t.ctx.sql`delete from service_checks`;
    process.env.ENERGY_SERVICE_URL = 'http://127.0.0.1:9'; // nothing listens there
    for (let i = 0; i < 2; i++) await t.ctx.monitor.checkServices();
    const down = async () => (await it_()('GET', '/alarms?category=system&q=energy')).body.items;
    expect(await down()).toHaveLength(0);
    for (let i = 0; i < 2; i++) await t.ctx.monitor.checkServices();
    expect((await down()).filter((a: { params: { service: string } }) => a.params.service === 'energy')).toHaveLength(1);
    // The fake peer answers 503 for /health, so make one that is well.
    const { createServer } = await import('node:http');
    const ok = createServer((_q, r) => r.end('{}')).listen(0, '127.0.0.1');
    await new Promise((r) => ok.once('listening', r));
    process.env.ENERGY_SERVICE_URL = `http://127.0.0.1:${(ok.address() as { port: number }).port}`;
    await t.ctx.monitor.checkServices();
    expect(await down()).toHaveLength(0);
    ok.close();
  });

  it('says which integrations are real, and calls one that does not answer unavailable', async () => {
    expect((await fac()('GET', '/integrations')).status).toBe(403);
    const { body } = await it_()('GET', '/integrations');
    expect(body.items.find((i: { key: string }) => i.key === 'email').state).toBe('unavailable');
    expect(body.items.find((i: { key: string }) => i.key === 'sis').state).toBe('unavailable');
  });

  it('publishes announcements to the chosen roles and withdraws them', async () => {
    const a = { title: 'Library closes early', body: 'The library closes at 16:00 on Thursday.', audience: ['facility_manager'] };
    expect((await fac()('POST', '/announcements', a)).status).toBe(403);
    const { body } = await adm()('POST', '/announcements', a);
    expect(body.reached).toBe(1);
    expect((await fac()('GET', '/announcements')).body.items).toHaveLength(1);
    expect((await it_()('GET', '/announcements')).body.items).toHaveLength(0);
    await adm()('POST', '/announcements', { ...a, title: 'Old news', audience: [], expiresOn: '2020-01-01' });
    expect((await fac()('GET', '/announcements')).body.items).toHaveLength(1);
    await adm()('DELETE', `/announcements/${body.announcement.id}`);
    expect((await fac()('GET', '/announcements')).body.items).toHaveLength(0);
  });

  it('never sends an alarm to a role that may not open it', () => {
    const access = { facility_manager: ['occupancy', 'maintenance', 'room'], it_administrator: ['lab_access', 'system', 'occupancy', 'maintenance'] } as Record<string, string[]>;
    for (const r of Object.values(ALARM_RULES) as AlarmRule[]) for (const role of [...r.roles, ...r.escalateTo]) if (access[role]) expect(access[role]).toContain(r.category);
  });
});
