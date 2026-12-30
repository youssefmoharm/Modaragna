import type { Metadata } from 'next';
import Link from 'next/link';
import { CalendarDays, CalendarX2, Rows3 } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import type { Course, TimetableSession } from '@/lib/types';
import { ImportCsv } from '@/components/admin/import-csv';
import { Empty, PageHeader, Panel, ui } from '@/components/ui';
import { WeekGrid } from '@/components/timetable/week-grid';
import { DayView } from '@/components/timetable/day-view';
import { campusNow, toMinutes, WEEK } from '@/lib/clock';
import { fill } from '@/lib/format';
import type { Weekday } from '@/lib/types';
import s from '../pages.module.css';
import { TimetableEditor, type Room } from '@/components/timetable/editor';

export const metadata: Metadata = { title: 'Timetable' };

export default async function TimetablePage({ searchParams }: { searchParams: Promise<{ view?: string; day?: string }> }) {
  const me = await requireRole('student', 'instructor', 'teaching_assistant', 'administrator');
  const { m, f } = await getI18n();
  const { items } = await serverFetch<{ items: TimetableSession[] }>('timetable', '/sessions');

  if (me.role === 'administrator') {
    const [courses, spaces] = await Promise.all([
      serverFetch<{ items: Course[] }>('user', '/courses'),
      serverFetch<{ items: (Room & { kind: string })[] }>('campus', '/spaces'),
    ]);
    const rooms = spaces.items.filter((r) => r.kind !== 'shared_area').sort((a, b) => `${a.buildingCode}${a.name}`.localeCompare(`${b.buildingCode}${b.name}`));
    return (
      <>
        <PageHeader title={m.timetable.title} lead={m.timetable.leadAdmin} actions={<ImportCsv kind="timetable" />} />
        <TimetableEditor sessions={items} courses={courses.items} rooms={rooms} />
      </>
    );
  }

  const sp = await searchParams;
  const view = sp.view === 'day' ? 'day' : 'week';
  const day = WEEK.includes(sp.day as Weekday) ? (sp.day as Weekday) : campusNow().weekday;
  const hours = items.reduce((n, x) => n + toMinutes(x.endTime) - toMinutes(x.startTime), 0) / 60;
  return (
    <>
      <PageHeader title={m.timetable.title} lead={me.role === 'student' ? m.timetable.leadStudent : me.role === 'teaching_assistant' ? m.timetable.leadTa : m.timetable.leadInstructor} />
      {items.length === 0 ? (
        <Panel>
          <Empty icon={<CalendarX2 size={28} aria-hidden />} title={m.timetable.empty} />
        </Panel>
      ) : (
        <div className={s.stack}>
          <div className={s.spread}>
            <nav className={ui.segmented} aria-label={m.views.view}>
              <Link href="/timetable" aria-current={view === 'week' ? 'page' : undefined}>
                <CalendarDays size={15} aria-hidden />
                {m.views.week}
              </Link>
              <Link href="/timetable?view=day" aria-current={view === 'day' ? 'page' : undefined}>
                <Rows3 size={15} aria-hidden />
                {m.views.day}
              </Link>
            </nav>
            <p className={s.muted}>{fill(m.views.weekHours, { classes: f.number(items.length), hours: f.number(hours) })}</p>
          </div>
          {view === 'day' ? <DayView sessions={items} day={day} /> : <WeekGrid sessions={items} />}
        </div>
      )}
    </>
  );
}
