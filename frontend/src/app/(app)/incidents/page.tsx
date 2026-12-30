import type { Metadata } from 'next';
import { DoorClosed, Hourglass, ShieldAlert, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { getI18n } from '@/i18n/server';
import { getPlatform, requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { PageHeader, Panel, Stat, StatGrid, ui } from '@/components/ui';
import { IncidentList } from '@/components/labs/incidents';
import type { Incident } from '@/components/labs/types';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Access incidents' };

const FILTERS = ['open', 'resolved', 'all'] as const;

export default async function IncidentsPage({ searchParams }: { searchParams: Promise<{ status?: string; open?: string }> }) {
  const me = await requireRole('it_administrator', 'administrator');
  const { m, f } = await getI18n();
  const sp = await searchParams;
  const status = (FILTERS as readonly string[]).includes(sp.status ?? '') ? (sp.status as (typeof FILTERS)[number]) : 'open';
  const [{ items }, sum] = await Promise.all([
    serverFetch<{ items: Incident[] }>('campus', `/incidents?status=${status}`),
    serverFetch<{ openIncidents: number; highIncidents: number; denied7d: number; pendingGrants: number }>('campus', '/lab-access/summary'),
  ]);
  return (
    <>
      <PageHeader title={m.labs.incidentsTitle} lead={(await getPlatform()).simulated ? m.labs.incidentsLead : m.live.incidentsLead} />
      <div className={s.stack}>
        <StatGrid>
          <Stat label={m.labs.statOpen} icon={<ShieldAlert size={17} />} value={f.number(sum.openIncidents)} />
          <Stat label={m.labs.statHigh} icon={<TriangleAlert size={17} />} tone="bad" value={f.number(sum.highIncidents)} />
          <Stat label={m.labs.statDenied7} icon={<DoorClosed size={17} />} tone="warn" value={f.number(sum.denied7d)} />
          <Stat label={m.labs.statPending} icon={<Hourglass size={17} />} tone="neutral" value={f.number(sum.pendingGrants)} />
        </StatGrid>
        <nav className={ui.segmented} aria-label={m.labs.incidentsTitle} style={{ justifySelf: 'start' }}>
          {FILTERS.map((x) => (
            <Link key={x} href={`/incidents?status=${x}`} aria-current={x === status ? 'page' : undefined}>
              {m.labs[`filter_${x}`]}
            </Link>
          ))}
        </nav>
        <Panel flush>
          <IncidentList items={items} canManage={me.role === 'it_administrator'} openId={sp.open} />
        </Panel>
      </div>
    </>
  );
}
