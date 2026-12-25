import type { Metadata } from 'next';
import Link from 'next/link';
import { BookOpen, CalendarX2, CheckCircle2, MapPin, QrCode, UserRound, Video } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { campusNow, TEACHING_WEEK, toMinutes, WEEK } from '@/lib/clock';
import { courseColor } from '@/lib/course-color';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { AttendanceRecord, Course, OpenOccurrence, PublishedMinutesItem, TimetableSession } from '@/lib/types';
import { ButtonLink, Empty, Panel, Tag } from '@/components/ui';
import { AttendanceDots } from '@/components/attendance/dots';
import s from '../pages.module.css';
import d from './today.module.css';

export const metadata: Metadata = { title: 'Today' };

export default async function TodayPage() {
  const me = await requireRole('student');
  const { m, f, locale } = await getI18n();
  const [courses, sessions, open, minutes, mine] = await Promise.all([
    serverFetch<{ items: Course[] }>('user', '/courses'),
    serverFetch<{ items: TimetableSession[] }>('timetable', '/sessions'),
    serverFetch<{ items: OpenOccurrence[] }>('attendance', '/now'),
    serverFetch<{ items: PublishedMinutesItem[] }>('minutes', '/published'),
    serverFetch<{ records: AttendanceRecord[]; heldPerCourse: { courseId: string; held: number }[] }>('attendance', '/mine'),
  ]);
  const courseById = new Map(courses.items.map((c) => [c.id, c]));
  const now = campusNow();
  // Every weekly class with how many days ahead it next happens, soonest first.
  const todayIndex = WEEK.indexOf(now.weekday);
  const upcoming = sessions.items
    .map((x) => {
      const days = (WEEK.indexOf(x.weekday) - todayIndex + 7) % 7;
      return { x, days: days === 0 && toMinutes(x.endTime) <= now.minutes ? 7 : days };
    })
    .sort((a, b) => a.days - b.days || a.x.startTime.localeCompare(b.x.startTime));
  const next = upcoming[0];
  const onNow = next?.days === 0 && toMinutes(next.x.startTime) <= now.minutes;
  const startsAt = next ? Date.now() + (next.days * 1440 + toMinutes(next.x.startTime) - now.minutes) * 60_000 : 0;
  const weekDays = sessions.items.some((x) => x.weekday === 'fri') ? WEEK : TEACHING_WEEK;
  const firstName = pick(locale, me.fullName, me.fullNameAr).split(' ')[0];

  const presentBy = new Map<string, number>();
  for (const r of mine.records) if (r.status === 'present') presentBy.set(r.courseId, (presentBy.get(r.courseId) ?? 0) + 1);

  return (
    <>
      <section className={d.hero}>
        <div className={d.greeting}>
          <h1>{fill(m.home.hello, { name: firstName ?? '' })}</h1>
          <p>{f.weekdayDate(new Date())}</p>
        </div>
        {next ? (
          <div className={d.next}>
            <p className={d.nextLabel}>{onNow ? m.home.nowOn : m.home.nextClass}</p>
            <p className={d.nextTitle}>{pick(locale, next.x.course.title, next.x.course.titleAr)}</p>
            <p className={d.nextWhen}>
              <strong>
                {next.x.startTime}–{next.x.endTime}
              </strong>
              <span>{next.days === 0 ? m.home.today : next.days === 1 ? m.home.tomorrow : m.days[next.x.weekday]}</span>
              {next.days === 0 ? <span>{onNow ? fill(m.home.until, { time: next.x.endTime }) : f.relative(startsAt)}</span> : null}
            </p>
            <ul className={d.nextMeta}>
              <li>{next.x.course.code}</li>
              <li>
                <MapPin size={16} aria-hidden />
                {next.x.room.building} {pick(locale, next.x.room.name, next.x.room.nameAr)}
              </li>
              <li>
                <UserRound size={16} aria-hidden />
                {pick(locale, next.x.instructor.fullName, next.x.instructor.fullNameAr)}
              </li>
            </ul>
          </div>
        ) : (
          <p className={d.nextTitle}>{m.home.noClasses}</p>
        )}
      </section>
      <div className={s.cols}>
        <div className={s.stack}>
          <Panel title={m.today.openNow} description={open.items.length === 0 ? m.today.openNowEmpty : undefined} className={open.items.length === 0 ? d.last : undefined} flush>
            {open.items.length === 0 ? null : (
              <ul className={s.list}>
                {open.items.map((o) => {
                  const c = courseById.get(o.courseId);
                  return (
                    <li key={o.id}>
                      <div className={s.spread}>
                        <div>
                          <div className={s.itemTitle}>{c ? `${c.code} · ${pick(locale, c.title, c.titleAr)}` : o.courseId}</div>
                          <div className={s.itemMeta}>{fill(m.today.endsAt, { time: f.time(o.endsAt) })}</div>
                        </div>
                        {o.status === 'present' ? (
                          <Tag tone="ok" icon={<CheckCircle2 size={14} aria-hidden />}>
                            {m.today.recorded}
                          </Tag>
                        ) : o.method === 'qr_code' ? (
                          <ButtonLink href={`/attendance/scan?o=${o.id}`} variant="primary" size="small">
                            <QrCode size={16} aria-hidden />
                            {m.today.scan}
                          </ButtonLink>
                        ) : (
                          <span className={s.muted} style={{ maxWidth: '32ch' }}>
                            <Video size={14} aria-hidden style={{ verticalAlign: '-2px', marginInlineEnd: 6 }} />
                            {m.today.faceRoom}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          <Panel title={m.home.week} actions={<Link href="/timetable" className={s.small}>{m.nav.timetable}</Link>}>
            {sessions.items.length === 0 ? (
              <Empty icon={<CalendarX2 size={28} aria-hidden />} title={m.home.noClasses} />
            ) : (
              <ol className={d.week}>
                {weekDays.map((day) => {
                  const list = sessions.items.filter((x) => x.weekday === day).sort((a, b) => a.startTime.localeCompare(b.startTime));
                  return (
                    <li key={day} data-today={day === now.weekday} data-free={list.length === 0}>
                      <h3>
                        {m.days[day]}
                        {day === now.weekday ? <span className={d.todayMark}>{m.home.today}</span> : null}
                      </h3>
                      {list.length === 0 ? <span className={d.free} aria-hidden>—</span> : null}
                      {list.map((x) => {
                        const live = day === now.weekday && now.minutes >= toMinutes(x.startTime) && now.minutes < toMinutes(x.endTime);
                        const over = day === now.weekday && now.minutes >= toMinutes(x.endTime);
                        return (
                          <div key={x.id} className={d.cls} style={courseColor(x.course.code)}>
                            <strong>{x.startTime}</strong>
                            <span>{x.course.code}</span>
                            <span>
                              {x.room.building} {pick(locale, x.room.name, x.room.nameAr)}
                            </span>
                            {live ? <span>{m.today.inProgress}</span> : over ? <span>{m.today.finished}</span> : null}
                          </div>
                        );
                      })}
                    </li>
                  );
                })}
              </ol>
            )}
          </Panel>
        </div>

        <div className={s.stack}>
          <Panel title={m.today.newMinutes} actions={<Link href="/lectures" className={s.small}>{m.today.allMinutes}</Link>} flush>
            {minutes.items.length === 0 ? (
              <Empty icon={<BookOpen size={28} aria-hidden />} title={m.today.noMinutes} />
            ) : (
              <ul className={s.list}>
                {minutes.items.slice(0, 4).map((x) => {
                  const c = courseById.get(x.courseId);
                  return (
                    <li key={x.id}>
                      <Link href={`/lectures/minutes/${x.id}`} className={s.itemLink}>
                        <div className={s.itemTitle}>{x.lectureTitle}</div>
                        <div className={s.itemMeta}>
                          {c?.code} · {f.date(x.lectureDate)}
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          <Panel title={m.today.attendanceTerm}>
            {mine.heldPerCourse.length === 0 ? (
              <p className={s.muted}>{m.today.noAttendance}</p>
            ) : (
              <div className={d.courses}>
                {mine.heldPerCourse.map((h) => {
                  const c = courseById.get(h.courseId);
                  const present = presentBy.get(h.courseId) ?? 0;
                  return (
                    <div key={h.courseId} className={d.course} style={courseColor(c?.code)}>
                      <div>
                        <span className={s.itemTitle}>{c ? pick(locale, c.title, c.titleAr) : h.courseId}</span>
                        <span className={s.itemMeta}>
                          {c?.code} · {fill(m.today.ofHeld, { present, held: h.held })}
                        </span>
                      </div>
                      <strong className={d.rate}>{f.percent(h.held ? present / h.held : 0)}</strong>
                      <AttendanceDots records={mine.records.filter((r) => r.courseId === h.courseId)} held={h.held} />
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
