import 'server-only';
import { SERVICES, serviceUrl, type ServiceName } from '@modaragna/contracts';

export type ServiceHealth = { name: Exclude<ServiceName, 'externals'>; ok: boolean; ms: number };

/** Asks every service for its health and times the answer. A service that does not answer within 2.5 seconds counts as down. */
export async function servicesHealth(): Promise<ServiceHealth[]> {
  const names = (Object.keys(SERVICES) as ServiceName[]).filter((n): n is ServiceHealth['name'] => n !== 'externals');
  return Promise.all(
    names.map(async (name) => {
      const started = performance.now();
      const ok = await fetch(`${serviceUrl(name)}/health`, { cache: 'no-store', signal: AbortSignal.timeout(2500) })
        .then((r) => r.ok)
        .catch(() => false);
      return { name, ok, ms: Math.round(performance.now() - started) };
    }),
  );
}
