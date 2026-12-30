import { getI18n } from '@/i18n/server';
import { ui } from '@/components/ui';

type Json = Record<string, unknown>;
const HIDDEN = /token|password|hash|secret|key$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

/** What an entry of the audit log changed: old and new values side by side, then the reason and any other facts. */
export async function AuditDetail({ detail }: { detail: Json | null }) {
  const { m } = await getI18n();
  if (!detail) return null;
  const name = (k: string) => m.audit.fields[k] ?? k;
  const say = (v: unknown): string => (v === null || v === undefined || v === '' ? '—' : v === true ? '✓' : v === false ? '✗' : Array.isArray(v) ? v.map(say).join(', ') : isObject(v) ? Object.entries(v).map(([k, x]) => `${name(k)} ${say(x)}`).join(', ') : String(v));
  // Older entries call the two sides "from" and "to".
  const { before: b, after: a, from, to, ...rest } = detail;
  const pair = isObject(b) || isObject(a) ? [b, a] : isObject(from) && isObject(to) ? [from, to] : null;
  const before = pair && isObject(pair[0]) ? pair[0] : {};
  const after = pair && isObject(pair[1]) ? pair[1] : {};
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !HIDDEN.test(k) && !UUID.test(String(before[k] ?? after[k])) && JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null));
  const facts = Object.entries({ ...(pair ? {} : { from, to }), ...rest }).filter(([k, v]) => v !== undefined && v !== null && v !== '' && !HIDDEN.test(k) && !UUID.test(String(Array.isArray(v) ? (v[0] ?? '') : v)) && k !== 'fields');
  return (
    <>
      {changed.map((k) => (
        <span key={k} className={ui.cellSub}>
          {name(k)}: <bdi>{k in before ? <del>{say(before[k])}</del> : null}</bdi> <bdi>{k in after ? <ins style={{ textDecoration: 'none', color: 'var(--text)' }}>{say(after[k])}</ins> : null}</bdi>
        </span>
      ))}
      {facts.length ? (
        <span className={ui.cellSub} style={{ overflowWrap: 'anywhere' }}>
          {facts.map(([k, v]) => `${name(k)}: \u2068${say(v).slice(0, 160)}\u2069`).join(' · ')}
        </span>
      ) : null}
    </>
  );
}
