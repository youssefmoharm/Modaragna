import Link from 'next/link';
import { BookOpen, CalendarCheck, CalendarDays, ClipboardCheck, Inbox, MapPin, Mic, QrCode, Users, Wrench } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { serverFetch, tryServerFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { Course, NotificationItem, TimetableSession } from '@/lib/types';
import { ButtonLink, Empty, PageHeader, Panel, Progress, Stat, StatGrid } from '@/components/ui';
import type { RoomRequest } from '@/components/requests/types';
import { News } from '@/components/platform/news';
import { Reminders } from './reminders';
import { Announcements, classesToday, DayList, NextClass, QuickLinks, WeekStrip } from './parts';
import { AttendanceTrend } from './trend';
import { Hall } from '@/components/plan/hall';
import { courseColor } from '@/lib/course-color';
import h from './home.module.css';
import s from '@/app/(app)/pages.module.css';

type Occurrence = { id: string; sessionId: string; startsAt: string; endsAt: string; closedAt: string | null; present: number };
export type CourseWithStaff = Course & { tas: { id: string; fullName: string; fullNameAr?: string | null }[] };

/** An instructor's day: classes, attendance in their own courses, and what is waiting for them. */
export async function InstructorHome() {
  const { m, f, locale } = await getI18n();
  const t = m.homes;
  const [sessions, courses, teaching, requests, review, news] = await Promise.all([
    serverFetch<{ items: TimetableSession[] }>('timetable', '/sessions'),
    serverFetch<{ items: CourseWithStaff[] }>('user', '/courses'),
    serverFetch<{ sessions: { id: string; courseId: string }[]; occurrences: Occurrence[] }>('attendance', '/teaching'),
    serverFetch<{ items: RoomRequest[] }>('timetable', '/requests'),
    tryServerFetch<{ items: unknown[] }>('minutes', '/review-queue'),
    tryServerFetch<{ items: NotificationItem[]; unread: number }>('notification', '/?filter=all&limit=4'),
  ]);
  const { today, running } = classesToday(sessions.items);
  const courseOf = new Map(teaching.sessions.map((x) => [x.id, x.courseId]));
  // Only classes that are over count towards the average; one still taking attendance would pull it down.
  const over = teaching.occurrences.filter((o) => o.closedAt || new Date(o.endsAt) < new Date());
  const perCourse = courses.items.map((c) => {
    const held = over.filter((o) => courseOf.get(o.sessionId) === c.id).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    const rates = c.enrolled ? held.map((o) => ({ t: new Date(o.startsAt).getTime(), v: Math.min(100, (o.present / c.enrolled) * 100) })) : [];
    return { c, rates, latest: held[held.length - 1], avg: rates.length ? rates.reduce((n, r) => n + r.v, 0) / rates.length : null };
  });
  const allRates = perCourse.flatMap((x) => x.rates);
  const avg = allRates.length ? allRates.reduce((n, r) => n + r.v, 0) / allRates.length : null;
  const open = requests.items.filter((r) => r.status === 'pending' || r.status === 'alternative_offered').length;
  const approved = requests.items.filter((r) => r.status === 'approved').length;

  // The hall shows the newest finished class of every course that has met.
  const latest = perCourse.flatMap(({ c, latest: o }) => (o && c.enrolled ? [{ c, here: Math.min(o.present, c.enrolled) }] : []));

  return (
    <>
      <PageHeader title={m.overview.title} lead={f.weekdayDate(new Date())}
        hall={
          latest.length ? (
            <Hall
              label={m.hall.latest}
              figure={f.percent(latest.reduce((n, x) => n + x.here, 0) / latest.reduce((n, x) => n + x.c.enrolled, 0))}
              figureLabel={m.hall.present}
              caption={m.hall.instructor}
              tiers={latest.map(({ c, here }) => ({ key: c.id, label: c.code, value: `${f.number(here)} / ${f.number(c.enrolled)}`, color: courseColor(c.code), seats: Array.from({ length: c.enrolled }, (_, i) => (i < here ? 'on' : 'off')) }))}
            />
          ) : undefined
        }
        actions={<><ButtonLink href="/requests">{m.overview.newRequest}</ButtonLink><ButtonLink href="/teaching" variant="primary"><QrCode size={16} aria-hidden />{m.nav.teaching}</ButtonLink></>}
      >
        <NextClass sessions={sessions.items} />
      </PageHeader>
      <div className={s.stack}>
        <StatGrid>
          <Stat label={t.classesToday} icon={<CalendarDays size={17} />} value={f.number(today.length)} note={running ? fill(t.classesNow, { n: running }) : fill(t.classesWeek, { n: sessions.items.length })} href="/timetable" />
          <Stat label={t.studentsTaught} icon={<Users size={17} />} value={f.number(courses.items.reduce((n, c) => n + c.enrolled, 0))} note={courses.items.map((c) => c.code).join(', ')} />
          <Stat label={t.avgAttendance} icon={<CalendarCheck size={17} />} value={avg === null ? '—' : f.percent(avg / 100)} percent={avg} note={avg === null ? t.noHeld : fill(t.avgAttendanceNote, { n: allRates.length })} href="/teaching" />
          <Stat label={t.toReview} icon={<ClipboardCheck size={17} />} tone={review?.items.length ? 'warn' : 'neutral'} value={f.number(review?.items.length ?? 0)} note={t.toReviewNote} href="/lectures" />
          <Stat label={t.openRequests} icon={<Inbox size={17} />} tone="neutral" value={f.number(open)} note={fill(t.requestsNote, { approved })} href="/requests" />
        </StatGrid>
        <div className={s.cols}>
          <div className={s.stack}>
            <Panel title={t.todayTitle} flush>
              <DayList sessions={sessions.items} action={() => <ButtonLink href="/teaching" size="small">{m.nav.teaching}</ButtonLink>} />
            </Panel>
            <Panel title={t.trendTitle} description={t.trendLead}>
              <AttendanceTrend label={t.trendTitle} series={perCourse.map((x) => ({ key: x.c.id, label: x.c.code, points: x.rates }))} />
            </Panel>
            <Panel title={m.overview.week} id="week" actions={<Link href="/timetable" className={s.small}>{m.nav.timetable}</Link>}>
              <WeekStrip sessions={sessions.items} />
            </Panel>
          </div>
          <div className={s.stack}>
            <Reminders />
            <News />
            <Panel title={t.shortcuts}>
              <QuickLinks
                items={[
                  { href: '/teaching', label: m.nav.teaching, icon: <QrCode size={18} aria-hidden /> },
                  { href: '/lectures', label: m.nav.recordings, icon: <Mic size={18} aria-hidden /> },
                  { href: '/maintenance?report=1', label: m.maint.report, icon: <Wrench size={18} aria-hidden /> },
                  { href: '/map', label: m.nav.map, icon: <MapPin size={18} aria-hidden /> },
                ]}
              />
            </Panel>
            <Panel title={t.myCourses}>
              {perCourse.length === 0 ? (
                <Empty icon={<BookOpen size={22} aria-hidden />} title={m.home.noClasses} />
              ) : (
                <div className={h.gapRows}>
                  {perCourse.map(({ c, avg: a }) => (
                    <div key={c.id} className={h.courseLine}>
                      <div>
                        <span className={s.itemTitle}>{pick(locale, c.title, c.titleAr)}</span>
                        <span className={s.itemMeta}>
                          <bdi>{c.code}</bdi> · {fill(t.courseStudents, { n: c.enrolled })}
                          {c.tas.length ? ` · ${fill(t.withTas, { names: c.tas.map((x) => pick(locale, x.fullName, x.fullNameAr)).join(', ') })}` : ''}
                        </span>
                      </div>
                      <strong className={h.rate}>{a === null ? '—' : f.percent(a / 100)}</strong>
                      <Progress percent={a ?? 0} />
                      <Link href={`/teaching/courses/${c.id}`} className={s.small}>{m.teaching.courseReport}</Link>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
            <Panel title={m.nav.notifications} actions={<Link href="/notifications" className={s.small}>{t.seeAll}</Link>} flush>
              <Announcements items={news?.items ?? []} />
            </Panel>
          </div>
        </div>
      </div>
    </>
  );
}
