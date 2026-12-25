import type { Metadata } from 'next';
import { CalendarDays } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch, tryServerFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { TimetableSession } from '@/lib/types';
import { ButtonLink, Empty, PageHeader, Panel, Stat } from '@/components/ui';
import type { Lab } from '@/components/labs/types';
import type { RoomRequest } from '@/components/requests/types';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'My overview' };

const WEEK = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'] as const;

/** Instructors' and TAs' own summary: only their classes, their requests and their lab access. */
export default async function OverviewPage() {
  const me = await requireRole('instructor', 'teaching_assistant');
  const { m, f, locale } = await getI18n();
  const t = m.overview;
  const [sessions, requests, labs, unread] = await Promise.all([
    serverFetch<{ items: TimetableSession[] }>('timetable', '/sessions'),
    serverFetch<{ items: RoomRequest[] }>('timetable', '/requests'),
    serverFetch<{ items: Lab[] }>('campus', '/lab-access/labs'),
    tryServerFetch<{ unread: number }>('notification', '/unread-count'),
  ]);
  const open = requests.items.filter((r) => r.status === 'pending' || r.status === 'alternative_offered').length;
  const allowed = labs.items.filter((l) => l.now?.decision === 'allowed').length;
  const byDay = WEEK.map((d) => ({ day: d, items: sessions.items.filter((x) => x.weekday === d) })).filter((d) => d.items.length);

  return (
    <>
      <PageHeader title={t.title} lead={t.lead} actions={<ButtonLink href="/requests" variant="primary">{t.newRequest}</ButtonLink>} />
      <div className={s.stack}>
        <div className={s.kpis}>
          <Stat label={`${t.myRequests}: ${t.openReq}`} value={f.number(open)} />
          <Stat label={`${t.myRequests}: ${t.approvedReq}`} value={f.number(requests.items.filter((r) => r.status === 'approved').length)} />
          <Stat label={`${t.myRequests}: ${t.rejectedReq}`} value={f.number(requests.items.filter((r) => r.status === 'rejected').length)} />
          <Stat label={t.labsAllowedNow} value={f.number(allowed)} note={fill(t.labsTotal, { n: labs.items.length })} />
          <Stat label={t.unread} value={f.number(unread?.unread ?? 0)} />
        </div>
        <div className={s.colsEven}>
          <Panel title={t.week} id="week" flush actions={<ButtonLink href="/timetable" size="small">{m.nav.timetable}</ButtonLink>}>
            {byDay.length ? (
              <ul className={s.list}>
                {byDay.map((d) =>
                  d.items.map((x) => (
                    <li key={x.id} className={s.spread}>
                      <span>
                        <span className={s.itemTitle}>{x.course.code}</span>{' '}
                        <span className={s.muted}>
                          {m.days[d.day]} {x.startTime}–{x.endTime}
                        </span>
                      </span>
                      <span className={s.muted}>
                        {`${x.room.building} · ${pick(locale, x.room.name, x.room.nameAr)}`} · {fill(t.seats, { n: x.room.capacity })}
                      </span>
                    </li>
                  )),
                )}
              </ul>
            ) : (
              <Empty icon={<CalendarDays size={28} aria-hidden />} title={t.noClasses} />
            )}
          </Panel>
          <Panel title={t.labsNow} id="labs" flush actions={<ButtonLink href="/lab-access" size="small">{t.openLabs}</ButtonLink>}>
            <ul className={s.list}>
              {labs.items.map((l) => (
                <li key={l.id} className={s.spread}>
                  <span>{`${l.building} · ${pick(locale, l.name, l.nameAr)}`}</span>
                  <span className={s.muted}>{l.now ? (l.now.decision === 'allowed' ? m.labs.nowAllowed : m.labs[`rule_${l.now.rule}`]) : '—'}</span>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    </>
  );
}
