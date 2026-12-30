import { spawn } from 'node:child_process';
import type { Camera, Settings } from './config.js';
import { hideAddresses } from './config.js';

/** Side of the square picture that the detector reads. */
export const INPUT = 640;
/** The enlarged parts overlap by a fifth, so a person on a seam is whole in at least one of them. */
export const PART = 0.6;
/** Side of the picture from which the 4 parts are cut without scaling again. */
export const LARGE = Math.round(INPUT / PART);

export type Detail = Settings['detail'];
/** One look at the picture: raw RGB bytes, and where it lies in the whole picture (0 to 1). */
export type View = { rgb: Buffer; x: number; y: number; size: number };

/** The filter puts the whole picture on top and the larger one below it, in one raw image. */
const filterFor = (detail: Detail) =>
  detail === 'fast'
    ? `scale=${INPUT}:${INPUT},format=rgb24`
    : `split[a][b];[a]scale=${INPUT}:${INPUT},pad=${LARGE}:${INPUT}[whole];[b]scale=${LARGE}:${LARGE}[large];[whole][large]vstack,format=rgb24`;
export const frameBytes = (detail: Detail) => (detail === 'fast' ? INPUT * INPUT : LARGE * (INPUT + LARGE)) * 3;

/** Cuts the raw image into the views for the detector. */
export function views(raw: Buffer, detail: Detail): View[] {
  if (raw.length !== frameBytes(detail)) throw new Error('The camera sent an incomplete picture.');
  if (detail === 'fast') return [{ rgb: raw, x: 0, y: 0, size: 1 }];
  const cut = (left: number, top: number) => {
    const rgb = Buffer.allocUnsafe(INPUT * INPUT * 3);
    for (let row = 0; row < INPUT; row++) {
      const at = ((top + row) * LARGE + left) * 3;
      raw.copy(rgb, row * INPUT * 3, at, at + INPUT * 3);
    }
    return rgb;
  };
  const far = LARGE - INPUT;
  const parts = [[0, 0], [far, 0], [0, far], [far, far]] as const;
  return [{ rgb: cut(0, 0), x: 0, y: 0, size: 1 }, ...parts.map(([x, y]) => ({ rgb: cut(x, INPUT + y), x: x / LARGE, y: y / LARGE, size: INPUT / LARGE }))];
}

/** Takes one picture. It goes from ffmpeg into memory and is never written to disk (FR 4.3). */
export function readFrame(camera: Camera, detail: Detail, timeoutMs = 20_000, ffmpeg = 'ffmpeg'): Promise<Buffer> {
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error'];
  if (/^rtsps?:/.test(camera.url)) args.push('-rtsp_transport', 'tcp');
  args.push('-i', camera.url, '-map', '0:v:0', '-frames:v', '1', '-vf', filterFor(detail), '-f', 'rawvideo', 'pipe:1');
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let said = '';
    const timer = setTimeout(() => {
      said = 'no picture in time';
      p.kill('SIGKILL');
    }, timeoutMs);
    p.stdout.on('data', (c: Buffer) => chunks.push(c));
    p.stderr.on('data', (c: Buffer) => { if (said.length < 500) said += c; });
    p.on('error', (err) => { clearTimeout(timer); reject(err); });
    p.on('close', () => {
      clearTimeout(timer);
      const raw = Buffer.concat(chunks);
      if (raw.length === frameBytes(detail)) resolve(raw);
      else reject(new Error(hideAddresses(said.trim().split('\n').at(-1) || 'the camera sent no picture')));
    });
  });
}
