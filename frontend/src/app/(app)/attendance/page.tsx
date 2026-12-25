import type { Metadata } from 'next';
import { CheckCircle2, CircleSlash, QrCode } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { courseColor } from '@/lib/course-color';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { AttendanceRecord, Course } from '@/lib/types';
import { ButtonLink, Empty, PageHeader, Panel, Tag, ui } from '@/components/ui';
import { AttendanceDots } from '@/components/attendance/dots';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'My attendance' };

type Attempt = { attemptedAt: string; accepted: boolean; reason: string | null; method: string };

export default async function AttendancePage() {
  await requireRole('student');
  const { m, f, locale } = await getI18n();
  const [courses, mine] = await Promise.all([
    serverFetch<{ items: Course[] }>('user', '/courses'),
    serverFetch<{ records: AttendanceRecord[]; heldPerCourse: { courseId: string; held: number }[]; attempts: Attempt[] }>('attendance', '/mine'),
  ]);
  const byId = new Map(courses.items.map((c) => [c.id, c]));
  const present = new Map<string, number>();
  for (const r of mine.records) if (r.status === 'present') present.set(r.courseId, (present.get(r.courseId) ?? 0) + 1);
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
                        {c?.code} · {fill(m.today.ofHeld, { present: p, held: h.held })}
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
          <Panel title={m.attendance.records} flush>
            {mine.records.length === 0 ? (
              <Empty title={m.attendance.noRecords} />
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
                    {mine.records.map((r) => (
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
          <Panel title={m.attendance.attempts} flush>
            {mine.attempts.length === 0 ? (
              <p className={s.muted} style={{ padding: '0 1.5rem 1.5rem' }}>—</p>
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
    </>
  );
}
