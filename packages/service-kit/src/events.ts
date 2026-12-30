import { randomUUID } from 'node:crypto';
import type { DomainEventInput } from '@modaragna/contracts';
import type { Db } from './db.js';
import { every } from './jobs.js';
import type { ServiceContext } from './server.js';

/** Tries over about 8 hours, then the event is set aside (a dead letter) for a person to look at. */
export const MAX_EVENT_ATTEMPTS = 12;
/** 5 s, 10 s, 20 s … up to an hour between tries. */
export const retryDelaySeconds = (attempts: number): number => Math.min(3600, 5 * 2 ** Math.max(0, attempts - 1));
const KEEP_DELIVERED_DAYS = 7;

export type Outbox = {
  /**
   * Saves an event next to the change that caused it. Pass the open transaction: then the event exists
   * exactly when the change does, even if this process stops a moment later.
   */
  emit: (db: Db, event: DomainEventInput) => Promise<void>;
  /** Call after the transaction: sends what is waiting without making the caller wait. */
  kick: () => void;
  /** Sends every event that is due and returns how many were delivered. */
  flush: () => Promise<number>;
};

/**
 * A transactional outbox. Events wait in the service's own `event_outbox` table and are delivered to the
 * notification service at least once; the event id lets the receiver count each one once.
 */
export function createOutbox(ctx: ServiceContext, opts: { jobs?: boolean } = {}): Outbox {
  const { app, sql, call } = ctx;

  const emit: Outbox['emit'] = async (db, event) => {
    const id = event.id ?? randomUUID();
    const body = { ...event, id, occurredAt: event.occurredAt ?? new Date().toISOString() };
    // Text, not jsonb: the reader's column transform would rename the keys inside a jsonb value.
    await db`insert into event_outbox (id, type, body) values (${id}, ${event.type}, ${JSON.stringify(body)})`;
  };

  let running: Promise<number> | null = null;
  const send = async () => {
    let delivered = 0;
    for (;;) {
      // Taking a row moves its next try ahead, so two replicas never send the same event at once
      // and no transaction stays open during the network call.
      const due = await sql`
        update event_outbox set attempts = attempts + 1, next_at = now() + interval '60 seconds'
        where id in (select id from event_outbox where delivered_at is null and dead_at is null and next_at <= now()
                     order by seq limit 20 for update skip locked)
        returning id, seq, body, attempts`;
      if (!due.length) return delivered;
      for (const row of [...due].sort((a, b) => Number(a.seq) - Number(b.seq))) {
        const attempts = Number(row.attempts);
        try {
          await call('notification', '/internal/events', { body: JSON.parse(String(row.body)) });
          await sql`update event_outbox set delivered_at = now(), last_error = null where id = ${row.id as string}`;
          delivered++;
        } catch (err) {
          const message = (err as Error).message.slice(0, 300);
          await sql`
            update event_outbox set last_error = ${message}, next_at = now() + make_interval(secs => ${retryDelaySeconds(attempts)}),
              dead_at = ${attempts >= MAX_EVENT_ATTEMPTS ? sql`now()` : null}
            where id = ${row.id as string}`;
          app.log.warn({ err: message, eventId: row.id, attempts }, 'event not delivered, will try again');
        }
      }
    }
  };
  const flush = () => (running ??= send().finally(() => (running = null)));
  const kick = () => void flush().catch((err) => app.log.error({ err }, 'event delivery failed'));

  /* What the notification service checks, and the way to send dead letters again. */
  const svc = { preHandler: ctx.requireService };
  app.get('/internal/outbox', svc, async () => {
    const [r] = await sql`
      select count(*) filter (where delivered_at is null and dead_at is null)::int as waiting,
             count(*) filter (where dead_at is not null)::int as dead,
             min(created_at) filter (where delivered_at is null and dead_at is null) as oldest,
             (select last_error from event_outbox where last_error is not null order by seq desc limit 1) as last_error
      from event_outbox`;
    return r;
  });
  app.post('/internal/outbox/retry', svc, async () => {
    const rows = await sql`update event_outbox set dead_at = null, attempts = 0, next_at = now() where dead_at is not null returning id`;
    kick();
    return { retried: rows.length };
  });

  if (opts.jobs !== false) {
    every(sql, `outbox.${ctx.name}`, 10, async () => void (await flush()), app.log);
    every(sql, `outbox.cleanup.${ctx.name}`, 6 * 3600, async () => void (await sql`delete from event_outbox where delivered_at < now() - make_interval(days => ${KEEP_DELIVERED_DAYS})`), app.log, false);
  }
  return { emit, kick, flush };
}
