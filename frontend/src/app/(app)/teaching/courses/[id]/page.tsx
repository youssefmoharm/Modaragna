import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CalendarCheck, Layers, TrendingDown, Users } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch, ServiceError } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import { Button, ButtonLink, Empty, Input, PageHeader, Panel, Progress, Stat, StatGrid, ui } from '@/components/ui';
import { AttendanceTrend } from '@/components/home/trend';
import s from '../../../pages.module.css';

export const metadata: Metadata = { title: 'Course attendance' };

type Report = {
  course: { id: string; code: string; title: string; titleAr: string | null };
  enrolled: number; held: number; lateAfterMinutes: number;
  classes: { id: string; startsAt: string; method: 'qr_code' | 'face_recognition'; present: number; late: number; absent: number }[];
  students: { id: string; fullName: string; fullNameAr: string | null; studentNumber: string | null; present: number; late: number; absent: number; percent: number | null }[];
};
const LOW = 75;
const isDate = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** One course: every class held and every student, for its instructors. */
export default async function CourseAttendance({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; to?: string }> }) {
  await requireRole('instructor');
  const { id } = await params;
  const sp = await searchParams;
  const { m, f, locale } = await getI18n();
  const t = m.teaching;
  const v = m.views;
  const q = new URLSearchParams();
  if (isDate(sp.from)) q.set('from', sp.from!);
  if (isDate(sp.to)) q.set('to', sp.to!);
  let d: Report;
  try {
    d = await serverFetch<Report>('attendance', `/courses/${encodeURIComponent(id)}/report?${q}`);
  } catch (e) {
    if (e instanceof ServiceError && [400, 403, 404].includes(e.status)) notFound();
    throw e;
  }
  const rate = (c: Report['classes'][number]) => (d.enrolled ? Math.min(1, (c.present + c.late) / d.enrolled) : 0);
  const average = d.classes.length ? d.classes.reduce((n, c) => n + rate(c), 0) / d.classes.length : 0;
  const low = d.students.filter((x) => x.percent !== null && x.percent < LOW).length;
  return (
    <>
      <PageHeader back={{ href: '/teaching', label: t.title }} title={`${d.course.code} · ${pick(locale, d.course.title, d.course.titleAr)}`} lead={fill(t.reportLead, { code: d.course.code })} />
      <div className={s.stack}>
        <Panel flush>
          <form className={s.filters} method="get" role="search" aria-label={v.filters}>
            <div>
              <label className={ui.label} htmlFor="cr-from">{v.from}</label>
              <Input id="cr-from" name="from" type="date" defaultValue={q.get('from') ?? ''} />
            </div>
            <div>
              <label className={ui.label} htmlFor="cr-to">{v.to}</label>
              <Input id="cr-to" name="to" type="date" defaultValue={q.get('to') ?? ''} />
            </div>
            <div className={s.row}>
              <Button type="submit">{v.apply}</Button>
              {q.size ? <ButtonLink href={`/teaching/courses/${id}`} variant="ghost">{v.clear}</ButtonLink> : null}
            </div>
          </form>
        </Panel>
        {d.held === 0 ? (
          <Panel><Empty title={t.reportNone} /></Panel>
        ) : (
          <>
            <StatGrid>
              <Stat label={t.reportHeld} icon={<Layers size={17} />} value={f.number(d.held)} note={fill(t.lateAfter, { n: d.lateAfterMinutes })} />
              <Stat label={t.reportAverage} icon={<CalendarCheck size={17} />} value={f.percent(average)} percent={average * 100} />
              <Stat label={t.reportStudents} icon={<Users size={17} />} value={f.number(d.enrolled)} />
              <Stat label={fill(t.reportBelow, { n: LOW })} icon={<TrendingDown size={17} />} tone={low ? 'warn' : 'neutral'} value={f.number(low)} note={t.reportBelowNote} />
            </StatGrid>
            {d.classes.length > 1 ? (
              <Panel title={v.trend} description={v.trendLead}>
                <AttendanceTrend label={v.trend} series={[{ key: d.course.id, label: d.course.code, points: [...d.classes].reverse().map((c) => ({ t: new Date(c.startsAt).getTime(), v: rate(c) * 100 })) }]} />
              </Panel>
            ) : null}
            <div className={s.colsEven}>
              <Panel title={t.reportStudents} description={t.reportStudentsLead} flush>
                <div className={ui.tableWrap} tabIndex={0} style={{ maxHeight: 620, overflowY: 'auto' }}>
                  <table className={ui.table}>
                    <thead>
                      <tr><th>{t.student}</th><th className={ui.num}>{m.attendance.present}</th><th className={ui.num}>{m.attendance.late}</th><th className={ui.num}>{m.attendance.absent}</th><th style={{ minWidth: 130 }}>{t.attendedShare}</th></tr>
                    </thead>
                    <tbody>
                      {d.students.map((x) => (
                        <tr key={x.id}>
                          <td>
                            <span className={ui.cellMain}>{pick(locale, x.fullName, x.fullNameAr)}</span>
                            <span className={ui.cellSub}>{x.studentNumber}</span>
                          </td>
                          <td className={ui.num}>{f.number(x.present)}</td>
                          <td className={ui.num}>{f.number(x.late)}</td>
                          <td className={ui.num}>{f.number(x.absent)}</td>
                          <td>
                            <span className={s.meter}>
                              <Progress percent={x.percent ?? 0} tone={x.percent !== null && x.percent < LOW ? 'warn' : undefined} />
                              <span className={s.meterValue}>{x.percent === null ? '—' : f.percent(x.percent / 100)}</span>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
              <Panel title={t.reportClasses} flush>
                <div className={ui.tableWrap} tabIndex={0} style={{ maxHeight: 620, overflowY: 'auto' }}>
                  <table className={ui.table}>
                    <thead>
                      <tr><th>{m.common.date}</th><th className={ui.num}>{m.attendance.present}</th><th className={ui.num}>{m.attendance.late}</th><th className={ui.num}>{m.attendance.absent}</th><th className={ui.num}>{t.attendedShare}</th></tr>
                    </thead>
                    <tbody>
                      {d.classes.map((c) => (
                        <tr key={c.id}>
                          <td>
                            <Link href={`/teaching/${c.id}`} className={ui.cellMain}>{f.date(c.startsAt)}</Link>
                            <span className={ui.cellSub}>{t[`method_${c.method}`]}</span>
                          </td>
                          <td className={ui.num}>{f.number(c.present)}</td>
                          <td className={ui.num}>{f.number(c.late)}</td>
                          <td className={ui.num}>{f.number(c.absent)}</td>
                          <td className={ui.num}>{f.percent(rate(c))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </div>
          </>
        )}
      </div>
    </>
  );
}
