import { stat } from 'node:fs/promises';
import { sendRecording } from './speech.js';
import { readSlides } from './slides.js';
import { simulateExternals, transcriptionConfigured, minutesContent, type MinutesContent } from '@modaragna/contracts';
import { generateBuiltin } from './builtin.js';
import { hasArabic } from './text.js';

/** IASR — speech recognition. Whisper when configured; otherwise the transcript is supplied or simulated. */
export type Transcript = { text: string; language: string; source: 'whisper' | 'provided' | 'simulated' | 'slides' };

const WHISPER_API_LIMIT = 25 * 1024 * 1024;

export async function transcribe(opts: {
  filePath: string;
  fileName: string;
  provided: string | null;
  simulatedText: () => string;
  env?: Record<string, string | undefined>;
}): Promise<Transcript> {
  const env = opts.env ?? process.env;
  if (opts.provided && opts.provided.trim().length > 40) return { text: opts.provided.trim(), language: detect(opts.provided), source: 'provided' };
  if (/\.pdf$/i.test(opts.fileName)) {
    const text = await readSlides(opts.filePath);
    return { text, language: detect(text), source: 'slides' };
  }
  // Unset values arrive as empty strings from .env files, so an empty ASR_URL means none.
  const url = env.ASR_URL || 'https://api.openai.com/v1/audio/transcriptions';
  if (transcriptionConfigured(env)) {
    const { size } = await stat(opts.filePath);
    if (!env.ASR_URL && size > WHISPER_API_LIMIT)
      throw new Error('The hosted Whisper API accepts files up to 25 MB. Configure ASR_URL with a self-hosted Whisper server for longer recordings, or attach a transcript.');
    const text = await sendRecording({
      url,
      filePath: opts.filePath,
      fileName: opts.fileName,
      size,
      fields: { model: env.ASR_MODEL || 'whisper-1', response_format: 'json' },
      // The hosted key belongs to OpenAI; a server in ASR_URL never sees it.
      apiKey: env.ASR_URL ? env.ASR_API_KEY : env.OPENAI_API_KEY,
      // NFR3 asks for minutes within 15 minutes; a server without a graphics card needs longer.
      timeoutMinutes: Number(env.ASR_TIMEOUT_MINUTES) || 14,
    });
    if (!text) throw new Error('No speech was recognised in this recording. Attach a transcript instead.');
    return { text, language: detect(text), source: 'whisper' };
  }
  if (!simulateExternals(env)) throw new Error('No transcript was attached, and speech-to-text is not set up on this installation.');
  const text = opts.simulatedText();
  return { text, language: detect(text), source: 'simulated' };
}

function detect(text: string): string {
  const ar = (text.match(/[؀-ۿ]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  if (ar && latin) return ar > latin * 0.15 && latin > ar * 0.15 ? 'mixed' : ar > latin ? 'ar' : 'en';
  return ar ? 'ar' : 'en';
}

/** ILLM — minutes generation. Claude when ANTHROPIC_API_KEY is set; otherwise the built-in extractive generator. */
export async function generateMinutes(
  transcript: string,
  meta: { title: string; course: string },
  env: Record<string, string | undefined> = process.env,
): Promise<{ content: MinutesContent; generator: 'claude' | 'builtin' }> {
  if (env.ANTHROPIC_API_KEY) {
    try {
      return { content: await withClaude(transcript, meta, env), generator: 'claude' };
    } catch {
      // Fall back rather than leave the instructor with nothing; the generator is shown in the app.
    }
  }
  return { content: generateBuiltin(transcript), generator: 'builtin' };
}

type State = { key: string; state: 'connected' | 'simulated' | 'not_configured' | 'unavailable'; detail?: Record<string, string | number> };
/** Asks each outside system now. No recording or text is sent; "connected" means it answered this check. */
export async function integrationStates(env: Record<string, string | undefined> = process.env): Promise<State[]> {
  const answers = (url: string, headers: Record<string, string> = {}) =>
    fetch(url, { headers, signal: AbortSignal.timeout(5000) }).then((r) => r.status, () => 0);
  const speech = async (): Promise<State> => {
    if (!transcriptionConfigured(env)) return { key: 'transcription', state: simulateExternals(env) ? 'simulated' : 'not_configured' };
    const host = new URL(env.ASR_URL || 'https://api.openai.com/').origin;
    // Any answer, even "not found", shows the server is there. The address is asked without the recording endpoint's key.
    const status = await answers(host);
    return { key: 'transcription', state: status && status < 500 ? 'connected' : 'unavailable', detail: { host: new URL(host).host } };
  };
  const writer = async (): Promise<State> => {
    if (!env.ANTHROPIC_API_KEY) return { key: 'lecture_ai', state: 'not_configured' };
    const status = await answers('https://api.anthropic.com/v1/models', { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' });
    return { key: 'lecture_ai', state: status === 200 ? 'connected' : 'unavailable', detail: { host: 'api.anthropic.com' } };
  };
  return Promise.all([speech(), writer()]);
}

async function withClaude(transcript: string, meta: { title: string; course: string }, env: Record<string, string | undefined>): Promise<MinutesContent> {
  const lang = hasArabic(transcript) ? 'the language mix used in the lecture (Arabic and English)' : 'English';
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: env.ANTHROPIC_MODEL ?? 'claude-sonnet-5-5',
      max_tokens: 4000,
      system:
        'You write lecture minutes for university students. Use only facts stated in the transcript, which may be the text of the slides. Never add outside knowledge. ' +
        'Reply with one JSON object and nothing else: {"summary": string, "keyConcepts": string[], "actionItems": string[], ' +
        '"quiz": [{"question": string, "options": string[4], "answerIndex": number}]}. Give 5 to 8 quiz questions.',
      messages: [{ role: 'user', content: `Course: ${meta.course}\nLecture: ${meta.title}\nWrite in ${lang}.\n\nTranscript:\n${transcript.slice(0, 150_000)}` }],
    }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`LLM answered ${res.status}`);
  const body = (await res.json()) as { content: { type: string; text?: string }[] };
  const text = body.content.find((c) => c.type === 'text')?.text ?? '';
  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  return minutesContent.parse(JSON.parse(json));
}
