import type { Metadata } from 'next';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { Weekday } from '@/lib/types';
import { Empty, PageHeader, Panel, Tag, ui, type Tone } from '@/components/ui';
import { Pager } from '@/components/ui/pager';
import s from '../../pages.module.css';

export const metadata: Metadata = { title: 'Timetable changes' };

type Named = { fullName: string; fullNameAr: string | null } | null;
type Side = { course: string | null; instructor: Named; room: { name: string; nameAr: string | null; building: string } | null; weekday: Weekday; startTime: string; endTime: string } | null;
type Source = 'create' | 'edit' | 'delete' | 'simulation' | 'cancel' | 'restore' | 'request';
type Change = { id: number; source: Source; reason: string | null; onDate: string | null; changedAt: string; changedBy: Named; before: Side; after: Side };
const TONE: Partial<Record<Source, Tone>> = { create: 'ok', restore: 'ok', delete: 'bad', cancel: 'warn' };

export default async function ChangesPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  await requireRole('administrator');
  const { m, f, locale } = await getI18n();
  const t = m.schedule;
  const page = Math.max(1, Math.min(9999, Number((await searchParams).page) || 1));
  const d = await serverFetch<{ total: number; page: number; pageSize: number; items: Change[] }>('timetable', `/changes?page=${page}`);
  const name = (p: Named) => (p ? pick(locale, p.fullName, p.fullNameAr) : '—');
  const side = (x: Side) =>
    x ? (
      <>
        <span className={ui.cellMain}>{x.course ?? '—'}</span>
        <span className={ui.cellSub}>{`${m.days[x.weekday]} ${x.startTime}–${x.endTime}`}</span>
        <span className={ui.cellSub}>{[x.room ? `${x.room.building} ${pick(locale, x.room.name, x.room.nameAr)}` : null, name(x.instructor)].filter(Boolean).join(' · ')}</span>
      </>
    ) : (
      '—'
    );
  return (
    <>
      <PageHeader back={{ href: '/timetable', label: m.timetable.title }} title={t.historyTitle} lead={t.historyLead} />
      <div className={s.stack}>
        <Panel flush>
          {d.items.length ? (
            <div className={ui.tableWrap} tabIndex={0}>
              <table className={ui.table}>
                <thead>
                  <tr><th>{t.whenCol}</th><th>{t.whatCol}</th><th>{t.beforeCol}</th><th>{t.afterCol}</th><th>{t.byCol}</th></tr>
                </thead>
                <tbody>
                  {d.items.map((x) => (
                    <tr key={x.id}>
                      <td>{f.dateTime(x.changedAt)}</td>
                      <td>
                        <Tag tone={TONE[x.source]}>{t[`source_${x.source}`]}</Tag>
                        {x.onDate ? <span className={ui.cellSub}>{fill(t.onDate, { date: f.weekdayDate(`${x.onDate}T12:00:00Z`) })}</span> : null}
                        {x.reason ? <span className={ui.cellSub} dir="auto">{x.reason}</span> : null}
                      </td>
                      <td>{side(x.before)}</td>
                      <td>{side(x.after)}</td>
                      <td>{name(x.changedBy)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title={t.historyNone} />
          )}
        </Panel>
        <Pager path="/timetable/changes" params={new URLSearchParams()} page={d.page} pages={Math.max(1, Math.ceil(d.total / d.pageSize))} />
      </div>
    </>
  );
}
