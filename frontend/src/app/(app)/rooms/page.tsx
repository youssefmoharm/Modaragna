import type { Metadata } from 'next';
import Link from 'next/link';
import { BarChart3, CalendarDays, FlaskConical, Gauge, ListChecks, TriangleAlert } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import { Empty, Notice, PageHeader, Panel, Stat, StatGrid, Tag, ui } from '@/components/ui';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Room use and forecast' };

type RoomRef = { id: string; name: string; nameAr: string | null; building: string; kind: string; capacity: number };
type Alt = { roomId: string; name: string; nameAr: string | null; building: string; capacity: number };
type Slot = {
  kind: 'class' | 'booking'; id: string; date: string; startMin: number; endMin: number;
  course: { code: string; title: string; titleAr: string | null } | null;
  expected: number; basis: 'history' | 'enrolment' | 'request'; samples: number; low: number; high: number;
  room: RoomRef | null; verdict: 'over' | 'tight' | 'ok'; percent: number | null; alternatives: Alt[];
};
type Forecast = {
  from: string; to: string;
  method: { historyMeetings: number; minHistory: number; backtest: { mae: number | null; classes: number } };
  summary: { classes: number; over: number; tight: number; fromEnrolment: number; pendingLabRequests: number };
  items: Slot[];
  peaks: { date: string; hour: number; people: number }[];
  labs: { roomId: string; name: string; nameAr: string | null; building: string; bookedHours: number; timePercent: number }[];
};
type Use = {
  from: string; to: string; method: { underusedBelow: number };
  items: {
    roomId: string; name: string; nameAr: string | null; building: string; kind: string; capacity: number; status: string;
    bookedHours: number; timePercent: number; classesHeld: number; averagePresent: number | null; peakPresent: number | null;
    seatFillPercent: number | null; underused: boolean; crowded: boolean;
  }[];
};

const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

function Meter({ percent, label }: { percent: number; label: string }) {
  return (
    <div className={s.meter} style={{ minWidth: '9rem' }}>
      <div className={s.meterTrack} aria-hidden>
        <div className={s.meterFill} style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
      </div>
      <span className={s.meterValue}>{label}</span>
    </div>
  );
}

export default async function RoomsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  await requireRole('administrator', 'facility_manager');
  const { m, f, locale } = await getI18n();
  const view = (await searchParams).view === 'use' ? 'use' : 'forecast';
  const t = m.insight;
  const roomName = (r: { building: string; name: string; nameAr: string | null }) => `${r.building} · ${pick(locale, r.name, r.nameAr)}`;

  const tabs = (
    <nav className={ui.segmented} aria-label={t.title} style={{ justifySelf: 'start' }}>
      {(['forecast', 'use'] as const).map((v) => (
        <Link key={v} href={`/rooms?view=${v}`} aria-current={v === view ? 'page' : undefined}>
          {t[`view_${v}`]}
        </Link>
      ))}
    </nav>
  );

  if (view === 'use') {
    const u = await serverFetch<Use>('timetable', '/insights/rooms');
    return (
      <>
        <PageHeader title={t.title} lead={t.lead} />
        <div className={s.stack}>
          {tabs}
          <Panel title={t.use} description={`${fill(t.useLead, { under: u.method.underusedBelow })} ${f.date(u.from)} – ${f.date(u.to)}`} id="use" flush>
            {u.items.length ? (
              <div className={ui.tableWrap} tabIndex={0}>
                <table className={ui.table}>
                  <thead>
                    <tr>
                      <th>{t.room}</th>
                      <th>{t.timeUse}</th>
                      <th className={ui.num}>{t.classesHeld}</th>
                      <th className={ui.num}>{t.present}</th>
                      <th>{t.seatFill}</th>
                      <th>
                        <span className="visually-hidden">{m.labs.status}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {u.items.map((r) => (
                      <tr key={r.roomId}>
                        <td>
                          <span className={ui.cellMain}>{roomName(r)}</span>
                          <span className={ui.cellSub}>
                            {t[`kind_${r.kind as 'classroom'}`]} · {fill(t.seats, { n: r.capacity })}
                          </span>
                        </td>
                        <td>
                          <Meter percent={r.timePercent} label={`${f.number(r.timePercent)}%`} />
                          <span className={ui.cellSub}>{t.bookedHours}: {f.number(r.bookedHours)}</span>
                        </td>
                        <td className={ui.num}>{f.number(r.classesHeld)}</td>
                        <td className={ui.num}>{r.averagePresent === null ? '—' : `${f.number(r.averagePresent)} / ${f.number(r.peakPresent ?? 0)}`}</td>
                        <td>{r.seatFillPercent === null ? <span className={ui.cellSub}>{t.noData}</span> : <Meter percent={r.seatFillPercent} label={`${f.number(r.seatFillPercent)}%`} />}</td>
                        <td>
                          <div className={s.chips}>
                            {r.status !== 'available' ? <Tag tone="warn">{t.unavailable}</Tag> : null}
                            {r.crowded ? <Tag tone="bad">{t.crowded}</Tag> : null}
                            {r.underused && r.status === 'available' ? <Tag tone="info">{t.underused}</Tag> : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty icon={<BarChart3 size={28} aria-hidden />} title={t.noData} />
            )}
          </Panel>
        </div>
      </>
    );
  }

  const fc = await serverFetch<Forecast>('timetable', '/insights/forecast');
  const flagged = fc.items.filter((i) => i.verdict !== 'ok').sort((a, b) => (a.verdict === b.verdict ? 0 : a.verdict === 'over' ? -1 : 1));
  const bt = fc.method.backtest;
  return (
    <>
      <PageHeader title={t.title} lead={t.lead} />
      <div className={s.stack}>
        {tabs}
        <StatGrid>
          <Stat label={t.statClasses} icon={<CalendarDays size={17} />} value={f.number(fc.summary.classes)} note={`${f.date(fc.from)} – ${f.date(fc.to)}`} />
          <Stat label={t.statOver} icon={<TriangleAlert size={17} />} tone="bad" value={f.number(fc.summary.over)} />
          <Stat label={t.statTight} icon={<Gauge size={17} />} tone="warn" value={f.number(fc.summary.tight)} />
          <Stat label={t.statEnrolment} icon={<ListChecks size={17} />} tone="neutral" value={f.number(fc.summary.fromEnrolment)} />
          <Stat label={t.statLabRequests} icon={<FlaskConical size={17} />} tone="neutral" value={f.number(fc.summary.pendingLabRequests)} />
        </StatGrid>
        <Notice tone="info">
          {fill(t.method, { n: fc.method.historyMeetings, min: fc.method.minHistory })}{' '}
          {bt.mae === null ? t.backtestNone : fill(t.backtest, { classes: bt.classes, mae: f.number(bt.mae) })}
        </Notice>
        <Panel title={t.shortages} description={t.shortagesLead} id="short" flush>
          {flagged.length ? (
            <div className={ui.tableWrap} tabIndex={0}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th>{t.when}</th>
                    <th>{t.course}</th>
                    <th>{t.room}</th>
                    <th>{t.expected}</th>
                    <th>{t.suggested}</th>
                  </tr>
                </thead>
                <tbody>
                  {flagged.map((i) => (
                    <tr key={`${i.kind}-${i.id}-${i.date}`}>
                      <td>
                        <span className={ui.cellMain}>{f.weekdayDate(`${i.date}T12:00:00Z`)}</span>
                        <span className={ui.cellSub}>
                          {hm(i.startMin)}–{hm(i.endMin)}
                        </span>
                      </td>
                      <td>
                        <span className={ui.cellMain}>{i.course?.code ?? '—'}</span>
                        <span className={ui.cellSub}>{i.kind === 'booking' ? t.booking : i.course ? pick(locale, i.course.title, i.course.titleAr) : ''}</span>
                      </td>
                      <td>
                        <span className={ui.cellMain}>{i.room ? roomName(i.room) : '—'}</span>
                        <Tag tone={i.verdict === 'over' ? 'bad' : 'warn'}>{t[`verdict_${i.verdict as 'over'}`]}</Tag>
                      </td>
                      <td>
                        <span className={ui.cellMain}>{fill(t.expectedOf, { n: i.expected, cap: i.room?.capacity ?? 0 })}</span>
                        <span className={ui.cellSub}>
                          {fill(t[`basis_${i.basis}`], { n: i.samples })}
                          {i.basis === 'history' ? ` · ${fill(t.range, { low: i.low, high: i.high })}` : ''}
                        </span>
                      </td>
                      <td>
                        {i.verdict !== 'over' ? (
                          '—'
                        ) : i.alternatives.length ? (
                          <ul className={s.list} style={{ margin: 0 }}>
                            {i.alternatives.map((a) => (
                              <li key={a.roomId}>
                                {roomName(a)} <span className={ui.cellSub}>{fill(t.seats, { n: a.capacity })}</span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <span className={ui.cellSub}>{t.noSuggestion}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty icon={<BarChart3 size={28} aria-hidden />} title={t.noShortages} />
          )}
        </Panel>
        <div className={s.colsEven}>
          <Panel title={t.peaks} description={t.peaksLead} id="peaks" flush>
            {fc.peaks.length ? (
              <ol className={s.list}>
                {fc.peaks.map((p) => (
                  <li key={`${p.date}-${p.hour}`} className={s.spread}>
                    <span>
                      {f.weekdayDate(`${p.date}T12:00:00Z`)} · {hm(p.hour * 60)}
                    </span>
                    <strong>{fill(t.peakPeople, { n: f.number(p.people) })}</strong>
                  </li>
                ))}
              </ol>
            ) : (
              <p className={s.muted}>{t.noData}</p>
            )}
          </Panel>
          <Panel title={t.labs} description={t.labsLead} id="labs" flush>
            {fc.labs.length ? (
              <ul className={s.list}>
                {fc.labs.map((l) => (
                  <li key={l.roomId}>
                    <div className={s.spread}>
                      <span>{roomName(l)}</span>
                      <span className={s.muted}>
                        {t.bookedHours}: {f.number(l.bookedHours)}
                      </span>
                    </div>
                    <Meter percent={l.timePercent} label={`${f.number(l.timePercent)}%`} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className={s.muted}>{t.noData}</p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
