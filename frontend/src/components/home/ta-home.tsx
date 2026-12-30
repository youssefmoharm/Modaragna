import Link from 'next/link';
import { BookOpen, CalendarDays, FlaskConical, Hammer, Inbox, MapPin, Wrench } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { serverFetch, tryServerFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { NotificationItem, TimetableSession } from '@/lib/types';
import { ButtonLink, Empty, PageHeader, Panel, Stat, StatGrid, Tag, type Tone } from '@/components/ui';
import type { Lab } from '@/components/labs/types';
import type { RoomRequest } from '@/components/requests/types';
import type { Ticket } from '@/components/maintenance/types';
import { MAINTENANCE_STATUS_LABELS } from '@modaragna/contracts';
import { News } from '@/components/platform/news';
import { Reminders } from './reminders';
import { Announcements, classesToday, DayList, Feed, NextClass, QuickLinks, WeekStrip } from './parts';
import type { CourseWithStaff } from './instructor-home';
import { Hall } from '@/components/plan/hall';
import { campusNow, toMinutes, WEEK } from '@/lib/clock';
import { courseColor } from '@/lib/course-color';
import h from './home.module.css';
import s from '@/app/(app)/pages.module.css';

const REQUEST_TONE: Record<RoomRequest['status'], Tone> = { pending: 'warn', approved: 'ok', rejected: 'bad', alternative_offered: 'info', cancelled: 'neutral' };

/** A teaching assistant's day: the classes they support, the labs they may use, and their open tasks. */
export async function TaHome() {
  const { m, f, locale } = await getI18n();
  const t = m.homes;
  const [sessions, courses, labs, requests, faults, news] = await Promise.all([
    serverFetch<{ items: TimetableSession[] }>('timetable', '/sessions'),
    serverFetch<{ items: CourseWithStaff[] }>('user', '/courses'),
    serverFetch<{ items: Lab[] }>('campus', '/lab-access/labs'),
    serverFetch<{ items: RoomRequest[] }>('timetable', '/requests'),
    serverFetch<{ items: Ticket[] }>('campus', '/maintenance?status=open'),
    tryServerFetch<{ items: NotificationItem[]; unread: number }>('notification', '/?filter=all&limit=4'),
  ]);
  const { today, running } = classesToday(sessions.items);
  const open = requests.items.filter((r) => r.status === 'pending' || r.status === 'alternative_offered').length;
  const approved = requests.items.filter((r) => r.status === 'approved').length;
  const allowed = labs.items.filter((l) => l.now?.decision === 'allowed').length;

  // The campus week starts on Saturday; a class counts as held once its end time has passed.
  const now = campusNow();
  const isOver = (x: TimetableSession) => {
    const ahead = WEEK.indexOf(x.weekday) - WEEK.indexOf(now.weekday);
    return ahead < 0 || (ahead === 0 && toMinutes(x.endTime) <= now.minutes);
  };
  const week = [...new Set(sessions.items.map((x) => x.course.code))].map((code) => {
    const list = sessions.items.filter((x) => x.course.code === code);
    return { code, total: list.length, over: list.filter(isOver).length };
  });

  return (
    <>
      <PageHeader title={m.overview.title} lead={f.weekdayDate(new Date())}
        hall={
          week.length ? (
            <Hall
              label={m.overview.week}
              figure={`${f.number(week.reduce((n, x) => n + x.over, 0))}/${f.number(sessions.items.length)}`}
              figureLabel={m.hall.held}
              caption={m.hall.ta}
              tiers={week.map((x) => ({ key: x.code, label: x.code, value: `${f.number(x.over)} / ${f.number(x.total)}`, color: courseColor(x.code), seats: Array.from({ length: x.total }, (_, i) => (i < x.over ? 'on' : 'off')) }))}
            />
          ) : undefined
        }
        actions={<ButtonLink href="/requests" variant="primary">{m.overview.newRequest}</ButtonLink>}
      >
        <NextClass sessions={sessions.items} showInstructor />
      </PageHeader>
      <div className={s.stack}>
        <StatGrid>
          <Stat label={t.classesToday} icon={<CalendarDays size={17} />} value={f.number(today.length)} note={running ? fill(t.classesNow, { n: running }) : fill(t.classesWeek, { n: sessions.items.length })} href="/timetable" />
          <Stat label={t.assistedCourses} icon={<BookOpen size={17} />} value={f.number(courses.items.length)} note={courses.items.map((c) => c.code).join(', ')} />
          <Stat label={t.labsNow} icon={<FlaskConical size={17} />} tone={allowed ? 'ok' : 'neutral'} value={f.number(allowed)} note={fill(t.labsOf, { n: labs.items.length })} href="/lab-access" />
          <Stat label={t.openRequests} icon={<Inbox size={17} />} tone="neutral" value={f.number(open)} note={fill(t.requestsNote, { approved })} href="/requests" />
          <Stat label={t.myFaults} icon={<Hammer size={17} />} tone={faults.items.length ? 'warn' : 'neutral'} value={f.number(faults.items.length)} note={fill(t.faultsNote, { n: faults.items.filter((x) => x.priority === 'high' || x.priority === 'emergency').length })} href="/maintenance" />
        </StatGrid>
        <div className={s.cols}>
          <div className={s.stack}>
            <Panel title={t.todayTitle} description={t.taDuties} flush>
              <DayList sessions={sessions.items} showInstructor />
            </Panel>
            <Panel title={m.overview.week} id="week" actions={<Link href="/timetable" className={s.small}>{m.nav.myClasses}</Link>}>
              <WeekStrip sessions={sessions.items} />
            </Panel>
            <div className={s.colsEven}>
              <Panel title={t.myRequests} actions={<Link href="/requests" className={s.small}>{t.seeAll}</Link>} flush>
                {requests.items.length === 0 ? (
                  <Empty icon={<Inbox size={22} aria-hidden />} title={t.noRequests} />
                ) : (
                  <ul className={s.list}>
                    {requests.items.slice(0, 4).map((r) => (
                      <li key={r.id} className={s.spread}>
                        <span>
                          <span className={s.itemTitle}>{r.course ? pick(locale, r.course.title, r.course.titleAr) : m.requests[`kind_${r.kind}`]}</span>
                          <span className={s.itemMeta}>
                            {r.date ? f.dateShort(`${r.date}T12:00:00Z`) : m.days[r.weekday]} · {r.startTime}–{r.endTime}
                          </span>
                        </span>
                        <Tag tone={REQUEST_TONE[r.status]}>{m.requests[`status_${r.status}`]}</Tag>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
              <Panel title={t.myFaults} actions={<Link href="/maintenance" className={s.small}>{t.seeAll}</Link>} flush>
                {faults.items.length === 0 ? (
                  <Empty icon={<Wrench size={22} aria-hidden />} title={t.noFaults} />
                ) : (
                  <Feed
                    items={faults.items.slice(0, 4).map((x) => ({
                      key: x.id,
                      icon: <Wrench size={15} />,
                      href: `/maintenance/${x.id}`,
                      tone: x.priority === 'high' || x.priority === 'emergency' ? 'bad' : x.priority === 'medium' ? 'warn' : 'neutral',
                      title: x.title,
                      sub: `${x.buildingCode} ${pick(locale, x.spaceName, x.spaceNameAr)} · ${MAINTENANCE_STATUS_LABELS[locale][x.status]}`,
                      when: f.dateShort(x.createdAt),
                    }))}
                  />
                )}
              </Panel>
            </div>
          </div>
          <div className={s.stack}>
            <Reminders />
            <News />
            <Panel title={t.shortcuts}>
              <QuickLinks
                items={[
                  { href: '/lab-access', label: m.nav.labAccess, icon: <FlaskConical size={18} aria-hidden /> },
                  { href: '/maintenance?report=1', label: m.maint.report, icon: <Wrench size={18} aria-hidden /> },
                  { href: '/requests', label: m.nav.requests, icon: <Inbox size={18} aria-hidden /> },
                  { href: '/map', label: m.nav.map, icon: <MapPin size={18} aria-hidden /> },
                ]}
              />
            </Panel>
            <Panel title={t.assistedCourses} flush>
              {courses.items.length === 0 ? (
                <Empty icon={<BookOpen size={22} aria-hidden />} title={m.home.noClasses} />
              ) : (
                <ul className={s.list}>
                  {courses.items.map((c) => (
                    <li key={c.id}>
                      <span className={s.itemTitle}>{pick(locale, c.title, c.titleAr)}</span>
                      <span className={s.itemMeta}>
                        <bdi>{c.code}</bdi> · {fill(t.courseStudents, { n: c.enrolled })} · {fill(t.withInstructors, { names: c.instructors.map((x) => pick(locale, x.fullName, x.fullNameAr)).join(', ') })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title={m.overview.labsNow} id="labs" actions={<Link href="/lab-access" className={s.small}>{m.overview.openLabs}</Link>} flush>
              <ul className={s.list}>
                {labs.items.map((l) => (
                  <li key={l.id}>
                    <div className={h.courseLine}>
                      <span className={s.itemTitle}>{`${l.building} · ${pick(locale, l.name, l.nameAr)}`}</span>
                      {l.now ? <Tag tone={l.now.decision === 'allowed' ? 'ok' : 'neutral'}>{l.now.decision === 'allowed' ? m.labs.nowAllowed : t.notNow}</Tag> : null}
                      <span className={s.itemMeta}>
                        {l.openTime}–{l.closeTime}
                        {l.now?.decision === 'denied' ? ` · ${m.labs[`rule_${l.now.rule}`]}` : ''}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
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
