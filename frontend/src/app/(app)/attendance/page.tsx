import type { Metadata } from 'next';
import { CalendarCheck, CheckCircle2, CircleSlash, Clock, QrCode, TrendingDown } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { courseColor } from '@/lib/course-color';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { Course } from '@/lib/types';
import { Button, ButtonLink, Empty, Input, PageHeader, Panel, Select, Stat, StatGrid, Tag, ui } from '@/components/ui';
import { HallChart } from '@/components/charts/hall-chart';
import { Pager } from '@/components/ui/pager';
import { AttendanceDots } from '@/components/attendance/dots';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'My attendance' };

type Mark = 'present' | 'late' | 'absent';
const MARKS: Mark[] = ['present', 'late', 'absent'];
type Counts = Record<Mark, number>;
type History = {
  total: number; page: number; pageSize: number; counts: Counts; perCourse: (Counts & { courseId: string })[];
  items: { id: string; courseId: string; startsAt: string; status: Mark; recordedAt: string | null; method: 'face_recognition' | 'qr_code' | 'instructor_correction' | null; correction: { from: Mark; to: Mark; reason: string } | null }[];
};
type Attempt = { attemptedAt: string; accepted: boolean; reason: string | null; method: string };

const isDate = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ course?: string; from?: string; to?: string; status?: string; page?: string }> }) {
  await requireRole('student');
  const sp = await searchParams;
  const { m, f, locale } = await getI18n();
  const t = m.views;
  const course = /^[0-9a-f-]{36}$/i.test(sp.course ?? '') ? sp.course! : '';
  const from = isDate(sp.from) ? sp.from! : '';
  const to = isDate(sp.to) ? sp.to! : '';
  const status = MARKS.find((x) => x === sp.status) ?? '';
  const filtered = Boolean(course || from || to || status);
  const q = new URLSearchParams();
  if (course) q.set('courseId', course);
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  if (status) q.set('status', status);
  const page = Math.max(1, Math.min(999, Number(sp.page) || 1));
  const [courses, all, shown, mine] = await Promise.all([
    serverFetch<{ items: Course[] }>('user', '/courses'),
    serverFetch<History>('attendance', '/mine/history?pageSize=100'),
    serverFetch<History>('attendance', `/mine/history?${q}${q.size ? '&' : ''}page=${page}`),
    serverFetch<{ attempts: Attempt[] }>('attendance', '/mine'),
  ]);
  const byId = new Map(courses.items.map((c) => [c.id, c]));
  const perCourse = all.perCourse.map((x) => ({ ...x, here: x.present + x.late, held: x.present + x.late + x.absent })).filter((x) => x.held > 0);
  const { counts } = all;
  const here = counts.present + counts.late;
  const held = here + counts.absent;
  const lowest = [...perCourse].sort((a, b) => a.here / a.held - b.here / b.held)[0];
  const records = shown.items;
  const keep = new URLSearchParams(Object.entries({ course, status, from, to }).filter(([, v]) => v));
  const reason = (r: string | null) => (r ? ((m.attendance as Record<string, string>)[`reason_${r}`] ?? r) : '');

  return (
    <>
      <PageHeader
        title={m.attendance.title}
        lead={m.attendance.lead}
        actions={
          <ButtonLink href="/attendance/scan" variant="primary">
            <QrCode size={16} aria-hidden />
            {m.attendance.scanTitle}
          </ButtonLink>
        }
      />
      <div className={s.stack}>
        {held > 0 ? (
          <StatGrid>
            <Stat label={t.overall} icon={<CalendarCheck size={17} />} value={f.percent(here / held)} percent={(here / held) * 100} note={fill(t.overallNote, { present: here, held })} />
            <Stat label={t.present} icon={<CheckCircle2 size={17} />} tone="ok" value={f.number(counts.present)} note={fill(t.presentNote, { n: perCourse.length })} />
            <Stat label={t.late} icon={<Clock size={17} />} tone="neutral" value={f.number(counts.late)} note={t.lateNote} />
            <Stat label={t.missed} icon={<CircleSlash size={17} />} tone="neutral" value={f.number(counts.absent)} note={t.missedNote} />
            {lowest && perCourse.length > 1 ? (
              <Stat label={t.lowest} icon={<TrendingDown size={17} />} tone="neutral" value={f.percent(lowest.here / lowest.held)} note={byId.get(lowest.courseId)?.code} />
            ) : null}
          </StatGrid>
        ) : null}
        {perCourse.length === 0 ? (
          <Panel title={m.attendance.perCourse} flush>
            <Empty title={m.today.noAttendance} />
          </Panel>
        ) : (
          <section aria-label={m.attendance.perCourse} className={s.courseCards}>
            {perCourse.map((h) => {
              const c = byId.get(h.courseId);
              return (
                <div key={h.courseId} className={s.courseCard} style={courseColor(c?.code)}>
                  <div className={s.courseCardHead}>
                    <div>
                      <h2>{c ? pick(locale, c.title, c.titleAr) : ''}</h2>
                      <p>
                        <bdi>{c?.code}</bdi> · {fill(m.today.ofHeld, { present: h.here, held: h.held })}
                        {h.late ? ` · ${m.attendance.late}: ${f.number(h.late)}` : ''}
                      </p>
                    </div>
                    <strong>{f.percent(h.here / h.held)}</strong>
                  </div>
                  <AttendanceDots records={all.items.filter((r) => r.courseId === h.courseId)} held={Math.min(h.held, 100)} />
                </div>
              );
            })}
          </section>
        )}

        <div className={s.cols}>
          <Panel title={m.attendance.records} description={t.lateRule} flush>
            {held ? (
              <form className={s.filters} method="get" role="search" aria-label={t.filters}>
                <div>
                  <label className={ui.label} htmlFor="at-course">{t.course}</label>
                  <Select id="at-course" name="course" defaultValue={course}>
                    <option value="">{t.allCourses}</option>
                    {courses.items.map((c) => (
                      <option key={c.id} value={c.id}>{`${c.code} · ${pick(locale, c.title, c.titleAr)}`}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className={ui.label} htmlFor="at-status">{t.status}</label>
                  <Select id="at-status" name="status" defaultValue={status}>
                    <option value="">{t.anyStatus}</option>
                    {MARKS.map((x) => (
                      <option key={x} value={x}>{m.attendance[x]}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className={ui.label} htmlFor="at-from">{t.from}</label>
                  <Input id="at-from" name="from" type="date" defaultValue={from} />
                </div>
                <div>
                  <label className={ui.label} htmlFor="at-to">{t.to}</label>
                  <Input id="at-to" name="to" type="date" defaultValue={to} />
                </div>
                <div className={s.row}>
                  <Button type="submit">{t.apply}</Button>
                  {filtered ? <ButtonLink href="/attendance" variant="ghost">{t.clear}</ButtonLink> : null}
                </div>
              </form>
            ) : null}
            {filtered && records.length ? <p className={s.filterNote} role="status">{fill(t.showing, { n: f.number(shown.total), total: f.number(all.total) })}</p> : null}
            {held === 0 ? (
              <Empty title={m.attendance.noRecords} />
            ) : records.length === 0 ? (
              <Empty title={t.noMatch} />
            ) : (
              <div className={ui.tableWrap} tabIndex={0}>
                <table className={ui.table}>
                  <thead>
                    <tr>
                      <th>{m.common.date}</th>
                      <th>{m.common.course}</th>
                      <th>{m.common.status}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <div>{f.date(r.startsAt)}</div>
                          <div className={ui.cellSub}>{f.time(r.startsAt)}</div>
                        </td>
                        <td>
                          <span className={s.courseCode} style={courseColor(byId.get(r.courseId)?.code)}>{byId.get(r.courseId)?.code}</span>
                        </td>
                        <td>
                          {r.status === 'present' ? (
                            <Tag tone="ok" icon={<CheckCircle2 size={14} aria-hidden />}>{m.attendance.present}</Tag>
                          ) : r.status === 'late' ? (
                            <Tag tone="warn" icon={<Clock size={14} aria-hidden />}>{m.attendance.late}</Tag>
                          ) : (
                            <Tag icon={<CircleSlash size={14} aria-hidden />}>{m.attendance.absent}</Tag>
                          )}
                          <div className={ui.cellSub} style={{ marginBlockStart: 4 }}>
                            {r.method ? m.attendance[`method_${r.method}`] : t.noCheckIn}
                            {r.recordedAt ? ` · ${f.time(r.recordedAt)}` : ''}
                          </div>
                          {r.correction ? <div className={ui.cellSub} dir="auto">{fill(t.changed, { from: m.attendance[r.correction.from], to: m.attendance[r.correction.to], reason: r.correction.reason })}</div> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {shown.total > shown.pageSize ? <div className={s.filters}><Pager path="/attendance" params={keep} page={shown.page} pages={Math.ceil(shown.total / shown.pageSize)} /></div> : null}
          </Panel>
          <div className={s.stack}>
          {held > 0 ? (
            <Panel title={t.split}>
              <HallChart
                ariaLabel={t.split}
                centre={f.percent(here / held)}
                centreLabel={m.hall.attended}
                data={[
                  { key: 'present', label: t.present, value: counts.present, color: 'var(--series-1)' },
                  { key: 'late', label: t.late, value: counts.late, color: 'var(--series-4)' },
                  { key: 'missed', label: t.missed, value: counts.absent, color: 'var(--line-strong)' },
                ]}
              />
            </Panel>
          ) : null}
          <Panel title={m.attendance.attempts} flush>
            {mine.attempts.length === 0 ? (
              <p className={s.muted} style={{ padding: '0 1.25rem 1.25rem' }}>{t.noAttempts}</p>
            ) : (
              <ul className={s.list}>
                {mine.attempts.map((a, i) => (
                  <li key={i}>
                    <div className={s.itemTitle} style={{ fontWeight: 400 }}>{a.accepted ? m.attendance.attemptOk : reason(a.reason)}</div>
                    <div className={s.itemMeta}>{f.dateTime(a.attemptedAt)}</div>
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
