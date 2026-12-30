/** In-app notifications (FR 12), over a real Postgres database, with the User service faked. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testService, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [OMAR, SARA] = [id(1), id(2)];
const people = [{ id: OMAR, email: 'omar@test.edu', locale: 'ar', role: 'facility_manager' }, { id: SARA, email: 'sara@test.edu', locale: 'en', role: 'facility_manager' }];
const note = (extra: object = {}) => ({ roles: ['facility_manager'], type: 'energy_recommendation', titleKey: 'energy_recommendation.title', bodyKey: 'energy_recommendation.body', params: { building: 'Library', current: 5 }, link: '/energy', ...extra });

describe.skipIf(!hasDb)('Notifications', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const setup = () =>
    testService(async () => (await import('../src/main.js')).buildApp({ jobs: false }), {
      '/internal/users/lookup': (_p: string, b: unknown) => {
        const { ids, roles } = b as { ids?: string[]; roles?: string[] };
        return { items: people.filter((p) => ids?.includes(p.id) || roles?.includes(p.role)) };
      },
    });
  beforeAll(async () => { t = await setup(); });
  afterAll(() => t?.close());
  const omar = () => t.as('facility_manager', OMAR);
  const sara = () => t.as('facility_manager', SARA);

  it('delivers to everyone with the role, once per event', async () => {
    expect((await t.service('POST', '/internal/notify', note({ dedupeKey: 'e1' }))).body.delivered).toBe(2);
    expect((await t.service('POST', '/internal/notify', note({ dedupeKey: 'e1' }))).body.delivered).toBe(0);
    expect((await t.service('POST', '/internal/notify', note({ roles: undefined, userIds: [id(9)] }))).body.delivered).toBe(0);
  });

  it('can only be asked by another service', async () => {
    expect((await omar()('POST', '/internal/notify', note())).status).toBe(401);
    expect((await t.service('POST', '/internal/notify', note({ type: 'nonsense' }))).status).toBe(400);
  });

  it('lists my own notifications and marks them as read', async () => {
    const { body } = await omar()('GET', '/?filter=unread');
    expect(body).toMatchObject({ unread: 1, items: [{ titleKey: 'energy_recommendation.title', params: { building: 'Library' }, link: '/energy', readAt: null }] });
    const nid = body.items[0].id;
    expect((await sara()('POST', `/${nid}/read`)).status).toBe(404); // someone else's
    expect((await omar()('POST', `/${nid}/read`)).status).toBe(200);
    expect((await omar()('GET', '/unread-count')).body.unread).toBe(0);
    expect((await omar()('GET', '/')).body.items).toHaveLength(1);
    expect((await sara()('GET', '/unread-count')).body.unread).toBe(1);
    await sara()('POST', '/read-all');
    expect((await sara()('GET', '/unread-count')).body.unread).toBe(0);
  });

  it('respects a type that a user turned off, and ignores types their role never gets', async () => {
    const before = (await omar()('GET', '/preferences')).body.items;
    expect(before).toContainEqual({ type: 'energy_recommendation', enabled: true, email: false, push: true });
    await omar()('PUT', '/preferences', { items: [{ type: 'energy_recommendation', enabled: false, email: true }, { type: 'minutes_ready', enabled: true, email: true }] });
    const after = (await omar()('GET', '/preferences')).body.items;
    expect(after).toContainEqual({ type: 'energy_recommendation', enabled: false, email: false, push: true });
    expect(await t.ctx.sql`select 1 from preferences where user_id = ${OMAR} and type = 'minutes_ready'`).toHaveLength(0);
    expect((await t.service('POST', '/internal/notify', note({ dedupeKey: 'e2' }))).body.delivered).toBe(1);
  });

  it('keeps the notification when the email copy cannot be sent', async () => {
    await sara()('PUT', '/preferences', { items: [{ type: 'energy_recommendation', enabled: true, email: true }] });
    expect((await t.service('POST', '/internal/notify', note({ dedupeKey: 'e3' }))).body.delivered).toBe(1);
    expect((await sara()('GET', '/?filter=unread')).body.items.length).toBeGreaterThan(0);
  });

  it('removes notifications after 30 days (FR 12.5)', async () => {
    await t.ctx.sql`update notifications set created_at = now() - interval '31 days' where user_id = ${OMAR}`;
    expect((await omar()('GET', '/')).body.items).toEqual([]);
    await t.ctx.removeOld();
    expect(await t.ctx.sql`select 1 from notifications where user_id = ${OMAR}`).toHaveLength(0);
    expect((await t.ctx.sql`select 1 from notifications where user_id = ${SARA}`).length).toBeGreaterThan(0);
  });
});
