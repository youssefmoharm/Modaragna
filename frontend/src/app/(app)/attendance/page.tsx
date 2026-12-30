import type { Metadata } from 'next';
import { CalendarCheck, CheckCircle2, CircleSlash, QrCode, TrendingDown } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { courseColor } from '@/lib/course-color';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { AttendanceRecord, Course } from '@/lib/types';
import { Button, ButtonLink, Empty, Input, PageHeader, Panel, Select, Stat, StatGrid, Tag, ui } from '@/components/ui';
import { HallChart } from '@/components/charts/hall-chart';
import { campusDate } from '@/lib/clock';
import { AttendanceDots } from '@/components/attendance/dots';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'My attendance' };

type Attempt = { attemptedAt: string; accepted: boolean; reason: string | null; method: string };

const isDate = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ course?: string; from?: string; to?: string; status?: string }> }) {
  await requireRole('student');
  const sp = await searchParams;
  const { m, f, locale } = await getI18n();
  const t = m.views;
  const [courses, mine] = await Promise.all([
    serverFetch<{ items: Course[] }>('user', '/courses'),
    serverFetch<{ records: AttendanceRecord[]; heldPerCourse: { courseId: string; held: number }[]; attempts: Attempt[] }>('attendance', '/mine'),
  ]);
  const byId = new Map(courses.items.map((c) => [c.id, c]));
  const present = new Map<string, number>();
  for (const r of mine.records) if (r.status === 'present') present.set(r.courseId, (present.get(r.courseId) ?? 0) + 1);
  const held = mine.heldPerCourse.reduce((n, x) => n + x.held, 0);
  const here = mine.heldPerCourse.reduce((n, x) => n + (present.get(x.courseId) ?? 0), 0);
  const rateOf = (x: { courseId: string; held: number }) => (present.get(x.courseId) ?? 0) / x.held;
  const lowest = mine.heldPerCourse.filter((x) => x.held > 0).sort((a, b) => rateOf(a) - rateOf(b))[0];

  const course = byId.has(sp.course ?? '') ? sp.course! : '';
  const from = isDate(sp.from) ? sp.from! : '';
  const to = isDate(sp.to) ? sp.to! : '';
  const status = sp.status === 'present' || sp.status === 'absent' ? sp.status : '';
  const filtered = Boolean(course || from || to || status);
  const records = mine.records.filter((r) => {
    const day = campusDate(new Date(r.startsAt));
    return (!course || r.courseId === course) && (!status || r.status === status) && (!from || day >= from) && (!to || day <= to);
  });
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
            <Stat label={t.present} icon={<CheckCircle2 size={17} />} tone="ok" value={f.number(here)} note={fill(t.presentNote, { n: mine.heldPerCourse.length })} />
            <Stat label={t.missed} icon={<CircleSlash size={17} />} tone="neutral" value={f.number(held - here)} note={t.missedNote} />
            {lowest && mine.heldPerCourse.length > 1 ? (
              <Stat label={t.lowest} icon={<TrendingDown size={17} />} tone="neutral" value={f.percent(rateOf(lowest))} note={byId.get(lowest.courseId)?.code} />
            ) : null}
          </StatGrid>
        ) : null}
        {mine.heldPerCourse.length === 0 ? (
          <Panel title={m.attendance.perCourse} flush>
            <Empty title={m.today.noAttendance} />
          </Panel>
        ) : (
          <section aria-label={m.attendance.perCourse} className={s.courseCards}>
            {mine.heldPerCourse.map((h) => {
              const c = byId.get(h.courseId);
              const p = present.get(h.courseId) ?? 0;
              return (
                <div key={h.courseId} className={s.courseCard} style={courseColor(c?.code)}>
                  <div className={s.courseCardHead}>
                    <div>
                      <h2>{c ? pick(locale, c.title, c.titleAr) : ''}</h2>
                      <p>
                        <bdi>{c?.code}</bdi> · {fill(m.today.ofHeld, { present: p, held: h.held })}
                      </p>
                    </div>
                    <strong>{f.percent(h.held ? p / h.held : 0)}</strong>
                  </div>
                  <AttendanceDots records={mine.records.filter((r) => r.courseId === h.courseId)} held={h.held} />
                </div>
              );
            })}
          </section>
        )}

        <div className={s.cols}>
          <Panel title={m.attendance.records} description={t.noLate} flush>
            {mine.records.length ? (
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
                    <option value="present">{m.attendance.present}</option>
                    <option value="absent">{m.attendance.absent}</option>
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
            {filtered && records.length ? <p className={s.filterNote} role="status">{fill(t.showing, { n: f.number(records.length), total: f.number(mine.records.length) })}</p> : null}
            {mine.records.length === 0 ? (
              <Empty title={m.attendance.noRecords} />
            ) : records.length === 0 ? (
              <Empty title={t.noMatch}>{status === 'absent' && held > here ? t.missedNoRecord : null}</Empty>
            ) : (
              <div className={ui.tableWrap} style={{ maxHeight: 520, overflowY: 'auto' }} tabIndex={0}>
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
                          ) : (
                            <Tag icon={<CircleSlash size={14} aria-hidden />}>{m.attendance.absent}</Tag>
                          )}
                          <div className={ui.cellSub} style={{ marginBlockStart: 4 }}>
                            {m.attendance[`method_${r.method}`]}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
          <div className={s.stack}>
          {held > 0 ? (
            <Panel title={t.split}>
              <HallChart
                ariaLabel={t.split}
                centre={f.percent(here / held)}
                centreLabel={t.present}
                data={[
                  { key: 'present', label: t.present, value: here, color: 'var(--series-1)' },
                  { key: 'missed', label: t.missed, value: held - here, color: 'var(--line-strong)' },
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
