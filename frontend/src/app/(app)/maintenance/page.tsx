import type { Metadata } from 'next';
import { Hammer, Repeat, TriangleAlert, Wrench } from 'lucide-react';
import Link from 'next/link';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { PageHeader, Panel, Stat, StatGrid, ui } from '@/components/ui';
import { ReportFault, TicketList, type RoomOption, type Ticket } from '@/components/maintenance/tickets';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Maintenance' };

const FILTERS = ['open', 'resolved', 'all'] as const;

export default async function MaintenancePage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const me = await requireRole('instructor', 'teaching_assistant', 'administrator', 'facility_manager', 'it_administrator');
  const { m, f } = await getI18n();
  const sp = await searchParams;
  const status = (FILTERS as readonly string[]).includes(sp.status ?? '') ? (sp.status as (typeof FILTERS)[number]) : 'open';
  const seesAll = me.role === 'it_administrator' || me.role === 'administrator';
  const [list, open, rooms] = await Promise.all([
    serverFetch<{ items: Ticket[]; repeatThreshold: { count: number; days: number } }>('campus', `/maintenance?status=${status}`),
    serverFetch<{ items: Ticket[] }>('campus', '/maintenance?status=open'),
    serverFetch<{ items: RoomOption[] }>('campus', '/spaces'),
  ]);
  const rep = list.repeatThreshold;
  const repeated = new Set(open.items.filter((t) => t.recentReports >= rep.count).map((t) => `${t.spaceId}|${t.equipmentId ?? ''}`));
  return (
    <>
      <PageHeader title={m.maint.title} lead={seesAll ? m.maint.lead : m.maint.leadMine} actions={<ReportFault rooms={rooms.items} />} />
      <div className={s.stack}>
        <StatGrid>
          <Stat label={m.maint.statOpen} icon={<Wrench size={17} />} value={f.number(open.items.length)} />
          <Stat label={m.maint.statHigh} icon={<TriangleAlert size={17} />} tone="bad" value={f.number(open.items.filter((t) => t.priority === 'high').length)} />
          <Stat label={m.maint.statProgress} icon={<Hammer size={17} />} value={f.number(open.items.filter((t) => t.status === 'in_progress').length)} />
          <Stat label={m.maint.statRepeat} icon={<Repeat size={17} />} tone="warn" value={f.number(repeated.size)} note={fill(m.maint.statRepeatNote, { n: rep.count, days: rep.days })} />
        </StatGrid>
        <nav className={ui.segmented} aria-label={m.maint.title} style={{ justifySelf: 'start' }}>
          {FILTERS.map((x) => (
            <Link key={x} href={`/maintenance?status=${x}`} aria-current={x === status ? 'page' : undefined}>
              {m.maint[`filter_${x}`]}
            </Link>
          ))}
        </nav>
        <Panel flush>
          <TicketList items={list.items} canManage={me.role === 'it_administrator'} repeat={rep} />
        </Panel>
      </div>
    </>
  );
}
