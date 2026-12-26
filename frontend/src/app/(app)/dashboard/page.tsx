import type { Metadata } from 'next';
import Link from 'next/link';
import { getI18n } from '@/i18n/server';
import { getPlatform, requireRole } from '@/lib/session';
import { SetupSteps } from '@/components/admin/setup-steps';
import { serverFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import { Button, ButtonLink, Empty, Field, Input, PageHeader, Panel, Select, Stat, Tag, ui, type Tone } from '@/components/ui';
import { BuildingBars, DailyBars } from '@/components/dashboard/charts';
import s from '../pages.module.css';
import c from './dashboard.module.css';

export const metadata: Metadata = { title: 'Campus operations' };

type Named = { fullName: string; fullNameAr: string | null };
type Dashboard = {
  filters: { from: string; to: string };
  campus: { buildings: number; classrooms: number; laboratories: number; available: number; occupied: number; unavailable: number };
  utilisation: { timePercent: number | null; seatFillPercent: number | null; classesHeld: number; underused: number; crowded: number };
  sharedNow: { areas: number; counted: number; people: number; capacity: number; percent: number | null } | null;
  labs: { roomId: string; name: string; nameAr: string | null; building: string; restricted: boolean; state: State; deniedInPeriod: number; entriesInPeriod: number; openIncidents: number }[];
  requests: { open: number; urgentOpen: number; created: number; approved: number; rejected: number; perDay: { date: string; value: number }[] };
  access: { attempts: number; denied: number; openIncidents: number; bySeverity: { high: number }; deniedPerDay: { date: string; value: number }[] };
  buildings: { buildingId: string; code: string; name: string; nameAr: string | null; classrooms: number; laboratories: number; occupiedNow: number; timePercent: number | null; sharedPeopleNow: number | null; sharedCapacity: number | null }[];
  activity: (Named & { userId: string; role: string; requests: number; classesHeld: number; labEntries: number; labDenied: number })[];
};
type State = 'available' | 'occupied' | 'unavailable';
type Options = { buildings: { id: string; code: string; name: string; nameAr: string | null }[]; labs: { id: string; name: string; nameAr: string | null; building: string }[]; staff: (Named & { id: string; role: string })[] };
const STATE_TONE: Record<State, Tone> = { available: 'ok', occupied: 'info', unavailable: 'warn' };
const KEYS = ['from', 'to', 'buildingId', 'departmentId', 'roomKind', 'instructorId', 'labId'] as const;
const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await requireRole('administrator', 'it_administrator');
  const { m, f, locale } = await getI18n();
  const t = m.dash;
  const { simulated } = await getPlatform();
  const sp = await searchParams;
  // Only well-formed values reach the service; it validates them again.
  const q = new URLSearchParams();
  for (const k of KEYS) {
    const v = sp[k];
    if (!v) continue;
    if ((k === 'from' || k === 'to') && !DATE.test(v)) continue;
    if (k === 'roomKind' && v !== 'classroom' && v !== 'laboratory') continue;
    if (k !== 'from' && k !== 'to' && k !== 'roomKind' && !UUID.test(v)) continue;
    q.set(k, v);
  }
  const [d, opts, depts] = await Promise.all([
    serverFetch<Dashboard>('timetable', `/dashboard${q.size ? `?${q}` : ''}`),
    serverFetch<Options>('timetable', '/dashboard/options'),
    serverFetch<{ items: { id: string; code: string; name: string; nameAr: string | null }[] }>('user', '/departments'),
  ]);
  const name = (p: Named) => pick(locale, p.fullName, p.fullNameAr);
  const pctText = (v: number | null) => (v === null ? '—' : `${f.number(v)}%`);

  return (
    <>
      <PageHeader title={t.title} lead={t.lead} actions={<ButtonLink href="/rooms">{t.more}</ButtonLink>} />
      <div className={s.stack}>
        {!simulated && me.role === 'administrator' ? <SetupSteps /> : null}
        <section className={c.live} aria-labelledby="now">
          <h2 id="now">{t.roomsNow}</h2>
          <div className={c.liveFigures}>
            <Stat label={t.buildings} value={f.number(d.campus.buildings)} />
            <Stat label={t.classrooms} value={f.number(d.campus.classrooms)} />
            <Stat label={t.laboratories} value={f.number(d.campus.laboratories)} />
            <Stat label={t.availableNow} value={f.number(d.campus.available)} />
            <Stat label={t.occupiedNow} value={f.number(d.campus.occupied)} />
            <Stat label={t.unavailable} value={f.number(d.campus.unavailable)} />
          </div>
        </section>

        <Panel title={t.filters} id="filters">
          <form method="get" action="/dashboard" className={c.filters}>
            <Field label={t.building} htmlFor="f-b">
              <Select id="f-b" name="buildingId" defaultValue={sp.buildingId ?? ''}>
                <option value="">{t.any}</option>
                {opts.buildings.map((b) => (
                  <option key={b.id} value={b.id}>{`${b.code} · ${pick(locale, b.name, b.nameAr)}`}</option>
                ))}
              </Select>
            </Field>
            <Field label={t.department} htmlFor="f-d">
              <Select id="f-d" name="departmentId" defaultValue={sp.departmentId ?? ''}>
                <option value="">{t.any}</option>
                {depts.items.map((x) => (
                  <option key={x.id} value={x.id}>{`${x.code} · ${pick(locale, x.name, x.nameAr)}`}</option>
                ))}
              </Select>
            </Field>
            <Field label={t.roomType} htmlFor="f-k">
              <Select id="f-k" name="roomKind" defaultValue={sp.roomKind ?? ''}>
                <option value="">{t.any}</option>
                <option value="classroom">{m.insight.kind_classroom}</option>
                <option value="laboratory">{m.insight.kind_laboratory}</option>
              </Select>
            </Field>
            <Field label={t.lab} htmlFor="f-l">
              <Select id="f-l" name="labId" defaultValue={sp.labId ?? ''}>
                <option value="">{t.any}</option>
                {opts.labs.map((l) => (
                  <option key={l.id} value={l.id}>{`${l.building} · ${pick(locale, l.name, l.nameAr)}`}</option>
                ))}
              </Select>
            </Field>
            <Field label={t.instructor} htmlFor="f-i">
              <Select id="f-i" name="instructorId" defaultValue={sp.instructorId ?? ''}>
                <option value="">{t.any}</option>
                {opts.staff.map((p) => (
                  <option key={p.id} value={p.id}>{`${name(p)} · ${m.roles[p.role as 'instructor']}`}</option>
                ))}
              </Select>
            </Field>
            <Field label={t.from} htmlFor="f-from">
              <Input id="f-from" type="date" name="from" defaultValue={d.filters.from} />
            </Field>
            <Field label={t.to} htmlFor="f-to">
              <Input id="f-to" type="date" name="to" defaultValue={d.filters.to} />
            </Field>
            <div className={c.filterActions}>
              <Button type="submit" variant="primary">{t.apply}</Button>
              {q.size ? <ButtonLink href="/dashboard" variant="ghost">{t.reset}</ButtonLink> : null}
            </div>
          </form>
        </Panel>

        <section className={c.period} aria-labelledby="period">
          <h2 id="period">{fill(t.period, { from: f.date(d.filters.from), to: f.date(d.filters.to) })}</h2>
          <div className={c.figures}>
            <Stat label={t.timeBooked} value={pctText(d.utilisation.timePercent)} />
            <Stat label={t.seatsFilled} value={pctText(d.utilisation.seatFillPercent)} note={fill(t.seatsFilledNote, { n: f.number(d.utilisation.classesHeld) })} />
            <Stat
              label={t.sharedNow}
              value={d.sharedNow?.counted ? pctText(d.sharedNow.percent) : '—'}
              note={d.sharedNow?.counted ? fill(t.sharedNowNote, { people: f.number(d.sharedNow.people), capacity: f.number(d.sharedNow.capacity), counted: d.sharedNow.counted }) : t.sharedNone}
            />
            <Stat label={t.openRequests} value={f.number(d.requests.open)} note={fill(t.urgentNote, { n: d.requests.urgentOpen })} />
            <Stat label={t.decided} value={`${f.number(d.requests.approved)} / ${f.number(d.requests.rejected)}`} note={fill(t.createdNote, { n: d.requests.created })} />
            <Stat label={t.incidents} value={f.number(d.access.openIncidents)} note={fill(t.highNote, { n: d.access.bySeverity.high })} />
            <Stat label={t.denied} value={f.number(d.access.denied)} note={fill(simulated ? t.deniedNote : m.live.labAttempts, { n: d.access.attempts })} />
          </div>
        </section>

        <div className={s.colsEven}>
          <Panel title={t.requestsPerDay} id="rq-day">
            <DailyBars data={d.requests.perDay} label={t.requestsPerDay} valueLabel={t.requests} />
          </Panel>
          <Panel title={t.deniedPerDay} id="dn-day">
            <DailyBars data={d.access.deniedPerDay} label={t.deniedPerDay} valueLabel={t.refusals} color="var(--series-2)" />
          </Panel>
        </div>

        <Panel title={t.buildingUse} description={t.buildingUseLead} id="bld" flush>
          {d.buildings.length ? (
            <>
              <div className={c.chart}>
                <BuildingBars data={d.buildings} label={t.buildingUse} categoryLabel={t.building} />
              </div>
              <div className={ui.tableWrap} tabIndex={0}>
                <table className={ui.table}>
                  <thead>
                    <tr>
                      <th>{t.buildingTable}</th>
                      <th className={ui.num}>{t.classrooms}</th>
                      <th className={ui.num}>{t.laboratories}</th>
                      <th className={ui.num}>{t.inUse}</th>
                      <th className={ui.num}>{t.timeShort}</th>
                      <th className={ui.num}>{t.sharedShort}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.buildings.map((b) => (
                      <tr key={b.buildingId}>
                        <td>{`${b.code} · ${pick(locale, b.name, b.nameAr)}`}</td>
                        <td className={ui.num}>{f.number(b.classrooms)}</td>
                        <td className={ui.num}>{f.number(b.laboratories)}</td>
                        <td className={ui.num}>{f.number(b.occupiedNow)}</td>
                        <td className={ui.num}>{pctText(b.timePercent)}</td>
                        <td className={ui.num}>{b.sharedPeopleNow === null ? '—' : `${f.number(b.sharedPeopleNow)} / ${f.number(b.sharedCapacity ?? 0)}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <Empty title={t.noRooms} />
          )}
        </Panel>

        <Panel title={t.labsTitle} description={simulated ? t.labsLead : m.live.labsState} id="labs" flush>
          {d.labs.length ? (
            <div className={ui.tableWrap} tabIndex={0}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th>{t.lab}</th>
                    <th>{m.labs.status}</th>
                    <th className={ui.num}>{t.entries}</th>
                    <th className={ui.num}>{t.refused}</th>
                    <th className={ui.num}>{t.openInc}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.labs.map((l) => (
                    <tr key={l.roomId}>
                      <td>
                        <span className={ui.cellMain}>{`${l.building} · ${pick(locale, l.name, l.nameAr)}`}</span>
                        {l.restricted ? <span className={ui.cellSub}>{t.restricted}</span> : null}
                      </td>
                      <td>
                        <Tag tone={STATE_TONE[l.state]}>{t[`state_${l.state}`]}</Tag>
                      </td>
                      <td className={ui.num}>{f.number(l.entriesInPeriod)}</td>
                      <td className={ui.num}>{f.number(l.deniedInPeriod)}</td>
                      <td className={ui.num}>{l.openIncidents ? <Link href="/incidents">{f.number(l.openIncidents)}</Link> : '0'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title={t.noRooms} />
          )}
        </Panel>

        <Panel title={t.activity} description={t.activityLead} id="act" flush>
          {d.activity.some((a) => a.requests + a.classesHeld + a.labEntries + a.labDenied > 0) ? (
            <div className={ui.tableWrap} tabIndex={0}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th>{t.person}</th>
                    <th className={ui.num}>{t.requests}</th>
                    <th className={ui.num}>{t.classesHeld}</th>
                    <th className={ui.num}>{t.entries}</th>
                    <th className={ui.num}>{t.refused}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.activity.map((a) => (
                    <tr key={a.userId}>
                      <td>
                        <span className={ui.cellMain}>{name(a)}</span>
                        <span className={ui.cellSub}>{m.roles[a.role as 'instructor']}</span>
                      </td>
                      <td className={ui.num}>{f.number(a.requests)}</td>
                      <td className={ui.num}>{f.number(a.classesHeld)}</td>
                      <td className={ui.num}>{f.number(a.labEntries)}</td>
                      <td className={ui.num}>{f.number(a.labDenied)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title={t.noActivity} />
          )}
        </Panel>
      </div>
    </>
  );
}
