import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hideAddresses, parseSettings } from '../src/config.js';
import { people, toTensor, unique } from '../src/detect.js';
import { frameBytes, INPUT, LARGE, readFrame, views } from '../src/frame.js';
import { countAll, loop, reporter, type Parts } from '../src/run.js';

const cam = (n: number, url = `rtsp://viewer:secret@10.0.0.${n}/live`) => ({ name: `Camera ${n}`, url, key: `mdk_${n}` });
const conf = (cameras = [cam(1)], over = {}) => parseSettings(JSON.stringify({ detail: 'fast', cameras, ...over }));

describe('settings', () => {
  it('fills in sensible values', () => {
    expect(parseSettings(JSON.stringify({ cameras: [cam(1)] }))).toMatchObject({ everySeconds: 60, detail: 'normal' });
  });
  it('explains what is wrong', () => {
    expect(() => parseSettings('{')).toThrow(/not valid JSON/);
    expect(() => conf([{ ...cam(1), url: '10.0.0.1' }])).toThrow(/cameras.0.url: must start with rtsp/);
    expect(() => conf([{ ...cam(1), key: 'abc' }])).toThrow(/mdk_/);
    expect(() => conf([])).toThrow(/cameras/);
    expect(() => conf([cam(1), { ...cam(2), key: 'mdk_1' }])).toThrow(/share a key/);
  });
  it('never shows a camera password', () => {
    expect(hideAddresses('rtsp://viewer:secret@10.0.0.1/live: 401 Unauthorized')).toBe('rtsp://… 401 Unauthorized');
  });
});

describe('reading a picture', () => {
  it('cuts the raw picture into the whole and 4 overlapping parts', () => {
    const raw = Buffer.alloc(frameBytes('normal'));
    raw[(INPUT * LARGE + 0) * 3] = 11; // first pixel of the enlarged picture
    raw[raw.length - 1] = 22; // its last pixel
    const v = views(raw, 'normal');
    expect(v.map((x) => [x.x.toFixed(1), x.y.toFixed(1), x.size.toFixed(1)])).toEqual([['0.0', '0.0', '1.0'], ['0.0', '0.0', '0.6'], ['0.4', '0.0', '0.6'], ['0.0', '0.4', '0.6'], ['0.4', '0.4', '0.6']]);
    expect(v[1]!.rgb[0]).toBe(11);
    expect(v[4]!.rgb.at(-1)).toBe(22);
    expect(() => views(raw.subarray(1), 'normal')).toThrow(/incomplete/);
  });
  it('gives the detector channels first, from 0 to 1', () => {
    const rgb = Buffer.alloc(INPUT * INPUT * 3);
    rgb.set([255, 51, 0], 0);
    const t = toTensor(rgb);
    expect([t[0], t[INPUT * INPUT]!.toFixed(1), t[2 * INPUT * INPUT]]).toEqual([1, '0.2', 0]);
  });

  const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
  it.skipIf(!hasFfmpeg)('takes one picture from a video, and reports a camera that does not answer', async () => {
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'counter-')), 'a.mp4');
    spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=red:size=320x180:rate=5', '-t', '1', '-pix_fmt', 'yuv420p', file]);
    for (const detail of ['fast', 'normal'] as const) {
      const v = views(await readFrame(cam(1, pathToFileURL(file).href), detail), detail);
      for (const { rgb } of v) expect(rgb[0]! > 200 && rgb[1]! < 40).toBe(true);
    }
    await expect(readFrame(cam(1, 'http://viewer:secret@127.0.0.1:9/x.jpg'), 'fast')).rejects.toThrow(/^(?!.*secret)/);
    await expect(readFrame(cam(1), 'fast', 50, 'sleep')).rejects.toThrow();
  });
});

describe('counting', () => {
  // 80 classes per box: [person score, box]; a "chair" gets its score in another class.
  const answer = (items: { score: number; cls?: number; box: number[] }[]) => {
    const logits = new Float32Array(items.length * 80).fill(-9);
    items.forEach((it, i) => { logits[i * 80 + (it.cls ?? 0)] = it.score; });
    return [logits, new Float32Array(items.flatMap((i) => i.box))] as const;
  };
  const whole = { x: 0, y: 0, size: 1 };

  it('counts people only, and only sure ones', () => {
    const [l, b] = answer([{ score: 3, box: [0.5, 0.5, 0.1, 0.3] }, { score: -1, box: [0.2, 0.5, 0.1, 0.3] }, { score: 5, cls: 56, box: [0.8, 0.5, 0.1, 0.1] }]);
    expect(people(l, b, whole, 0.5)).toHaveLength(1);
  });
  it('places a person from an enlarged part, and leaves out one cut by its inner border', () => {
    const [l, b] = answer([{ score: 3, box: [0.5, 0.5, 0.2, 0.2] }, { score: 3, box: [0.95, 0.5, 0.1, 0.2] }, { score: 3, box: [0.05, 0.5, 0.1, 0.2] }]);
    const found = people(l, b, { x: 0, y: 0, size: 0.6 }, 0.5);
    expect(found).toHaveLength(2); // the outer border of the picture is not a cut
    expect(found[0]!.x0).toBeCloseTo(0.24);
    expect(found[0]!.x1).toBeCloseTo(0.36);
  });
  it('counts a person seen in two views once, and two people side by side twice', () => {
    const p = (x0: number, score = 0.9) => ({ p: score, x0, y0: 0.2, x1: x0 + 0.1, y1: 0.6 });
    expect(unique([p(0.3), p(0.305, 0.7)])).toHaveLength(1);
    expect(unique([p(0.3), p(0.36)])).toHaveLength(2);
    expect(unique([p(0.3), { p: 0.6, x0: 0.31, y0: 0.2, x1: 0.39, y1: 0.35 }])).toHaveLength(1); // head and shoulders of the same person
  });
});

describe('a round', () => {
  const setup = (over: Partial<Parts> = {}) => {
    const sent: [string, number][] = [];
    const lines: string[] = [];
    const parts: Parts = {
      frame: async () => Buffer.alloc(frameBytes('fast')),
      count: async () => 7,
      report: async (c, n) => void sent.push([c.name, n]),
      log: (l) => lines.push(l),
      ...over,
    };
    return { sent, lines, parts };
  };

  it('counts every camera, one at a time, and goes on when one fails', async () => {
    let busy = 0;
    const { sent, lines, parts } = setup({
      frame: async (c) => {
        if (c.name === 'Camera 2') throw new Error(`${c.url}: Connection refused`);
        return Buffer.alloc(frameBytes('fast'));
      },
      count: async () => {
        expect(++busy).toBe(1);
        await new Promise((r) => setTimeout(r, 5));
        busy--;
        return 3;
      },
    });
    expect(await countAll(conf([1, 2, 3, 4, 5, 6].map((n) => cam(n))), parts)).toEqual({ counted: 5, failed: 1 });
    expect(sent.map(([n]) => n)).not.toContain('Camera 2');
    expect(lines.find((l) => l.includes('Camera 2'))).toBe('Camera 2: not counted, rtsp://… Connection refused');
  });

  it('keeps counting after the detector fails once', async () => {
    let n = 0;
    const { sent, parts } = setup({ count: async () => { if (n++ === 0) throw new Error('out of memory'); return 2; } });
    expect(await countAll(conf([cam(1), cam(2)]), parts)).toEqual({ counted: 1, failed: 1 });
    expect(sent).toEqual([['Camera 2', 2]]);
  });

  it('repeats until it is stopped, and says when the computer is too slow', async () => {
    const stop = new AbortController();
    const { sent, lines, parts } = setup({ report: async () => { sent.push(['x', 1]); } });
    const s = { ...conf(), everySeconds: 0.02 };
    parts.count = async () => { await new Promise((r) => setTimeout(r, 30)); return 1; };
    setTimeout(() => stop.abort(), 100);
    await loop(s, parts, stop.signal);
    expect(sent.length).toBeGreaterThan(1);
    expect(lines.join()).toContain('cannot count 1 cameras');
  });

  it('sends only the number, signed with the key of the counter', async () => {
    const got: { url?: string; auth?: string; body: string }[] = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c)).on('end', () => {
        got.push({ url: req.url, auth: req.headers.authorization, body });
        const ok = req.headers.authorization === 'Bearer mdk_1';
        res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify(ok ? { ok: true } : { error: { message: 'This counter key is not valid.' } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const send = reporter(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/occupancy`);
    await send(cam(1), 12);
    expect(got[0]).toEqual({ url: '/api/occupancy/counters/report', auth: 'Bearer mdk_1', body: '{"people":12}' });
    await expect(send(cam(2), 12)).rejects.toThrow('This counter key is not valid.');
    server.close();
  });
});
