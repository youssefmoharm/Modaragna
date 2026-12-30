import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { pipeline } from 'node:stream/promises';

/**
 * Sends a recording to an OpenAI-compatible speech-to-text address and returns the text.
 * The file is streamed, because a recording can be 2 GB. It uses node:http rather than fetch, which gives
 * up when no answer starts within five minutes; a long lecture takes a server far longer than that.
 */
export async function sendRecording(o: {
  url: string;
  filePath: string;
  fileName: string;
  size: number;
  fields: Record<string, string>;
  apiKey?: string;
  timeoutMinutes: number;
}): Promise<string> {
  const boundary = `modaragna-${randomUUID()}`;
  // Only the extension is sent: the name can hold anything, and the server does not need it.
  const name = `recording${/\.[a-z0-9]{1,5}$/i.exec(o.fileName)?.[0] ?? ''}`;
  const head = Buffer.from(
    Object.entries(o.fields).map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join('') +
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const signal = AbortSignal.timeout(o.timeoutMinutes * 60_000);
  const req = (o.url.startsWith('https:') ? https : http).request(o.url, {
    method: 'POST',
    signal,
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'content-length': head.length + o.size + tail.length,
      ...(o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {}),
    },
  });
  const answer = new Promise<{ status: number; body: string }>((resolve, reject) => {
    req.once('error', reject);
    req.once('response', (res) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.once('error', reject);
      res.once('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(parts).toString('utf8') }));
    });
  });
  // The send can fail because the server already answered; what the server said matters more.
  const send = pipeline(async function* () {
    yield head;
    yield* createReadStream(o.filePath);
    yield tail;
  }, req);
  send.catch(() => {});
  let res;
  try {
    res = await answer;
  } catch (err) {
    if (signal.aborted) throw new Error(`Transcription took longer than ${o.timeoutMinutes} minutes.`);
    throw new Error(`The transcription service could not be reached (${(err as { code?: string }).code ?? 'connection lost'}).`);
  }
  if (res.status !== 200) throw new Error(`Transcription service answered ${res.status}`);
  let text: unknown;
  try {
    text = (JSON.parse(res.body) as { text?: unknown }).text;
  } catch {
    /* handled below */
  }
  if (typeof text !== 'string') throw new Error('The transcription service sent an answer without text.');
  // Whisper puts one segment per line; the minutes read better as running text.
  return text.replace(/\s*\n\s*/g, ' ').trim();
}
