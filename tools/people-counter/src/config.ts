import { z } from 'zod';

const camera = z.object({
  /** Only for the log. */
  name: z.string().trim().min(1).max(80),
  /** What the camera offers: an RTSP stream or a still picture over HTTP. */
  url: z.string().regex(/^(rtsps?|https?|file):\/\/\S+$/, 'must start with rtsp://, rtsps://, http://, https:// or file://'),
  /** The key made for this counter on the Cameras screen. */
  key: z.string().regex(/^mdk_\S+$/, 'must be the counter key that starts with mdk_'),
});

export const settings = z.object({
  /** Address of the platform's counting service. */
  server: z.url().optional(),
  everySeconds: z.number().int().min(10).max(170).default(60),
  /**
   * "normal" also looks at 4 enlarged parts of the picture, which finds small and distant people.
   * "fast" looks once and takes about a quarter of the time.
   */
  detail: z.enum(['normal', 'fast']).default('normal'),
  /** How sure the detector must be. Raise it if furniture is counted; lower it if people are missed. */
  confidence: z.number().min(0.1).max(0.95).optional(),
  cameras: z.array(camera).min(1).max(200),
});
export type Settings = z.infer<typeof settings>;
export type Camera = Settings['cameras'][number];

export function parseSettings(text: string): Settings {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`The settings file is not valid JSON: ${(err as Error).message}`);
  }
  const r = settings.safeParse(raw);
  if (!r.success) throw new Error(`The settings file has a problem:\n${r.error.issues.map((i) => `  ${i.path.join('.') || 'file'}: ${i.message}`).join('\n')}`);
  const keys = new Set(r.data.cameras.map((c) => c.key));
  if (keys.size !== r.data.cameras.length) throw new Error('Two cameras share a key. Create one counter per camera on the Cameras screen; the area gets their sum.');
  return r.data;
}

/** Camera addresses often contain a password, so nothing from an address is ever logged. */
export const hideAddresses = (text: string) => text.replace(/\b(rtsps?|https?|file):\/\/\S+/g, '$1://…');
