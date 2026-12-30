/**
 * Card readers at laboratory doors (live installations only). A reader sends the card it read with its own
 * private key, and gets back whether the door may open. The rules, the log and the IT alerts are the same
 * as everywhere else in lab access. `open: true` means the door was told to open, not that someone walked in.
 */
import { z } from 'zod';
import { cardNumber, simulateExternals } from '@modaragna/contracts';
import { conflict, HttpError, notFound, type ServiceContext } from '@modaragna/service-kit';
import { deviceIdOf, keyHash, keyMatches, newDeviceKey } from './device-key.js';
import type { Profile } from './lab-access.js';

type Req = Parameters<ServiceContext['user']>[0];
type Deps = {
  attempt: (a: { person: Profile | null; spaceId: string; at: Date; source: 'door_reader'; readerId: string; ip: string }) => Promise<{ attempt: { decision: string; rule: string } }>;
  audit: (req: Req, action: string, detail: Record<string, unknown>) => Promise<unknown>;
  loadLab: (id: string) => Promise<unknown>;
};
const PREFIX = 'mdr';

export function doorReaderRoutes(ctx: ServiceContext, { attempt, audit, loadLab }: Deps) {
  const { app, sql, call } = ctx;
  const manage = { preHandler: ctx.requirePermission('labaccess.readers') };
  const liveOnly = () => {
    if (simulateExternals()) throw conflict('doors_simulated', 'Entries are simulated in this installation, so door readers cannot be connected.');
  };

  app.get('/lab-access/readers', { preHandler: ctx.requirePermission('labaccess.read') }, async () => ({
    items: await sql`
      select r.id, r.space_id, r.label, r.last_seen_at, r.created_at, s.name as space_name, s.name_ar as space_name_ar, b.code as building_code
      from lab_door_readers r join spaces s on s.id = r.space_id join buildings b on b.id = s.building_id
      where r.active order by b.code, s.name, r.label`,
  }));

  app.post('/lab-access/readers', manage, async (req, reply) => {
    liveOnly();
    const b = ctx.parse(z.object({ spaceId: z.uuid(), label: z.string().trim().min(1).max(80) }), req.body);
    await loadLab(b.spaceId);
    const id = crypto.randomUUID();
    const key = newDeviceKey(PREFIX, id);
    await sql`insert into lab_door_readers (id, space_id, label, key_hash) values (${id}, ${b.spaceId}, ${b.label}, ${keyHash(key)})`;
    await audit(req, 'door_reader_added', { id, spaceId: b.spaceId });
    return reply.status(201).send({ reader: { id, label: b.label }, key });
  });

  app.post<{ Params: { id: string } }>('/lab-access/readers/:id/key', manage, async (req) => {
    liveOnly();
    const id = ctx.parse(z.uuid(), req.params.id);
    const key = newDeviceKey(PREFIX, id);
    const [r] = await sql`update lab_door_readers set key_hash = ${keyHash(key)} where id = ${id} and active returning id`;
    if (!r) throw notFound('door reader');
    await audit(req, 'door_reader_key_created', { id });
    return { key };
  });

  /* The row stays, because the access log refers to it; its key stops working at once. */
  app.delete<{ Params: { id: string } }>('/lab-access/readers/:id', manage, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const [r] = await sql`update lab_door_readers set active = false where id = ${id} and active returning id`;
    if (!r) throw notFound('door reader');
    await audit(req, 'door_reader_removed', { id });
    return { ok: true };
  });

  /* What a reader calls. Publicly /api/campus/lab-access/door, with its key as a bearer token. */
  app.post('/lab-access/door', async (req) => {
    const key = /^Bearer (mdr_\S{1,200})$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    const id = deviceIdOf(PREFIX, key);
    const [reader] = id ? await sql`select id, space_id, key_hash from lab_door_readers where id = ${id} and active` : [];
    if (!reader || !keyMatches(key, reader.keyHash)) throw new HttpError(401, 'invalid_reader_key', 'This door reader key is not valid.');
    liveOnly();
    const { card } = ctx.parse(z.strictObject({ card: cardNumber }), req.body);
    await sql`update lab_door_readers set last_seen_at = now() where id = ${reader.id as string}`;
    const { user } = await call<{ user: Profile | null }>('user', '/internal/users/by-card', { body: { card } });
    const r = await attempt({ person: user, spaceId: String(reader.spaceId), at: new Date(), source: 'door_reader', readerId: String(reader.id), ip: req.ip });
    // The reader learns only what it needs: no name goes to the door.
    return { open: r.attempt.decision === 'allowed', reason: r.attempt.rule };
  });

  app.get('/internal/integrations', { preHandler: ctx.requireService }, async () => {
    if (simulateExternals()) return { items: [{ key: 'door_readers', state: 'simulated' }] };
    const [r] = await sql`select count(*)::int as n, max(last_seen_at) as seen, count(*) filter (where last_seen_at > now() - interval '7 days')::int as recent from lab_door_readers where active`;
    const n = r!.n as number;
    // A reader speaks only when a card is read, so a quiet week is the first sign that something is wrong.
    return { items: [{ key: 'door_readers', state: !n ? 'not_configured' : r!.recent ? 'connected' : 'unavailable', detail: r!.seen ? { devices: n, lastSeen: (r!.seen as Date).toISOString() } : { devices: n } }] };
  });
}
