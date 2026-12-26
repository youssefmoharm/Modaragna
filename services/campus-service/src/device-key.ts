import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Private keys for devices: `<prefix>_<device id>_<random>`. Shown once; only the hash is stored. */
export const keyHash = (key: string) => createHash('sha256').update(key).digest('hex');
export const newDeviceKey = (prefix: string, id: string) => `${prefix}_${id.replaceAll('-', '')}_${randomBytes(32).toString('base64url')}`;
/** The device a key claims to belong to; keyMatches then proves it. */
export const deviceIdOf = (prefix: string, key: string) =>
  new RegExp(`^${prefix}_([0-9a-f]{32})_`).exec(key)?.[1]?.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') ?? null;
export const keyMatches = (key: string, hash: unknown) => typeof hash === 'string' && timingSafeEqual(Buffer.from(hash), Buffer.from(keyHash(key)));
