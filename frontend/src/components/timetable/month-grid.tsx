'use client';

import Link from 'next/link';
import { useI18n } from '@/i18n/client';
import { WEEK } from '@/lib/clock';
import { courseColor } from '@/lib/course-color';
import { fill, makeFormat } from '@/lib/format';
import type { CalendarItem } from '@/lib/types';
import s from './timetable.module.css';

const SHOWN = 4;

/** Six weeks at a glance. A day opens on its own page, a class opens its details. */
export function MonthGrid({ items, dates, month, today, dayHref, onSelect }: { items: CalendarItem[]; dates: string[]; month: string; today: string; dayHref: Record<string, string>; onSelect: (x: CalendarItem) => void }) {
  const { m, locale } = useI18n();
  const f = makeFormat(locale);
  return (
    <ol className={s.month}>
      {WEEK.map((d) => (
        <li key={d} className={s.monthHead} aria-hidden>
          {m.days[d]}
        </li>
      ))}
      {dates.map((date) => {
        const list = items.filter((x) => x.date === date);
        const full = f.weekdayDate(`${date}T12:00:00Z`);
        return (
          <li key={date} className={s.monthDay} data-today={date === today} data-out={date.slice(0, 7) !== month} data-empty={list.length === 0}>
            <Link href={dayHref[date]!} className={s.monthDate} aria-label={full} aria-current={date === today ? 'date' : undefined}>
              {Number(date.slice(8))} <span>{full}</span>
            </Link>
            {list.slice(0, SHOWN).map((x) => (
              <button key={x.id} type="button" className={s.monthItem} data-off={!!x.cancelled} style={courseColor(x.course?.code)} onClick={() => onSelect(x)}>
                <span>
                  {x.startTime} {x.course?.code ?? m.schedule.booking}
                </span>{' '}
                {x.cancelled ? <em>{m.schedule.off}</em> : null}
              </button>
            ))}
            {list.length > SHOWN ? (
              <Link href={dayHref[date]!} className={s.monthMore}>
                {fill(m.schedule.more, { n: list.length - SHOWN })}
              </Link>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
