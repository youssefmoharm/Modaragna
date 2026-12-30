import Link from 'next/link';
import { CalendarX2, Clock, MapPin, QrCode, UserRound, Users, Video } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { campusNow, TEACHING_WEEK, toMinutes, WEEK } from '@/lib/clock';
import { courseColor } from '@/lib/course-color';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { TimetableSession, Weekday } from '@/lib/types';
import { Empty, Panel, Tag } from '@/components/ui';
import s from './timetable.module.css';

/** One weekday at a time: a card per class with everything about it, and a strip of days to move between. */
export async function DayView({ sessions, day }: { sessions: TimetableSession[]; day: Weekday }) {
  const { m, locale } = await getI18n();
  const t = m.views;
  const now = campusNow();
  const days = sessions.some((x) => x.weekday === 'fri') || day === 'fri' ? WEEK : TEACHING_WEEK;
  const list = sessions.filter((x) => x.weekday === day).sort((a, b) => a.startTime.localeCompare(b.startTime));
  return (
    <>
      <nav className={s.dayTabs} aria-label={t.pickDay}>
        {days.map((d) => {
          const n = sessions.filter((x) => x.weekday === d).length;
          return (
            <Link key={d} href={`/timetable?view=day&day=${d}`} aria-current={d === day ? 'page' : undefined} data-today={d === now.weekday}>
              <strong>{m.days[d]}</strong>
              <span>{d === now.weekday ? `${t.today} · ` : ''}{fill(t.classes, { n })}</span>
            </Link>
          );
        })}
      </nav>
      {list.length === 0 ? (
        <Panel>
          <Empty icon={<CalendarX2 size={24} aria-hidden />} title={fill(t.noClassesOn, { day: m.days[day] })} />
        </Panel>
      ) : (
        <ul className={s.cards}>
          {list.map((x) => {
            const start = toMinutes(x.startTime);
            const end = toMinutes(x.endTime);
            const today = day === now.weekday;
            return (
              <li key={x.id} style={courseColor(x.course.code)}>
                <p className={s.cardTime}>
                  <strong>{x.startTime}</strong>
                  <span>{x.endTime}</span>
                </p>
                <div className={s.cardBody}>
                  <div className={s.cardHead}>
                    <div>
                      <span className={s.cardCode}>{x.course.code}</span>
                      <h2>{pick(locale, x.course.title, x.course.titleAr)}</h2>
                    </div>
                    {today && now.minutes >= start && now.minutes < end ? <Tag tone="info">{m.today.inProgress}</Tag> : today && now.minutes >= end ? <Tag>{m.today.finished}</Tag> : null}
                  </div>
                  <ul className={s.cardFacts}>
                    <li>
                      <MapPin size={15} aria-hidden />
                      {x.room.building} {pick(locale, x.room.name, x.room.nameAr)}
                    </li>
                    <li>
                      <UserRound size={15} aria-hidden />
                      {pick(locale, x.instructor.fullName, x.instructor.fullNameAr)}
                    </li>
                    <li>
                      <Clock size={15} aria-hidden />
                      {fill(t.minutes, { n: end - start })}
                    </li>
                    <li>
                      <Users size={15} aria-hidden />
                      {fill(t.enrolled, { n: x.course.enrolled })}
                    </li>
                    <li>
                      {x.room.hasAttendanceCamera ? <Video size={15} aria-hidden /> : <QrCode size={15} aria-hidden />}
                      {x.room.hasAttendanceCamera ? m.teaching.method_face_recognition : m.teaching.method_qr_code}
                    </li>
                  </ul>
                  <Link href={`/map?building=${x.room.building}`} className={s.mapLink}>{t.showOnMap}</Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
