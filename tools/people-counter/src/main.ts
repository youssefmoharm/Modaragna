import { readFile } from 'node:fs/promises';
import { parseSettings } from './config.js';
import { loadDetector } from './detect.js';
import { readFrame } from './frame.js';
import { countAll, loop, reporter, type Parts } from './run.js';

// node dist/main.js [--once] [--dry-run]
//   --once      count every camera one time, then stop
//   --dry-run   print the numbers without sending them, to compare with what you see
const flags = new Set(process.argv.slice(2));
const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const file = process.env.COUNTER_SETTINGS ?? 'cameras.json';
const text = await readFile(file, 'utf8').catch(() => fail(`No settings file at ${file}. Copy cameras.example.json, then fill in your cameras.`));
const s = await Promise.resolve().then(() => parseSettings(text)).catch((err: Error) => fail(err.message));
const server = process.env.COUNTER_SERVER || s.server;
if (!server && !flags.has('--dry-run')) fail('Set "server" in the settings file, for example https://campus.example.edu/api/occupancy');
const parts: Parts = {
  frame: readFrame,
  count: await loadDetector(process.env.COUNTER_MODEL ?? 'model.onnx', Number(process.env.COUNTER_THREADS) || undefined),
  report: flags.has('--dry-run') ? async () => {} : reporter(server!),
  log,
};
if (flags.has('--once')) {
  const { failed } = await countAll(s, parts);
  process.exit(failed ? 1 : 0);
}
const stop = new AbortController();
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => stop.abort());
log(`counting ${s.cameras.length} camera(s) every ${s.everySeconds} s`);
await loop(s, parts, stop.signal);
