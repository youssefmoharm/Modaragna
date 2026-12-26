import type { Camera, Settings } from './config.js';
import { hideAddresses } from './config.js';
import { CONFIDENCE } from './detect.js';
import { views, type View } from './frame.js';

export type Parts = {
  frame: (camera: Camera, detail: Settings['detail']) => Promise<Buffer>;
  count: (looks: View[], confidence: number) => Promise<number>;
  report: (camera: Camera, people: number) => Promise<void>;
  log: (line: string) => void;
};

/** Sends the number, and nothing else, to the platform. */
export const reporter =
  (server: string, get: typeof fetch = fetch): Parts['report'] =>
  async (camera, people) => {
    const res = await get(new URL('counters/report', server.endsWith('/') ? server : `${server}/`), {
      method: 'POST',
      headers: { authorization: `Bearer ${camera.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ people }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return;
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(`the platform refused the number: ${body?.error?.message ?? res.status}`);
  };

/**
 * Counts every camera once. Pictures arrive a few at a time while one is being counted, because waiting
 * for a camera takes longer than work. A camera that fails sends nothing: the platform then shows
 * its area as unavailable instead of a wrong number.
 */
export async function countAll(s: Settings, parts: Parts): Promise<{ counted: number; failed: number }> {
  const confidence = s.confidence ?? CONFIDENCE[s.detail];
  const queue = [...s.cameras];
  let turn = Promise.resolve();
  let counted = 0;
  let failed = 0;
  const worker = async () => {
    for (let camera = queue.shift(); camera; camera = queue.shift()) {
      const cam = camera;
      try {
        const raw = await parts.frame(cam, s.detail);
        const people = await new Promise<number>((resolve, reject) => {
          turn = turn.then(() => parts.count(views(raw, s.detail), confidence).then(resolve, reject));
        });
        await parts.report(cam, people);
        counted++;
        parts.log(`${cam.name}: ${people}`);
      } catch (err) {
        failed++;
        parts.log(`${cam.name}: not counted, ${hideAddresses((err as Error).message)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, s.cameras.length) }, worker));
  return { counted, failed };
}

/** Counts at the start of every interval until `stop` is aborted. A slow round delays the next one instead of piling up. */
export async function loop(s: Settings, parts: Parts, stop: AbortSignal) {
  while (!stop.aborted) {
    const started = Date.now();
    const r = await countAll(s, parts);
    const took = (Date.now() - started) / 1000;
    parts.log(`round finished in ${took.toFixed(1)} s: ${r.counted} counted, ${r.failed} not`);
    if (took > s.everySeconds) parts.log(`This computer cannot count ${s.cameras.length} cameras every ${s.everySeconds} s. Use "detail": "fast", fewer cameras, or more processor cores.`);
    const wait = Math.max(0, s.everySeconds * 1000 - (Date.now() - started));
    await new Promise<void>((r2) => {
      const timer = setTimeout(done, wait);
      function done() { clearTimeout(timer); stop.removeEventListener('abort', done); r2(); }
      stop.addEventListener('abort', done);
    });
  }
}

