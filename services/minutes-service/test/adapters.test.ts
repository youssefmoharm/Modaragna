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
});
