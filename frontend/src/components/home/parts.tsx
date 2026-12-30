import Link from 'next/link';
import type { ReactNode } from 'react';
import { Bell, CalendarX2, MapPin, UserRound } from 'lucide-react';
import { renderNotification } from '@modaragna/contracts';
import { getI18n } from '@/i18n/server';
import { campusDate, campusNow, TEACHING_WEEK, toMinutes, WEEK } from '@/lib/clock';
import { courseColor } from '@/lib/course-color';
import { fill } from '@/lib/format';
import { addDays } from '@/lib/period';
import { pick } from '@/lib/pick';
import type { NotificationItem, TimetableSession } from '@/lib/types';
import { Empty, Tag, type Tone } from '@/components/ui';
import h from './home.module.css';

export const offOn = (x: TimetableSession, date: string) => x.cancelled?.find((c) => c.date === date);

/** Weekly classes with how many days ahead each next happens, soonest first. */
export function upcomingClasses(items: TimetableSession[]) {
  const now = campusNow();
  const todayIndex = WEEK.indexOf(now.weekday);
  const today = campusDate();
  return items
    .map((x) => {
      const days = (WEEK.indexOf(x.weekday) - todayIndex + 7) % 7;
      let ahead = days === 0 && toMinutes(x.endTime) <= now.minutes ? 7 : days;
      // A date that is called off is skipped.
      while (ahead < 60 && offOn(x, addDays(today, ahead))) ahead += 7;
      return { x, days: ahead };
    })
    .sort((a, b) => a.days - b.days || a.x.startTime.localeCompare(b.x.startTime));
}

export function classesToday(items: TimetableSession[]) {
  const now = campusNow();
  const today = items.filter((x) => x.weekday === now.weekday && !offOn(x, campusDate())).sort((a, b) => a.startTime.localeCompare(b.startTime));
  return { today, running: today.filter((x) => toMinutes(x.startTime) <= now.minutes && now.minutes < toMinutes(x.endTime)).length };
}

/** The class that is on now or comes next, for the hall at the top of a teaching or student start page. */
export async function NextClass({ sessions, showInstructor }: { sessions: TimetableSession[]; showInstructor?: boolean }) {
  const { m, f, locale } = await getI18n();
  const now = campusNow();
  const next = upcomingClasses(sessions)[0];
  if (!next) return null;
  const onNow = next.days === 0 && toMinutes(next.x.startTime) <= now.minutes;
  const startsAt = Date.now() + (next.days * 1440 + toMinutes(next.x.startTime) - now.minutes) * 60_000;
  return (
    <section className={h.next} aria-label={onNow ? m.home.nowOn : m.home.nextClass}>
        <div>
          <p className={h.nextLabel}>{onNow ? m.home.nowOn : m.home.nextClass}</p>
          <p className={h.nextTitle}>{pick(locale, next.x.course.title, next.x.course.titleAr)}</p>
          <ul className={h.nextMeta}>
            <li>{next.x.course.code}</li>
            <li>
              <MapPin size={15} aria-hidden />
              {next.x.room.building} {pick(locale, next.x.room.name, next.x.room.nameAr)}
            </li>
            {showInstructor ? (
    <li>
              <UserRound size={15} aria-hidden />
              {pick(locale, next.x.instructor.fullName, next.x.instructor.fullNameAr)}
            </li>
    ) : null}
          </ul>
        </div>
        <p className={h.nextWhen}>
          <span>{next.days === 0 ? m.home.today : next.days === 1 ? m.home.tomorrow : next.days < 7 ? m.days[next.x.weekday] : f.weekdayDate(startsAt)}</span>
          <strong>
            {next.x.startTime}–{next.x.endTime}
          </strong>
          {next.days === 0 ? <span>{onNow ? fill(m.home.until, { time: next.x.endTime }) : f.relative(startsAt)}</span> : null}
        </p>
      </section>
  );
}

export function QuickLinks({ items }: { items: { href: string; label: string; icon: ReactNode }[] }) {
  return (
    <ul className={h.links}>
      {items.map((i) => (
        <li key={i.href}>
          <Link href={i.href}>
            {i.icon}
            {i.label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Today's classes on a time line, each with its state. When the day is empty it names the next class instead. */
export async function DayList({ sessions, action, showInstructor }: { sessions: TimetableSession[]; action?: (x: TimetableSession) => ReactNode; showInstructor?: boolean }) {
  const { m, f, locale } = await getI18n();
  const now = campusNow();
  const today = sessions.filter((x) => x.weekday === now.weekday).sort((a, b) => a.startTime.localeCompare(b.startTime));
  const next = upcomingClasses(sessions)[0];
  const nextNote = next && next.days > 0 ? fill(m.homes.nextUp, { course: pick(locale, next.x.course.title, next.x.course.titleAr), day: next.days === 1 ? m.home.tomorrow : m.days[next.x.weekday], time: next.x.startTime }) : null;
  if (!today.length)
    return (
      <Empty icon={<CalendarX2 size={22} aria-hidden />} title={sessions.length ? m.homes.noToday : m.home.noClasses}>
        {nextNote}
      </Empty>
    );
  return (
    <>
      <ul className={h.day}>
        {today.map((x) => {
          const off = offOn(x, campusDate());
          const state = off ? 'over' : now.minutes >= toMinutes(x.endTime) ? 'over' : now.minutes >= toMinutes(x.startTime) ? 'now' : 'next';
          return (
            <li key={x.id} data-state={state} style={courseColor(x.course.code)}>
              <span className={h.time}>
                <strong>{x.startTime}</strong>
                {x.endTime}
              </span>
              <span className={h.bar} aria-hidden />
              <span className={h.what}>
                <strong>{pick(locale, x.course.title, x.course.titleAr)}</strong>
                <span>
                  <span>{x.course.code}</span>
                  <span>
                    <MapPin size={13} aria-hidden />
                    {x.room.building} {pick(locale, x.room.name, x.room.nameAr)}
                  </span>
                  {showInstructor ? (
                    <span>
                      <UserRound size={13} aria-hidden />
                      {pick(locale, x.instructor.fullName, x.instructor.fullNameAr)}
                    </span>
                  ) : null}
                </span>
              </span>
              <span>
                {off ? <Tag tone="bad">{m.schedule.off}</Tag> : (state !== 'over' && action?.(x)) ||
                  (state === 'now' ? (
                    <Tag tone="info">{m.today.inProgress}</Tag>
                  ) : state === 'over' ? (
                    <Tag>{m.today.finished}</Tag>
                  ) : (
                    <Tag>{fill(m.homes.startsIn, { when: f.relative(Date.now() + (toMinutes(x.startTime) - now.minutes) * 60_000) })}</Tag>
                  ))}
              </span>
            </li>
          );
        })}
      </ul>
      {nextNote ? <p className={h.nextNote}>{nextNote}</p> : null}
    </>
  );
}

/** The teaching week in columns; on a phone, the days that have classes one under another. */
export async function WeekStrip({ sessions }: { sessions: TimetableSession[] }) {
  const { m, locale } = await getI18n();
  const now = campusNow();
  if (!sessions.length) return <Empty icon={<CalendarX2 size={22} aria-hidden />} title={m.home.noClasses} />;
  const days = sessions.some((x) => x.weekday === 'fri') ? WEEK : TEACHING_WEEK;
  return (
    <ol className={h.week}>
      {days.map((day) => {
        const list = sessions.filter((x) => x.weekday === day).sort((a, b) => a.startTime.localeCompare(b.startTime));
        return (
          <li key={day} data-today={day === now.weekday} data-free={list.length === 0}>
            <h3>
              {m.days[day]}
              {day === now.weekday ? (
                <>
                  <span className={h.todayMark} aria-hidden />
                  <span className="visually-hidden">{m.home.today}</span>
                </>
              ) : null}
            </h3>
            {list.length === 0 ? <span className={h.free} aria-hidden>—</span> : null}
            {list.map((x) => (
              <div key={x.id} className={h.cls} style={courseColor(x.course.code)}>
                <strong>{x.course.code}</strong>
                <span>
                  {x.startTime}–{x.endTime}
                </span>
                <span>
                  {x.room.building} {pick(locale, x.room.name, x.room.nameAr)}
                </span>
              </div>
            ))}
          </li>
        );
      })}
    </ol>
  );
}

export type FeedItem = { key: string; icon: ReactNode; tone?: Tone; title: ReactNode; sub?: ReactNode; when?: string; href?: string };
export function Feed({ items }: { items: FeedItem[] }) {
  return (
    <ul className={h.feed}>
      {items.map((i) => (
        <li key={i.key}>
          <span className={h.feedIcon} data-tone={i.tone ?? 'neutral'} aria-hidden>
            {i.icon}
          </span>
          <span className={h.feedText}>
            <strong>{i.href ? <Link href={i.href}>{i.title}</Link> : i.title}</strong>
            {i.sub ? <span>{i.sub}</span> : null}
          </span>
          {i.when ? <time>{i.when}</time> : null}
        </li>
      ))}
    </ul>
  );
}

/** The newest notifications, as short announcements. */
export async function Announcements({ items }: { items: NotificationItem[] }) {
  const { m, f, locale } = await getI18n();
  if (!items.length) return <Empty icon={<Bell size={22} aria-hidden />} title={m.homes.noAnnouncements} />;
  return (
    <Feed
      items={items.map((n) => ({
        key: n.id,
        icon: <Bell size={15} />,
        tone: n.readAt ? 'neutral' : 'info',
        title: renderNotification(locale, n.titleKey, n.params),
        sub: renderNotification(locale, n.bodyKey, n.params),
        when: f.relative(n.createdAt),
        href: n.link ?? '/notifications',
      }))}
    />
  );
}
