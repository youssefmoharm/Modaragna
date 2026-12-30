import Link from 'next/link';
import { CalendarCheck2, CalendarX2, QrCode } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { tryServerFetch } from '@/lib/api-server';
import { campusDate } from '@/lib/clock';
import { fill } from '@/lib/format';
import { addDays } from '@/lib/period';
import { pick } from '@/lib/pick';
import type { CalendarItem } from '@/lib/types';
import { Panel } from '@/components/ui';
import { Feed, type FeedItem } from './parts';
import s from '@/app/(app)/pages.module.css';

/** What differs from the usual week in the next two: classes called off and rooms booked once. */
export async function Reminders({ open = [] }: { open?: { id: string; course: string }[] }) {
  const { m, f, locale } = await getI18n();
  const t = m.homes;
  const today = campusDate();
  const cal = await tryServerFetch<{ items: CalendarItem[] }>('timetable', `/calendar?from=${today}&to=${addDays(today, 14)}`);
  const place = (x: CalendarItem) => (x.room ? `${x.room.building} ${pick(locale, x.room.name, x.room.nameAr)}` : '');
  const items: FeedItem[] = [
    ...open.map((o) => ({ key: o.id, icon: <QrCode size={15} />, tone: 'info' as const, title: fill(t.remOpen, { course: o.course }), href: `/attendance/scan?o=${o.id}` })),
    ...(cal?.items ?? []).flatMap((x): FeedItem[] => {
      const when = `${f.weekdayDate(`${x.date}T12:00:00Z`)}, ${x.startTime}`;
      const href = `/timetable?view=day&date=${x.date}`;
      if (x.cancelled) return [{ key: `${x.id}${x.date}`, icon: <CalendarX2 size={15} />, tone: 'warn', title: fill(t.remOff, { course: x.course?.code ?? '' }), sub: `${when} · ${x.cancelled.reason}`, href }];
      if (x.kind === 'booking') return [{ key: x.id, icon: <CalendarCheck2 size={15} />, tone: 'ok', title: fill(t.remBooking, { what: x.course?.code ?? x.purpose ?? '' }), sub: `${when} · ${place(x)}`, href }];
      return [];
    }),
  ];
  return (
    <Panel title={t.reminders} actions={<Link href="/timetable?view=month" className={s.small}>{m.nav.timetable}</Link>} flush={items.length > 0}>
      {items.length ? <Feed items={items.slice(0, 5)} /> : <p className={s.muted}>{t.remindersNone}</p>}
    </Panel>
  );
}
