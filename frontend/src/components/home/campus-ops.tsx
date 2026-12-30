import type { ReactNode } from 'react';
import Link from 'next/link';
import { BellRing, Building2, CalendarCheck, CalendarDays, ChevronDown, FileText, GraduationCap, Hammer, Inbox, Layers, MapPin, ScrollText, SlidersHorizontal, Siren, ShieldX, Timer, Users } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { getPlatform } from '@/lib/session';
import { SetupSteps } from '@/components/admin/setup-steps';
import { serverFetch, tryServerFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import { Button, ButtonLink, Empty, Field, Input, PageHeader, Panel, Select, Stat, StatGrid, Tag, ui, type Tone } from '@/components/ui';
import { BuildingBars, DailyBars } from '@/components/dashboard/charts';
import { HallChart } from '@/components/charts/hall-chart';
import { RankBars } from '@/components/charts/rank-bars';
import type { Course, TimetableSession } from '@/lib/types';
import type { AlarmList, AlarmSummary } from '@/components/alarms/types';
import type { RoomRequest } from '@/components/requests/types';
import { AlarmPanel } from './alarm-panel';
import { AttendanceTrend } from './trend';
import { CampusHall } from './campus-hall';
import { classesToday, Feed, QuickLinks } from './parts';
import h from './home.module.css';
import c from './ops.module.css';
import s from '@/app/(app)/pages.module.css';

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
  maintenance: { open: number; inProgress: number; overdue: number; byPriority: { emergency: number; high: number; medium: number; low: number } };
  rooms: { roomId: string; name: string; nameAr: string | null; building: string; seatFillPercent: number | null; classesHeld: number }[];
  activity: (Named & { userId: string; role: string; requests: number; classesHeld: number; labEntries: number; labDenied: number })[];
};
type Rate = { held: number; present: number; late: number; absent: number; percent: number | null };
type Overview = Rate & { courses: (Rate & { id: string; code: string; title: string; titleAr: string | null })[]; weeks: (Rate & { week: string })[] };
type State = 'available' | 'occupied' | 'unavailable';
type Options = { buildings: { id: string; code: string; name: string; nameAr: string | null }[]; labs: { id: string; name: string; nameAr: string | null; building: string }[]; staff: (Named & { id: string; role: string })[] };
const STATE_TONE: Record<State, Tone> = { available: 'ok', occupied: 'info', unavailable: 'warn' };
const KEYS = ['from', 'to', 'buildingId', 'departmentId', 'roomKind', 'instructorId', 'labId'] as const;
const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type Event = { id: string; occurredAt: string; userEmail: string | null; fullName: string | null; fullNameAr: string | null; action: string; result: 'success' | 'failure' | 'denied' };

/** Campus operations, for the administrator's start page and as a second view for IT. */
export async function CampusOps({ sp, forIt, tabs }: { sp: Record<string, string | undefined>; forIt: boolean; tabs?: ReactNode }) {
  const { m, f, locale } = await getI18n();
  const t = m.dash;
  const x = m.homes;
  const { simulated } = await getPlatform();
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
  const total = (role: string) => tryServerFetch<{ total: number }>('user', `/users?role=${role}&pageSize=5`).then((r) => r?.total ?? null);
  const [d, opts, depts, sessions, courses, students, instructors, tas, events, alarms, attendance, pending, signal] = await Promise.all([
    serverFetch<Dashboard>('timetable', `/dashboard${q.size ? `?${q}` : ''}`),
    serverFetch<Options>('timetable', '/dashboard/options'),
    serverFetch<{ items: { id: string; code: string; name: string; nameAr: string | null }[] }>('user', '/departments'),
    tryServerFetch<{ items: TimetableSession[] }>('timetable', '/sessions'),
    tryServerFetch<{ items: Course[] }>('user', '/courses'),
    total('student'),
    total('instructor'),
    total('teaching_assistant'),
    tryServerFetch<{ items: Event[] }>('user', '/audit?pageSize=10'),
    tryServerFetch<AlarmList>('notification', '/alarms?status=open&pageSize=5'),
    forIt ? null : tryServerFetch<Overview>('attendance', '/overview'),
    forIt ? null : tryServerFetch<{ items: RoomRequest[] }>('timetable', '/requests?status=pending'),
    tryServerFetch<AlarmSummary>('notification', '/alarms/summary'),
  ]);
  const waiting = pending?.items ?? [];
  const lectures = sessions ? classesToday(sessions.items) : null;
  const base = forIt ? '/dashboard?view=campus' : '/dashboard';
  const byFill = d.rooms.filter((r) => r.seatFillPercent !== null).sort((p, q) => q.seatFillPercent! - p.seatFillPercent!);
  const shared = d.buildings.filter((b) => b.sharedCapacity);
  const name = (p: Named) => pick(locale, p.fullName, p.fullNameAr);
  const pctText = (v: number | null) => (v === null ? '—' : `${f.number(v)}%`);

  return (
    <>
      <PageHeader
        title={t.title}
        lead={t.lead}
        actions={forIt ? tabs : <><ButtonLink href="/rooms" variant="primary">{t.more}</ButtonLink><ButtonLink href="/reports">{m.nav.reports}</ButtonLink></>}
        hall={shared.length ? <CampusHall buildings={shared.map((b) => ({ id: b.buildingId, name: b.name, nameAr: b.nameAr, people: b.sharedPeopleNow, capacity: b.sharedCapacity ?? 0 }))} /> : undefined}
      />
      <div className={s.stack}>
        {!simulated && !forIt ? <SetupSteps /> : null}
        <StatGrid label={x.summary}>
          {forIt ? null : (
            <>
              <Stat label={x.students} icon={<GraduationCap size={17} />} value={students === null ? '—' : f.number(students)} note={courses ? fill(x.studentsNote, { courses: courses.items.length }) : undefined} href="/users?role=student" />
              <Stat label={x.faculty} icon={<Users size={17} />} value={instructors === null || tas === null ? '—' : f.number(instructors + tas)} note={instructors === null ? undefined : fill(x.facultyNote, { instructors, tas: tas ?? 0 })} href="/users?role=instructor" />
              <Stat label={x.lecturesToday} icon={<CalendarDays size={17} />} value={lectures ? f.number(lectures.today.length) : '—'} note={lectures ? fill(x.classesNow, { n: lectures.running }) : undefined} href="/timetable" />
            </>
          )}
          <Stat
            label={x.occupancy}
            icon={<Building2 size={17} />}
            value={d.sharedNow?.counted ? pctText(d.sharedNow.percent) : '—'}
            percent={d.sharedNow?.counted ? d.sharedNow.percent : undefined}
            note={d.sharedNow?.counted ? fill(x.occupancyNote, { people: f.number(d.sharedNow.people), capacity: f.number(d.sharedNow.capacity) }) : t.sharedNone}
            href={forIt ? undefined : '/twin'}
          />
          <Stat label={t.openRequests} icon={<Inbox size={17} />} tone={d.requests.urgentOpen ? 'warn' : 'neutral'} value={f.number(d.requests.open)} note={fill(t.urgentNote, { n: d.requests.urgentOpen })} href={forIt ? undefined : '/requests'} />
          <Stat label={x.maintenanceNow} icon={<Hammer size={17} />} tone={d.maintenance.overdue ? 'bad' : d.maintenance.byPriority.high + d.maintenance.byPriority.emergency ? 'warn' : 'neutral'} value={f.number(d.maintenance.open)} note={fill(x.overdueNote, { urgent: d.maintenance.byPriority.high + d.maintenance.byPriority.emergency, overdue: d.maintenance.overdue })} href="/maintenance" />
          <Stat label={x.alarmsTitle} icon={<BellRing size={17} />} tone={signal?.critical ? 'bad' : signal?.open ? 'warn' : 'neutral'} value={signal ? f.number(signal.open) : '—'} note={signal ? fill(x.alarmsWaiting, { n: signal.unacknowledged }) : undefined} href="/alarms" />
        </StatGrid>

        {forIt ? null : (
          <div className={s.colsEven}>
            <AlarmPanel alarms={alarms} />
            <Panel title={x.pendingTitle} actions={<Link href="/requests" className={s.small}>{x.seeAll}</Link>} flush>
              {waiting.length ? (
                <Feed
                  items={waiting.slice(0, 5).map((r) => ({
                    key: r.id,
                    icon: <Inbox size={15} />,
                    tone: 'info',
                    title: `${r.course?.code ?? ''} · ${pick(locale, r.requester?.fullName ?? '', r.requester?.fullNameAr)}`,
                    sub: `${r.date ? f.weekdayDate(`${r.date}T12:00:00Z`) : m.days[r.weekday]} ${r.startTime}–${r.endTime} · ${fill(x.pendingPeople, { n: r.expectedSize })}`,
                    href: `/requests?open=${r.id}`,
                  }))}
                />
              ) : (
                <Empty icon={<Inbox size={22} aria-hidden />} title={x.pendingNone} />
              )}
            </Panel>
          </div>
        )}
        {attendance ? (
          <Panel title={x.attTitle} description={x.attLead} actions={<Link href="/reports" className={s.small}>{m.nav.reports}</Link>}>
            {attendance.held ? (
              <div className={s.colsEven}>
                <div className={s.stackSm}>
                  <StatGrid>
                    <Stat label={x.attendance} icon={<CalendarCheck size={17} />} value={pctText(attendance.percent)} percent={attendance.percent} note={fill(x.attNote, { late: f.number(attendance.late), absent: f.number(attendance.absent) })} />
                  </StatGrid>
                  <AttendanceTrend label={x.attTitle} series={[{ key: 'all', label: x.attendance, points: attendance.weeks.filter((w) => w.percent !== null).map((w) => ({ t: Date.parse(`${w.week}T12:00:00Z`), v: w.percent! })) }]} />
                </div>
                <div className={s.stackSm}>
                  <h3 className={c.sectionTitle}>{x.attLowest}</h3>
                  <RankBars rows={attendance.courses.slice(0, 6).map((r) => ({ key: r.id, label: `${r.code} ${pick(locale, r.title, r.titleAr)}`, sub: fill(x.classesHeldN, { n: r.held }), percent: r.percent, value: pctText(r.percent) }))} />
                </div>
              </div>
            ) : (
              <p className={s.muted}>{x.attNone}</p>
            )}
          </Panel>
        ) : null}

        <details className={c.scope} open={q.size > 0}>
          <summary>
            <span>
              <strong>{fill(x.showing, { from: f.date(d.filters.from), to: f.date(d.filters.to) })}</strong>
              {q.size ? <Tag tone="info">{x.filtered}</Tag> : null}
            </span>
            <span className={c.scopeButton}>
              <SlidersHorizontal size={15} aria-hidden />
              {t.filters}
              <ChevronDown size={15} aria-hidden />
            </span>
          </summary>
          <form method="get" action="/dashboard" className={c.filters}>
            {forIt ? <input type="hidden" name="view" value="campus" /> : null}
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
              {q.size ? <ButtonLink href={base} variant="ghost">{t.reset}</ButtonLink> : null}
            </div>
          </form>
        </details>

        <div className={h.third}>
          <Panel title={t.roomsNow} id="now">
            <HallChart
              ariaLabel={t.roomsNow}
              centre={f.number(d.campus.classrooms + d.campus.laboratories)}
              centreLabel={x.roomsTotal}
              data={[
                { key: 'free', label: t.availableNow, value: d.campus.available, color: 'var(--series-3)' },
                { key: 'used', label: t.occupiedNow, value: d.campus.occupied, color: 'var(--series-1)' },
                { key: 'off', label: t.unavailable, value: d.campus.unavailable, color: 'var(--series-2)' },
              ]}
            />
            <p className={c.under}>{`${t.buildings}: ${f.number(d.campus.buildings)} · ${t.classrooms}: ${f.number(d.campus.classrooms)} · ${t.laboratories}: ${f.number(d.campus.laboratories)}`}</p>
          </Panel>
          <Panel title={x.occupancyByBuilding} description={x.occupancyLead}>
            {shared.length ? (
              <RankBars
                rows={shared.map((b) => {
                  const p = b.sharedPeopleNow === null ? null : (b.sharedPeopleNow / b.sharedCapacity!) * 100;
                  return { key: b.buildingId, label: pick(locale, b.name, b.nameAr), percent: p, value: b.sharedPeopleNow === null ? '—' : `${f.number(b.sharedPeopleNow)} / ${f.number(b.sharedCapacity!)}`, tone: p !== null && p >= 100 ? 'bad' : p !== null && p >= 80 ? 'warn' : undefined };
                })}
              />
            ) : (
              <p className={s.muted}>{t.sharedNone}</p>
            )}
          </Panel>
          <Panel title={x.seatsByRoom} description={x.seatsByRoomLead}>
            {byFill.length ? (
              <RankBars rows={byFill.slice(0, 6).map((r) => ({ key: r.roomId, label: `${r.building} ${pick(locale, r.name, r.nameAr)}`, sub: fill(x.classesHeldN, { n: r.classesHeld }), percent: r.seatFillPercent, value: pctText(r.seatFillPercent) }))} />
            ) : (
              <p className={s.muted}>{x.noHeld}</p>
            )}
          </Panel>
        </div>

        {forIt ? null : (
          <div className={s.cols}>
            <Panel title={x.recentEvents} description={x.recentEventsLead} actions={<Link href="/audit" className={s.small}>{x.seeAll}</Link>} flush>
              {events?.items.length ? (
                <Feed
                  items={events.items.slice(0, 5).map((e) => ({
                    key: e.id,
                    icon: <ScrollText size={15} />,
                    tone: e.result === 'success' ? 'neutral' : e.result === 'denied' ? 'bad' : 'warn',
                    title: m.audit.actions[e.action] ?? e.action,
                    sub: `${(e.fullName && pick(locale, e.fullName, e.fullNameAr)) ?? e.userEmail ?? m.audit.system} · ${m.audit[`result_${e.result}`]}`,
                    when: f.relative(e.occurredAt),
                  }))}
                />
              ) : (
                <Empty title={x.noEvents} />
              )}
            </Panel>
            <Panel title={x.manage}>
              <QuickLinks
                items={[
                  { href: '/users', label: m.nav.users, icon: <Users size={18} aria-hidden /> },
                  { href: '/campus', label: m.nav.campus, icon: <Building2 size={18} aria-hidden /> },
                  { href: '/timetable', label: m.nav.timetable, icon: <CalendarDays size={18} aria-hidden /> },
                  { href: '/departments', label: m.nav.departments, icon: <Layers size={18} aria-hidden /> },
                  { href: '/map', label: m.nav.map, icon: <MapPin size={18} aria-hidden /> },
                  { href: '/reports', label: m.nav.reports, icon: <FileText size={18} aria-hidden /> },
                ]}
              />
            </Panel>
          </div>
        )}

        <section className={s.stackSm} aria-labelledby="period">
          <h2 id="period" className={c.sectionTitle}>{fill(t.period, { from: f.date(d.filters.from), to: f.date(d.filters.to) })}</h2>
          <StatGrid>
            <Stat label={t.timeBooked} icon={<Timer size={17} />} value={pctText(d.utilisation.timePercent)} note={x.teachingTimeNote} percent={d.utilisation.timePercent} />
            <Stat label={t.seatsFilled} icon={<GraduationCap size={17} />} value={pctText(d.utilisation.seatFillPercent)} note={fill(t.seatsFilledNote, { n: f.number(d.utilisation.classesHeld) })} percent={d.utilisation.seatFillPercent} />
            <Stat label={t.decided} icon={<Inbox size={17} />} tone="neutral" value={`${f.number(d.requests.approved)} / ${f.number(d.requests.rejected)}`} note={fill(t.createdNote, { n: d.requests.created })} />
            <Stat label={t.incidents} icon={<Siren size={17} />} tone={d.access.openIncidents ? 'bad' : 'neutral'} value={f.number(d.access.openIncidents)} note={fill(t.highNote, { n: d.access.bySeverity.high })} href="/incidents" />
            <Stat label={t.denied} icon={<ShieldX size={17} />} tone="neutral" value={f.number(d.access.denied)} note={fill(simulated ? t.deniedNote : m.live.labAttempts, { n: d.access.attempts })} />
          </StatGrid>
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
