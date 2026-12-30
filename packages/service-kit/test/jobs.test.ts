import { describe, expect, it, vi } from 'vitest';
import { every } from '../src/jobs.js';
import type { Sql } from '../src/db.js';

/** A pool of `max` connections that hands them out in order and makes later callers wait, like the real one. */
function pool(max: number) {
  let free = max;
  const waiting: (() => void)[] = [];
  const take = () => (free > 0 ? (free--, Promise.resolve()) : new Promise<void>((r) => waiting.push(r)));
  const give = () => (waiting.length ? waiting.shift()!() : free++);
  return {
    take,
    give,
    sql: { reserve: async () => (await take(), Object.assign(async () => [{ ok: true }], { release: give })) } as unknown as Sql,
  };
}

describe('scheduled jobs', () => {
  it('finish when more of them are due at once than the pool has connections', async () => {
    vi.useFakeTimers();
    const p = pool(3);
    const done: string[] = [];
    // Every job holds its lock's connection and needs a second one for its work.
    for (const name of ['a', 'b', 'c', 'd'])
      every(p.sql, name, 60, async () => {
        await p.take();
        done.push(name);
        p.give();
      });
    await vi.advanceTimersByTimeAsync(1500);
    vi.useRealTimers();
    expect(done).toEqual(['a', 'b', 'c', 'd']);
  });

  it('go on after one of them fails', async () => {
    vi.useFakeTimers();
    const p = pool(2);
    const done = vi.fn(async () => undefined);
    const log = { info: vi.fn(), error: vi.fn() };
    every(p.sql, 'broken', 60, async () => { throw new Error('no'); }, log);
    every(p.sql, 'next', 60, done, log);
    await vi.advanceTimersByTimeAsync(1500);
    vi.useRealTimers();
    expect(log.error).toHaveBeenCalledOnce();
    expect(done).toHaveBeenCalledOnce();
  });
});
