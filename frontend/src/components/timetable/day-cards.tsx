'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { MapPin, QrCode, UserRound, Users, Video } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { campusNow, toMinutes } from '@/lib/clock';
import { courseColor } from '@/lib/course-color';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { CalendarItem } from '@/lib/types';
import { Button, Tag } from '@/components/ui';
import s from './timetable.module.css';

/** One date: a card per class with everything about it. */
export function DayCards({ items, isToday, onSelect }: { items: CalendarItem[]; isToday: boolean; onSelect: (x: CalendarItem) => void }) {
  const { m, locale } = useI18n();
  const t = m.views;
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(campusNow().minutes);
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, []);
  return (
    <ul className={s.cards}>
      {items.map((x) => {
        const start = toMinutes(x.startTime);
        const end = toMinutes(x.endTime);
        const state = !isToday || now === null ? null : now >= end ? 'over' : now >= start ? 'on' : null;
        return (
          <li key={x.id} style={courseColor(x.course?.code)} data-off={!!x.cancelled}>
            <p className={s.cardTime}>
              <strong>{x.startTime}</strong>
              <span>{x.endTime}</span>
            </p>
            <div className={s.cardBody}>
              <div className={s.cardHead}>
                <div>
                  <span className={s.cardCode}>{x.course?.code ?? m.schedule.booking}</span>
                  <h2>{x.course ? pick(locale, x.course.title, x.course.titleAr) : x.purpose}</h2>
                </div>
                {x.cancelled ? <Tag tone="bad">{m.schedule.off}</Tag> : state === 'on' ? <Tag tone="info">{m.today.inProgress}</Tag> : state === 'over' ? <Tag>{m.today.finished}</Tag> : x.kind === 'booking' ? <Tag>{m.schedule.booking}</Tag> : null}
              </div>
              {x.cancelled ? <p dir="auto">{x.cancelled.reason}</p> : null}
              <ul className={s.cardFacts}>
                {x.room ? (
                  <li>
                    <MapPin size={15} aria-hidden />
                    {x.room.building} {pick(locale, x.room.name, x.room.nameAr)}
                    <Link href={`/map?building=${x.room.building}`}>{t.showOnMap}</Link>
                  </li>
                ) : null}
                {x.instructor ? (
                  <li>
                    <UserRound size={15} aria-hidden />
                    {pick(locale, x.instructor.fullName, x.instructor.fullNameAr)}
                  </li>
                ) : null}
                {x.course ? (
                  <li>
                    <Users size={15} aria-hidden />
                    {fill(t.enrolled, { n: x.course.enrolled })}
                  </li>
                ) : null}
                {x.kind === 'class' && x.room ? (
                  <li>
                    {x.room.hasAttendanceCamera ? <Video size={15} aria-hidden /> : <QrCode size={15} aria-hidden />}
                    {x.room.hasAttendanceCamera ? m.teaching.method_face_recognition : m.teaching.method_qr_code}
                  </li>
                ) : null}
              </ul>
              <Button size="small" onClick={() => onSelect(x)}>{m.schedule.detail}</Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
