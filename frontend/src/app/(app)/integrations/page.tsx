import type { Metadata } from 'next';
import { CircleCheck, CircleDashed, CircleX, FlaskConical } from 'lucide-react';
import { can, INTEGRATION_STATES, type Integration, type IntegrationState } from '@modaragna/contracts';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { Empty, PageHeader, Panel, Stat, StatGrid, Tag, ui, type Tone } from '@/components/ui';
import { AutoRefresh } from '@/components/auto-refresh';
import { RetryEvents } from '@/components/platform/retry';
import p from '@/components/platform/platform.module.css';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Integrations' };

type Data = {
  items: Integration[];
  services: { service: string; ok: boolean; failures: number; latencyMs: number | null; lastOkAt: string | null; checkedAt: string; error: string | null }[];
  events: { service: string; waiting: number | null; dead: number | null; lastError: string | null }[];
  mail: { waiting: number; failed: number; sentToday: number };
  push: { waiting: number; failed: number; sentToday: number };
};
const TONE: Record<IntegrationState, Tone> = { connected: 'ok', simulated: 'info', not_configured: 'neutral', unavailable: 'bad' };
const ICON = { connected: CircleCheck, simulated: FlaskConical, not_configured: CircleDashed, unavailable: CircleX } as const;

export default async function IntegrationsPage() {
  const me = await requireRole('administrator', 'it_administrator');
  const { m, f } = await getI18n();
  const t = m.integrations;
  const words = t as Record<string, string>;
  const svc = m.homes as Record<string, string>;
  const d = await serverFetch<Data>('notification', '/integrations');
  const name = (x: string) => svc[`svc_${x}`] ?? x;
  return (
    <>
      <AutoRefresh seconds={60} />
      <PageHeader title={t.title} lead={t.lead} />
      <div className={s.stack}>
        <StatGrid label={t.systems}>
          {INTEGRATION_STATES.map((x) => {
            const n = d.items.filter((i) => i.state === x).length;
            return <Stat key={x} label={t[`state_${x}`]} tone={x === 'unavailable' ? 'bad' : 'neutral'} value={f.number(n)} note={t[`why_${x}`]} />;
          })}
        </StatGrid>
        <Panel title={t.systems} description={t.systemsLead} flush>
          <ul className={p.systems}>
            {d.items.map((i) => {
              const Icon = ICON[i.state];
              return (
                <li key={i.key}>
                  <header>
                    <h3>{words[`name_${i.key}`] ?? i.key}</h3>
                    <Tag tone={TONE[i.state]} icon={<Icon size={14} aria-hidden />}>{t[`state_${i.state}`]}</Tag>
                  </header>
                  <p>{words[`does_${i.key}`]}</p>
                  <small>
                    {words[`why_${i.state}_${i.key}`] ?? t[`why_${i.state}`]}
                    {i.detail?.lastSync ? ` ${fill(t.lastSync, { when: f.relative(i.detail.lastSync) })}` : ''}
                  </small>
                </li>
              );
            })}
          </ul>
        </Panel>
        <div className={s.colsEven}>
          <Panel title={t.services} description={t.servicesLead} flush>
            {d.services.length ? (
              <div className={ui.tableWrap} tabIndex={0}>
                <table className={ui.table}>
                  <thead><tr><th>{t.service}</th><th>{m.common.status}</th><th className={ui.num}>{t.answer}</th><th>{t.lastOk}</th></tr></thead>
                  <tbody>
                    {d.services.map((x) => (
                      <tr key={x.service}>
                        <td><span className={ui.cellMain}>{name(x.service)}</span>{x.error ? <span className={ui.cellSub} dir="ltr">{x.error}</span> : null}</td>
                        <td><Tag tone={x.ok ? 'ok' : 'bad'} icon={x.ok ? <CircleCheck size={14} aria-hidden /> : <CircleX size={14} aria-hidden />}>{x.ok ? t.ok : t.failing}</Tag></td>
                        <td className={ui.num}>{x.latencyMs === null ? '—' : fill(m.homes.ms, { n: f.number(x.latencyMs) })}</td>
                        <td>{x.lastOkAt ? f.relative(x.lastOkAt) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title={t.noChecks} />
            )}
          </Panel>
          <div className={s.stack}>
            <Panel title={t.events} description={t.eventsLead} flush>
              <div className={ui.tableWrap} tabIndex={0}>
                <table className={ui.table}>
                  <thead><tr><th>{t.service}</th><th className={ui.num}>{t.waiting}</th><th className={ui.num}>{t.stuck}</th><th><span className="visually-hidden">{m.common.actions}</span></th></tr></thead>
                  <tbody>
                    {d.events.map((x) => (
                      <tr key={x.service}>
                        <td><span className={ui.cellMain}>{name(x.service)}</span>{x.lastError ? <span className={ui.cellSub} dir="ltr">{x.lastError}</span> : null}</td>
                        <td className={ui.num}>{x.waiting === null ? t.unknown : f.number(x.waiting)}</td>
                        <td className={ui.num}>{x.dead === null ? t.unknown : x.dead > 0 ? <Tag tone="bad">{f.number(x.dead)}</Tag> : f.number(0)}</td>
                        <td>{x.dead && can(me.role, 'cameras.manage') ? <RetryEvents service={x.service} /> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
            <StatGrid label={t.mail}>
              <Stat label={t.mailSent} value={f.number(d.mail.sentToday)} note={t.mail} />
              <Stat label={t.mailWaiting} value={f.number(d.mail.waiting)} note={t.mail} />
              <Stat label={t.mailFailed} tone="bad" value={f.number(d.mail.failed)} note={t.mail} />
            </StatGrid>
            <StatGrid label={t.push}>
              <Stat label={t.mailSent} value={f.number(d.push.sentToday)} note={t.push} />
              <Stat label={t.mailWaiting} value={f.number(d.push.waiting)} note={t.push} />
              <Stat label={t.mailFailed} tone="bad" value={f.number(d.push.failed)} note={t.push} />
            </StatGrid>
          </div>
        </div>
      </div>
    </>
  );
}
