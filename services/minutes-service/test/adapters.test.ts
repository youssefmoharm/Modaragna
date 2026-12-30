import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { transcribe } from '../src/adapters.js';

const base = { filePath: '/nope', fileName: 'a.mp3', simulatedText: () => 'sample' };

describe('transcribe', () => {
  it('uses the sample transcript only in a demo', async () => {
    expect((await transcribe({ ...base, provided: null, env: {} })).source).toBe('simulated');
    // An empty ASR_URL from a .env file means "not configured".
    expect((await transcribe({ ...base, provided: null, env: { ASR_URL: '', OPENAI_API_KEY: '' } })).source).toBe('simulated');
  });

  it('never invents a transcript in a live installation', async () => {
    const env = { SIMULATE_EXTERNALS: 'false' };
    await expect(transcribe({ ...base, provided: null, env })).rejects.toThrow(/No transcript/);
    expect((await transcribe({ ...base, provided: 'A real transcript, long enough to be useful to students.', env })).source).toBe('provided');
  });

  it('streams the recording to a self-hosted server and never sends it the OpenAI key', async () => {
    const filePath = path.join(mkdtempSync(path.join(tmpdir(), 'asr-')), 'rec');
    const audio = Buffer.alloc(3_000_000, 7);
    writeFileSync(filePath, audio);
    let status = 200;
    let seen: { auth?: string; body: Buffer } | undefined;
    const server = createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on('data', (c) => parts.push(c)).on('end', () => {
        seen = { auth: req.headers.authorization, body: Buffer.concat(parts) };
        res.writeHead(status).end(JSON.stringify({ text: ' Today we study\n graphs. \n' }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const env = { SIMULATE_EXTERNALS: 'false', ASR_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/audio/transcriptions`, OPENAI_API_KEY: 'secret' };
    const run = () => transcribe({ ...base, filePath, fileName: 'a "b".mp3', provided: null, env });
    try {
      expect(await run()).toEqual({ text: 'Today we study graphs.', language: 'en', source: 'whisper' });
      expect(seen!.auth).toBeUndefined();
      expect(seen!.body.includes(audio)).toBe(true);
      expect(seen!.body.toString('latin1')).toContain('name="file"; filename="recording.mp3"');
      status = 500;
      await expect(run()).rejects.toThrow('Transcription service answered 500');
    } finally {
      server.close();
    }
    await expect(run()).rejects.toThrow(/could not be reached/);
  });
});

describe('integration states', () => {
  it('says simulated or not set up without asking anyone, and unavailable when nothing answers', async () => {
    const { integrationStates } = await import('../src/adapters.js');
    const state = async (env: Record<string, string>) => Object.fromEntries((await integrationStates(env)).map((i) => [i.key, i.state]));
    expect(await state({ SIMULATE_EXTERNALS: 'true' })).toEqual({ transcription: 'simulated', lecture_ai: 'not_configured' });
    expect(await state({ SIMULATE_EXTERNALS: 'false' })).toEqual({ transcription: 'not_configured', lecture_ai: 'not_configured' });
    expect(await state({ ASR_URL: 'http://127.0.0.1:9/v1' })).toMatchObject({ transcription: 'unavailable' });
  });
});
