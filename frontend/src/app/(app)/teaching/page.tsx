import type { Metadata } from 'next';
import Link from 'next/link';
import { CalendarCheck, CalendarX2, ChevronsDown, ChevronsUp, Layers, Radio } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { campusDate, campusNow, toMinutes } from '@/lib/clock';
import { fill } from '@/lib/format';
import { courseColor } from '@/lib/course-color';
import { pick } from '@/lib/pick';
import type { Course, TimetableSession } from '@/lib/types';
import { Button, ButtonLink, Empty, Input, PageHeader, Panel, Progress, Select, Stat, StatGrid, Tag, ui } from '@/components/ui';
import { offOn } from '@/components/home/parts';
import { AttendanceTrend } from '@/components/home/trend';
import { OpenButton } from '@/components/attendance/open-button';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Attendance sessions' };

type Occ = { id: string; sessionId: string; heldOn: string; startsAt: string; endsAt: string; method: 'qr_code' | 'face_recognition'; closedAt: string | null; adHoc: boolean; present: number; late: number };

const isDate = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

export default async function TeachingPage({ searchParams }: { searchParams: Promise<{ course?: string; from?: string; to?: string }> }) {
  await requireRole('instructor');
  const sp = await searchParams;
  const { m, f, locale } = await getI18n();
  const t = m.views;
  const [teaching, timetable, courses] = await Promise.all([
    serverFetch<{ occurrences: Occ[] }>('attendance', '/teaching'),
    serverFetch<{ items: TimetableSession[] }>('timetable', '/sessions'),
    serverFetch<{ items: Course[] }>('user', '/courses'),
  ]);
  const sessions = new Map(timetable.items.map((x) => [x.id, x]));
  const enrolled = new Map(courses.items.map((c) => [c.id, c.enrolled]));
  const now = campusNow();
  const todays = timetable.items.filter((x) => x.weekday === now.weekday).sort((a, b) => a.startTime.localeCompare(b.startTime));
  const live = teaching.occurrences.filter((o) => !o.closedAt && new Date(o.endsAt) > new Date());
  const liveBySession = new Map(live.map((o) => [o.sessionId, o]));
  const course = courses.items.some((c) => c.id === sp.course) ? sp.course! : '';
  const from = isDate(sp.from) ? sp.from! : '';
  const to = isDate(sp.to) ? sp.to! : '';
  const filtered = Boolean(course || from || to);
  const totalOf = (o: Occ) => {
    const x = sessions.get(o.sessionId);
    return x ? enrolled.get(x.courseId) ?? x.course.enrolled : 0;
  };
  const allPast = teaching.occurrences.filter((o) => !live.includes(o));
  const past = allPast.filter((o) => {
    const day = campusDate(new Date(o.startsAt));
    return (!course || sessions.get(o.sessionId)?.courseId === course) && (!from || day >= from) && (!to || day <= to);
  });
  const rated = past.filter((o) => totalOf(o) > 0).map((o) => ({ o, rate: Math.min(1, o.present / totalOf(o)) }));
  const average = rated.length ? rated.reduce((n, x) => n + x.rate, 0) / rated.length : 0;
  const ranked = [...rated].sort((a, b) => b.rate - a.rate);
  const best = ranked[0];
  const worst = ranked[ranked.length - 1];
  const when = (o: Occ) => `\u2068${sessions.get(o.sessionId)?.course.code ?? ''}\u2069 · ${f.date(o.startsAt)}`;

  const title = (x?: TimetableSession) => (x ? `${x.course.code} · ${pick(locale, x.course.title, x.course.titleAr)}` : '');

  return (
    <>
      <PageHeader title={m.teaching.title} lead={m.teaching.lead} />
      <div className={s.stack}>
        <Panel title={`${m.teaching.today} · ${f.weekdayDate(new Date())}`} flush>
          {todays.length === 0 && live.length === 0 ? (
            <Empty icon={<CalendarX2 size={28} aria-hidden />} title={m.today.noClassesToday} />
          ) : (
            <ul className={s.list}>
              {live
                .filter((o) => !todays.some((t) => t.id === o.sessionId))
                .concat([])
                .map((o) => (
                  <li key={o.id}>
                    <div className={s.spread}>
                      <div className={s.itemTitle}>{title(sessions.get(o.sessionId))}</div>
                      <Link href={`/teaching/${o.id}`} className={ui.btn + ' ' + ui.primary + ' ' + ui.small}>
                        {m.teaching.view}
                      </Link>
                    </div>
                  </li>
                ))}
              {todays.map((x) => {
                const o = liveBySession.get(x.id);
                const off = offOn(x, campusDate());
                const ended = now.minutes >= toMinutes(x.endTime);
                return (
                  <li key={x.id}>
                    <div className={s.slot}>
                      <div className={s.slotTime}>
                        <strong>{x.startTime}</strong>
                        {x.endTime}
                      </div>
                      <div>
                        <div className={s.itemTitle}>{title(x)}</div>
                        <div className={s.itemMeta}>
                          {x.room.building} {pick(locale, x.room.name, x.room.nameAr)} · {x.room.hasAttendanceCamera ? m.teaching.method_face_recognition : m.teaching.method_qr_code}
                        </div>
                      </div>
                      <div className={s.row}>
                        {o ? (
                          <>
                            <Tag tone="info" icon={<Radio size={14} aria-hidden />}>
                              {fill(m.teaching.present, { present: o.present, enrolled: x.course.enrolled })}
                            </Tag>
                            <Link href={`/teaching/${o.id}`} className={`${ui.btn} ${ui.primary} ${ui.small}`}>
                              {m.teaching.view}
                            </Link>
                          </>
                        ) : off ? (
                          <Tag tone="bad">{m.schedule.off}</Tag>
                        ) : ended ? (
                          <span className={s.muted}>{m.today.finished}</span>
                        ) : (
                          <OpenButton sessionId={x.id} />
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        {rated.length && best && worst ? (
          <>
            <StatGrid>
              <Stat label={t.held} icon={<Layers size={17} />} value={f.number(past.length)} note={t.heldNote} />
              <Stat label={t.average} icon={<CalendarCheck size={17} />} value={f.percent(average)} percent={average * 100} note={fill(t.averageNote, { present: f.number(past.reduce((n, o) => n + o.present, 0)) })} />
              <Stat label={t.best} icon={<ChevronsUp size={17} />} tone="ok" value={f.percent(best.rate)} note={when(best.o)} />
              <Stat label={t.lowestClass} icon={<ChevronsDown size={17} />} tone="neutral" value={f.percent(worst.rate)} note={when(worst.o)} />
            </StatGrid>
            {rated.length > 1 ? (
              <Panel title={t.trend} description={t.trendLead}>
                <AttendanceTrend
                  label={t.trend}
                  series={courses.items.map((c) => ({
                    key: c.id,
                    label: c.code,
                    points: rated
                      .filter((x) => sessions.get(x.o.sessionId)?.courseId === c.id)
                      .map((x) => ({ t: new Date(x.o.startsAt).getTime(), v: x.rate * 100 }))
                      .sort((a, b) => a.t - b.t),
                  }))}
                />
              </Panel>
            ) : null}
          </>
        ) : null}

        {courses.items.length ? (
          <Panel title={m.teaching.courseReports}>
            <div className={s.row}>
              {courses.items.map((c) => (
                <ButtonLink key={c.id} href={`/teaching/courses/${c.id}`}>{`${c.code} · ${pick(locale, c.title, c.titleAr)}`}</ButtonLink>
              ))}
            </div>
          </Panel>
        ) : null}

        <Panel title={m.teaching.past} flush>
          {allPast.length ? (
            <form className={s.filters} method="get" role="search" aria-label={t.filters}>
              <div>
                <label className={ui.label} htmlFor="te-course">{t.course}</label>
                <Select id="te-course" name="course" defaultValue={course}>
                  <option value="">{t.allCourses}</option>
                  {courses.items.map((c) => (
                    <option key={c.id} value={c.id}>{`${c.code} · ${pick(locale, c.title, c.titleAr)}`}</option>
                  ))}
                </Select>
              </div>
              <div>
                <label className={ui.label} htmlFor="te-from">{t.from}</label>
                <Input id="te-from" name="from" type="date" defaultValue={from} />
              </div>
              <div>
                <label className={ui.label} htmlFor="te-to">{t.to}</label>
                <Input id="te-to" name="to" type="date" defaultValue={to} />
              </div>
              <div className={s.row}>
                <Button type="submit">{t.apply}</Button>
                {filtered ? <ButtonLink href="/teaching" variant="ghost">{t.clear}</ButtonLink> : null}
              </div>
            </form>
          ) : null}
          {past.length === 0 ? (
            <Empty title={filtered ? t.noMatch : m.teaching.noPast} />
          ) : (
            <div className={ui.tableWrap} tabIndex={0}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th>{m.common.date}</th>
                    <th>{m.common.course}</th>
                    <th>{m.teaching.method}</th>
                    <th className={ui.num}>{m.attendance.attended}</th>
                    <th className={ui.num}>{m.attendance.late}</th>
                    <th style={{ minWidth: 150 }}>{t.share}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {past.map((o) => {
                    const x = sessions.get(o.sessionId);
                    const total = totalOf(o);
                    return (
                      <tr key={o.id}>
                        <td>
                          <div>{f.date(o.startsAt)}</div>
                          <div className={ui.cellSub}>{f.time(o.startsAt)}</div>
                        </td>
                        <td>
                          <div className={s.row}>
                            <span className={s.courseCode} style={courseColor(x?.course.code)}>{x?.course.code}</span>
                            {x ? pick(locale, x.course.title, x.course.titleAr) : ''}
                          </div>
                        </td>
                        <td>{m.teaching[`method_${o.method}`]}</td>
                        <td className={ui.num}>
                          {o.present} / {total}
                        </td>
                        <td className={ui.num}>{f.number(o.late)}</td>
                        <td>
                          {total ? (
                            <span className={s.meter}>
                              <Progress percent={(o.present / total) * 100} />
                              <span className={s.meterValue}>{f.percent(Math.min(1, o.present / total))}</span>
                            </span>
                          ) : null}
                        </td>
                        <td style={{ textAlign: 'end' }}>
                          <Link href={`/teaching/${o.id}`}>{m.teaching.view}</Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
