import type { Metadata } from 'next';
import Link from 'next/link';
import { BookOpen, CalendarCheck, CalendarDays, CheckCircle2, CircleSlash, Layers, MapPin, MessageSquareText, QrCode, Video } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch, tryServerFetch } from '@/lib/api-server';
import { courseColor } from '@/lib/course-color';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { AttendanceRecord, Course, NotificationItem, OpenOccurrence, PublishedMinutesItem, TimetableSession } from '@/lib/types';
import { ButtonLink, Empty, PageHeader, Panel, Stat, StatGrid, Tag } from '@/components/ui';
import { AttendanceDots, attended, seatsHeld } from '@/components/attendance/dots';
import { Hall } from '@/components/plan/hall';
import { Announcements, classesToday, DayList, Feed, NextClass, QuickLinks, WeekStrip } from '@/components/home/parts';
import { News } from '@/components/platform/news';
import { Reminders } from '@/components/home/reminders';
import h from '@/components/home/home.module.css';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Today' };

export default async function TodayPage() {
  const me = await requireRole('student');
  const { m, f, locale } = await getI18n();
  const t = m.homes;
  const [courses, sessions, open, minutes, mine, news] = await Promise.all([
    serverFetch<{ items: Course[] }>('user', '/courses'),
    serverFetch<{ items: TimetableSession[] }>('timetable', '/sessions'),
    serverFetch<{ items: OpenOccurrence[] }>('attendance', '/now'),
    serverFetch<{ items: PublishedMinutesItem[] }>('minutes', '/published'),
    serverFetch<{ records: AttendanceRecord[]; heldPerCourse: { courseId: string; held: number }[] }>('attendance', '/mine'),
    tryServerFetch<{ items: NotificationItem[]; unread: number }>('notification', '/?filter=all&limit=4'),
  ]);
  const courseById = new Map(courses.items.map((c) => [c.id, c]));
  const { today, running } = classesToday(sessions.items);
  const firstName = pick(locale, me.fullName, me.fullNameAr).split(' ')[0];

  const presentBy = new Map<string, number>();
  for (const r of mine.records) if (attended(r.status)) presentBy.set(r.courseId, (presentBy.get(r.courseId) ?? 0) + 1);
  const held = mine.heldPerCourse.reduce((n, x) => n + x.held, 0);
  const present = mine.heldPerCourse.reduce((n, x) => n + (presentBy.get(x.courseId) ?? 0), 0);
  const recent = [...mine.records].sort((a, b) => b.startsAt.localeCompare(a.startsAt)).slice(0, 5);

  return (
    <>
      <PageHeader
        title={fill(m.home.hello, { name: firstName ?? '' })}
        lead={f.weekdayDate(new Date())}
        hall={
          held ? (
            <Hall
              label={t.attendance}
              figure={f.percent(present / held)}
              figureLabel={m.hall.attended}
              caption={m.hall.student}
              tiers={mine.heldPerCourse.map((x) => {
                const c = courseById.get(x.courseId);
                return { key: x.courseId, label: c?.code ?? '', value: `${f.number(presentBy.get(x.courseId) ?? 0)} / ${f.number(x.held)}`, color: courseColor(c?.code), seats: seatsHeld(mine.records.filter((r) => r.courseId === x.courseId), x.held) };
              })}
            />
          ) : undefined
        }
      >
        <NextClass sessions={sessions.items} showInstructor />
      </PageHeader>
      <div className={s.stack}>
        {open.items.length ? (
          <Panel title={m.today.openNow} flush>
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
                      {attended(o.status) ? (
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
          </Panel>
        ) : null}

        <StatGrid>
          <Stat
            label={t.attendance}
            icon={<CalendarCheck size={17} />}
            value={held ? f.percent(present / held) : '—'}
            percent={held ? (present / held) * 100 : 0}
            note={held ? fill(t.attendanceNote, { present, held }) : t.noHeld}
            href="/attendance"
          />
          <Stat label={t.classesToday} icon={<CalendarDays size={17} />} value={f.number(today.length)} note={running ? fill(t.classesNow, { n: running }) : fill(t.classesWeek, { n: sessions.items.length })} href="/timetable" />
          <Stat label={t.newMinutes} icon={<BookOpen size={17} />} value={f.number(minutes.items.length)} note={t.published} href="/lectures" />
          <Stat label={t.courses} icon={<Layers size={17} />} value={f.number(courses.items.length)} note={courses.items[0]?.term} />
        </StatGrid>

        <div className={s.cols}>
          <div className={s.stack}>
            <Panel title={t.todayTitle} flush>
              <DayList sessions={sessions.items} showInstructor />
            </Panel>
            <Panel title={m.home.week} actions={<Link href="/timetable" className={s.small}>{m.nav.timetable}</Link>}>
              <WeekStrip sessions={sessions.items} />
            </Panel>
            <Panel title={t.recent} actions={<Link href="/attendance" className={s.small}>{t.seeAll}</Link>} flush>
              {recent.length === 0 ? (
                <Empty title={t.noRecent} />
              ) : (
                <Feed
                  items={recent.map((r) => {
                    const c = courseById.get(r.courseId);
                    const here = attended(r.status);
                    return {
                      key: r.id,
                      icon: here ? <CheckCircle2 size={15} /> : <CircleSlash size={15} />,
                      tone: here ? 'ok' : 'neutral',
                      title: `${m.attendance[r.status]} · ${c ? pick(locale, c.title, c.titleAr) : ''}`,
                      sub: m.attendance[`method_${r.method}`],
                      when: f.dateTime(r.startsAt),
                    };
                  })}
                />
              )}
            </Panel>
          </div>

          <div className={s.stack}>
            <Reminders open={open.items.filter((o) => o.method === 'qr_code' && !attended(o.status)).map((o) => ({ id: o.id, course: courseById.get(o.courseId)?.code ?? '' }))} />
            <News />
            <Panel title={t.services}>
              <QuickLinks
                items={[
                  { href: '/attendance/scan', label: m.attendance.scanTitle, icon: <QrCode size={18} aria-hidden /> },
                  { href: '/ask', label: m.nav.ask, icon: <MessageSquareText size={18} aria-hidden /> },
                  { href: '/map', label: m.nav.map, icon: <MapPin size={18} aria-hidden /> },
                  { href: '/lectures', label: m.nav.lectures, icon: <BookOpen size={18} aria-hidden /> },
                ]}
              />
            </Panel>
            <Panel title={t.attendanceByCourse}>
              {mine.heldPerCourse.length === 0 ? (
                <p className={s.muted}>{m.today.noAttendance}</p>
              ) : (
                <div className={h.gapRows}>
                  {mine.heldPerCourse.map((x) => {
                    const c = courseById.get(x.courseId);
                    const n = presentBy.get(x.courseId) ?? 0;
                    return (
                      <div key={x.courseId} className={h.courseLine} style={courseColor(c?.code)}>
                        <div>
                          <span className={s.itemTitle}>{c ? pick(locale, c.title, c.titleAr) : x.courseId}</span>
                          <span className={s.itemMeta}>
                            <bdi>{c?.code}</bdi> · {fill(m.today.ofHeld, { present: n, held: x.held })}
                          </span>
                        </div>
                        <strong className={h.rate}>{f.percent(x.held ? n / x.held : 0)}</strong>
                        <AttendanceDots records={mine.records.filter((r) => r.courseId === x.courseId)} held={x.held} />
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>
            <Panel title={m.nav.notifications} actions={<Link href="/notifications" className={s.small}>{t.seeAll}</Link>} flush>
              <Announcements items={news?.items ?? []} />
            </Panel>
            <Panel title={m.today.newMinutes} actions={<Link href="/lectures" className={s.small}>{m.today.allMinutes}</Link>} flush>
              {minutes.items.length === 0 ? (
                <Empty icon={<BookOpen size={22} aria-hidden />} title={m.today.noMinutes} />
              ) : (
                <ul className={s.list}>
                  {minutes.items.slice(0, 4).map((x) => (
                    <li key={x.id}>
                      <Link href={`/lectures/minutes/${x.id}`} className={s.itemLink}>
                        <div className={s.itemTitle}>{x.lectureTitle}</div>
                        <div className={s.itemMeta}>
                          <bdi>{courseById.get(x.courseId)?.code}</bdi> · {f.date(x.lectureDate)}
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </div>
      </div>
    </>
  );
}
