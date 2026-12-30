import type { Metadata } from 'next';
import Link from 'next/link';
import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight, Rows3, SlidersHorizontal } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch, tryServerFetch } from '@/lib/api-server';
import { campusDate, WEEK } from '@/lib/clock';
import { fill } from '@/lib/format';
import { addDays, isDay, period, weekdayOf, type View } from '@/lib/period';
import { pick } from '@/lib/pick';
import type { CalendarItem, Course, TimetableSession, Weekday } from '@/lib/types';
import { ImportCsv } from '@/components/admin/import-csv';
import { Button, ButtonLink, Field, PageHeader, Select, Tag, ui } from '@/components/ui';
import { TimetableBoard } from '@/components/timetable/board';
import type { Room } from '@/components/timetable/session-form';
import t9 from '@/components/timetable/timetable.module.css';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Timetable' };

const FILTERS = { course: 'courseId', instructor: 'instructorId', department: 'departmentId', building: 'buildingId', room: 'roomId', weekday: 'weekday', term: 'term' } as const;
type Key = keyof typeof FILTERS;
type Search = Partial<Record<Key | 'view' | 'date' | 'day' | 'simulate', string>>;
const UUID = /^[0-9a-f-]{36}$/i;
const VIEWS: { key: View; icon: typeof Rows3 }[] = [{ key: 'day', icon: Rows3 }, { key: 'week', icon: CalendarDays }, { key: 'month', icon: CalendarRange }];

export default async function TimetablePage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireRole('student', 'instructor', 'teaching_assistant', 'administrator');
  const { m, f, locale } = await getI18n();
  const t = m.schedule;
  const sp = await searchParams;
  const admin = me.role === 'administrator';
  const today = campusDate();
  const view: View = sp.view === 'day' || sp.view === 'month' ? sp.view : 'week';
  // A weekday on its own means the coming one, so older links to "?day=sun" still work.
  const coming = WEEK.includes(sp.day as Weekday) ? Array.from({ length: 7 }, (_, i) => addDays(today, i)).find((d) => weekdayOf(d) === sp.day) : undefined;
  const date = isDay(sp.date) ? sp.date : (coming ?? today);
  const { dates, prev, next } = period(view, date);

  const chosen: Partial<Record<Key, string>> = {};
  const q = new URLSearchParams({ from: dates[0]!, to: dates[dates.length - 1]! });
  for (const [k, field] of Object.entries(FILTERS) as [Key, string][]) {
    const v = sp[k]?.slice(0, 80);
    if (!v || (k === 'weekday' ? !WEEK.includes(v as Weekday) : k !== 'term' && !UUID.test(v))) continue;
    chosen[k] = v;
    q.set(field, v);
  }
  const count = Object.keys(chosen).length;

  const [calendar, sessions, courses, spaces, departments] = await Promise.all([
    serverFetch<{ items: CalendarItem[] }>('timetable', `/calendar?${q}`),
    serverFetch<{ items: TimetableSession[] }>('timetable', '/sessions'),
    admin ? serverFetch<{ items: Course[] }>('user', '/courses') : null,
    admin ? serverFetch<{ items: Room[] }>('campus', '/spaces') : null,
    admin ? tryServerFetch<{ items: { id: string; name: string; nameAr: string | null }[] }>('user', '/departments') : null,
  ]);
  const rooms = (spaces?.items ?? []).filter((r) => r.kind !== 'shared_area').sort((a, b) => `${a.buildingCode}${a.name}`.localeCompare(`${b.buildingCode}${b.name}`));

  const href = (o: { view?: View; date?: string; clear?: boolean }) => {
    const u = new URLSearchParams(o.clear ? {} : chosen);
    const v = o.view ?? view;
    const d = o.date ?? date;
    if (v !== 'week') u.set('view', v);
    if (d !== today) u.set('date', d);
    return u.size ? `/timetable?${u}` : '/timetable';
  };
  // The choices come from the reader's own classes; the administrator can also pick rooms and buildings that are empty.
  const options = (pairs: [string | null | undefined, string][]) => [...new Map(pairs.filter((x): x is [string, string] => !!x[0])).entries()].sort((a, b) => a[1].localeCompare(b[1], locale));
  const all = sessions.items;
  const lists: Partial<Record<Key, [string, string][]>> = {
    course: options((courses?.items.map((c) => [c.id, `${c.code} · ${pick(locale, c.title, c.titleAr)}`]) ?? all.map((x) => [x.courseId, x.course ? `${x.course.code} · ${pick(locale, x.course.title, x.course.titleAr)}` : ''])) as [string, string][]),
    instructor: options(all.map((x) => [x.instructorId, x.instructor ? pick(locale, x.instructor.fullName, x.instructor.fullNameAr) : ''])),
    ...(admin ? { department: options(departments?.items.map((d) => [d.id, pick(locale, d.name, d.nameAr)]) ?? []) } : {}),
    building: options(admin ? rooms.map((r) => [r.buildingId, pick(locale, r.buildingName ?? r.buildingCode, r.buildingNameAr)]) : all.map((x) => [x.room?.buildingId, x.room?.building ?? ''])),
    room: options(admin ? rooms.map((r) => [r.id, `${r.buildingCode} ${pick(locale, r.name, r.nameAr)}`]) : all.map((x) => [x.roomId, x.room ? `${x.room.building} ${pick(locale, x.room.name, x.room.nameAr)}` : ''])),
    weekday: WEEK.map((d) => [d, m.days[d]]),
    term: options(all.map((x) => [x.course?.term, x.course?.term ?? ''])),
  };
  const label: Record<Key, string> = { course: t.course, instructor: t.instructor, department: t.department, building: t.building, room: t.room, weekday: t.day, term: t.term };

  const inView = view === 'month' ? calendar.items.filter((x) => x.date.startsWith(date.slice(0, 7))) : calendar.items;
  const at = (d: string) => `${d}T12:00:00Z`;
  const title = view === 'day' ? f.weekdayDate(at(date)) : view === 'week' ? fill(t.range, { from: f.dateShort(at(dates[0]!)), to: f.date(at(dates[6]!)) }) : f.month(at(date));
  const now = view === 'day' ? t.todayBtn : view === 'week' ? t.thisWeek : t.thisMonth;

  return (
    <>
      <PageHeader
        title={m.timetable.title}
        lead={admin ? m.timetable.leadAdmin : me.role === 'student' ? m.timetable.leadStudent : me.role === 'teaching_assistant' ? m.timetable.leadTa : m.timetable.leadInstructor}
        actions={admin ? <><ButtonLink href="/timetable/changes">{t.history}</ButtonLink><ImportCsv kind="timetable" /></> : undefined}
      />
      <div className={s.stack}>
        <div className={t9.bar}>
          <nav className={ui.segmented} aria-label={m.views.view}>
            {VIEWS.map(({ key, icon: Icon }) => (
              <Link key={key} href={href({ view: key })} aria-current={view === key ? 'page' : undefined}>
                <Icon size={15} aria-hidden />
                {key === 'day' ? m.views.day : key === 'week' ? m.views.week : t.month}
              </Link>
            ))}
          </nav>
          <div className={t9.when}>
            <ButtonLink size="small" href={href({ date: prev })} aria-label={t.prev}><ChevronLeft size={16} aria-hidden className="flip-rtl" /></ButtonLink>
            <strong role="status">{title}</strong>
            <ButtonLink size="small" href={href({ date: next })} aria-label={t.next}><ChevronRight size={16} aria-hidden className="flip-rtl" /></ButtonLink>
            {dates.includes(today) && (view !== 'month' || today.startsWith(date.slice(0, 7))) ? null : <ButtonLink size="small" href={href({ date: today })}>{now}</ButtonLink>}
          </div>
          <p className={s.muted}>{fill(t.count, { classes: f.number(inView.filter((x) => x.kind === 'class').length), off: f.number(inView.filter((x) => x.cancelled).length), bookings: f.number(inView.filter((x) => x.kind === 'booking').length) })}</p>
        </div>
        <details className={t9.filterBox} open={count > 0}>
          <summary>
            <SlidersHorizontal size={16} aria-hidden />
            {t.filters}
            {count ? <Tag tone="info">{f.number(count)}</Tag> : null}
          </summary>
          <form method="get" action="/timetable" role="search" aria-label={t.filterLabel}>
            {view !== 'week' ? <input type="hidden" name="view" value={view} /> : null}
            {date !== today ? <input type="hidden" name="date" value={date} /> : null}
            {(Object.entries(lists) as [Key, [string, string][]][]).map(([k, list]) => (
              <Field key={k} label={label[k]} htmlFor={`tt-${k}`}>
                <Select id={`tt-${k}`} name={k} defaultValue={chosen[k] ?? ''} title={k === 'department' ? t.departmentHint : undefined}>
                  <option value="">{t.any}</option>
                  {list.map(([v, text]) => (
                    <option key={v} value={v}>{text}</option>
                  ))}
                </Select>
              </Field>
            ))}
            <div className={s.row}>
              <Button type="submit" variant="primary">{t.apply}</Button>
              {count ? <ButtonLink href={href({ clear: true })} variant="ghost">{t.clear}</ButtonLink> : null}
            </div>
          </form>
        </details>
        <TimetableBoard
          key={`${view}${date}${q}`}
          view={view}
          items={calendar.items}
          dates={dates}
          month={date.slice(0, 7)}
          today={today}
          dayHref={Object.fromEntries(dates.map((d) => [d, href({ view: 'day', date: d })]))}
          filtered={count > 0}
          manage={admin ? { sessions: all, courses: courses?.items ?? [], rooms } : undefined}
          tryId={sp.simulate}
        />
      </div>
    </>
  );
}
