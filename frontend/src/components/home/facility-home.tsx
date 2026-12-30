import Link from 'next/link';
import { Activity, BarChart3, CameraOff, CircleCheck, DoorOpen, FileText, Gauge, Hammer, Lightbulb, MapPin, OctagonAlert, TriangleAlert, Users, Wrench, Zap } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { serverFetch, tryServerFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { TwinArea, TwinBuilding } from '@/lib/types';
import { MAINTENANCE_STATUS_LABELS } from '@modaragna/contracts';
import { ButtonLink, Empty, PageHeader, Panel, Progress, Stat, StatGrid, ui } from '@/components/ui';
import { AutoRefresh } from '@/components/auto-refresh';
import { HallChart } from '@/components/charts/hall-chart';
import { RankBars } from '@/components/charts/rank-bars';
import { StatusTag } from '@/components/twin/status';
import type { Ticket } from '@/components/maintenance/types';
import type { MaintenanceSummary } from '@/components/maintenance/types';
import type { AlarmList } from '@/components/alarms/types';
import { News } from '@/components/platform/news';
import { AlarmPanel } from './alarm-panel';
import { CampusHall } from './campus-hall';
import { Feed, QuickLinks, type FeedItem } from './parts';
import h from './home.module.css';
import s from '@/app/(app)/pages.module.css';

type Space = { id: string; name: string; nameAr: string | null; kind: string; status: string; unavailableReason: string | null; buildingCode: string };
type RoomUse = { roomId: string; name: string; nameAr: string | null; building: string; timePercent: number | null };
type Recommendation = { id: string; buildingId: string; kind: 'reduce_cooling_lighting' | 'prepare_additional_cooling'; status: string; currentPercent: number; predictedPercent: number };

const tone = (status: string) => (status === 'full' ? 'bad' : status === 'near_full' ? 'warn' : undefined);

/** The facility manager's start page: every building at a glance, then what needs a decision. */
export async function FacilityHome() {
  const { m, f, locale } = await getI18n();
  const t = m.homes;
  const [map, spaces, faults, recs, rooms, work, alarms] = await Promise.all([
    serverFetch<{ buildings: TwinBuilding[]; areas: TwinArea[]; generatedAt: string }>('twin', '/map'),
    serverFetch<{ items: Space[] }>('campus', '/spaces'),
    serverFetch<{ items: Ticket[] }>('campus', '/maintenance?status=open'),
    tryServerFetch<{ items: Recommendation[] }>('energy', '/recommendations'),
    tryServerFetch<{ items: RoomUse[] }>('timetable', '/insights/rooms'),
    serverFetch<MaintenanceSummary>('campus', '/maintenance/summary'),
    tryServerFetch<AlarmList>('notification', '/alarms?status=open&pageSize=5'),
  ]);
  const counted = map.areas.filter((a) => a.count !== null);
  const people = counted.reduce((n, a) => n + (a.count ?? 0), 0);
  const capacity = counted.reduce((n, a) => n + a.capacity, 0);
  const busy = map.areas.filter((a) => a.status === 'near_full' || a.status === 'full');
  const closed = spaces.items.filter((x) => x.status !== 'available');
  const open = (recs?.items ?? []).filter((r) => r.status === 'open');
  const building = new Map(map.buildings.map((b) => [b.id, b]));
  const place = (x: { name: string; nameAr: string | null; buildingCode: string }) => `${x.buildingCode} ${pick(locale, x.name, x.nameAr)}`;

  const alerts: FeedItem[] = [
    ...busy.map((a) => ({ key: `b${a.areaId}`, icon: a.status === 'full' ? <OctagonAlert size={15} /> : <TriangleAlert size={15} />, tone: a.status === 'full' ? ('bad' as const) : ('warn' as const), title: fill(t.alertBusy, { room: place(a), percent: f.percent((a.count ?? 0) / a.capacity) }), href: `/twin/${a.buildingId}` })),
    ...closed.map((x) => ({ key: `c${x.id}`, icon: <DoorOpen size={15} />, tone: 'warn' as const, title: fill(t.alertUnavailable, { room: place(x) }), sub: x.unavailableReason ?? t.reason_none })),
    ...map.areas.filter((a) => a.count === null).map((a) => ({ key: `n${a.areaId}`, icon: <CameraOff size={15} />, tone: 'neutral' as const, title: fill(t.alertNoCount, { room: place(a) }), sub: a.unavailableReason ? (m.twin as Record<string, string>)[`reason_${a.unavailableReason}`] : undefined, href: `/twin/${a.buildingId}` })),
  ];
  const broken = faults.items.filter((x) => x.equipmentName);
  const use = [...(rooms?.items ?? [])].filter((x) => x.timePercent !== null).sort((a, b) => b.timePercent! - a.timePercent!);

  return (
    <>
      <AutoRefresh seconds={60} />
      <PageHeader title={t.facTitle} lead={t.facLead} hall={<CampusHall buildings={map.buildings.map((b) => ({ ...b, people: b.count }))} />} actions={<ButtonLink href="/twin" variant="primary"><Gauge size={16} aria-hidden />{m.nav.twin}</ButtonLink>} />
      <div className={s.stack}>
        <StatGrid>
          <Stat label={t.onCampus} icon={<Users size={17} />} value={f.number(people)} percent={capacity ? (people / capacity) * 100 : 0} note={fill(m.twin.ofCapacity, { capacity: f.number(capacity) })} href="/twin" />
          <Stat label={t.busyAreas} icon={<Activity size={17} />} tone={busy.length ? 'warn' : 'ok'} value={f.number(busy.length)} note={t.busyNote} href="/twin" />
          <Stat label={t.roomsUsable} icon={<DoorOpen size={17} />} tone={closed.length ? 'warn' : 'ok'} value={`${f.number(spaces.items.length - closed.length)} / ${f.number(spaces.items.length)}`} note={fill(t.roomsUsableNote, { n: closed.length })} />
          <Stat label={t.energyOpen} icon={<Lightbulb size={17} />} tone={open.length ? 'warn' : 'neutral'} value={f.number(open.length)} note={t.energyNote} href="/energy" />
          <Stat label={t.maintenanceNow} icon={<Hammer size={17} />} tone={work.overdue || work.emergency ? 'bad' : work.open ? 'warn' : 'neutral'} value={f.number(work.open)} note={fill(t.overdueNote, { urgent: work.emergency + work.high, overdue: work.overdue })} href="/maintenance" />
        </StatGrid>

        <div className={s.cols}>
          <div className={s.stack}>
            <Panel title={t.buildingStatus} description={t.buildingStatusLead} flush>
              <div className={ui.tableWrap} tabIndex={0}>
                <table className={ui.table}>
                  <thead>
                    <tr>
                      <th>{m.common.building}</th>
                      <th>{t.occupancy}</th>
                      <th className={ui.num}>{t.nextHour}</th>
                      <th>{m.common.status}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {map.buildings.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <Link href={`/twin/${b.id}`} className={ui.cellMain}>{pick(locale, b.name, b.nameAr)}</Link>
                          <span className={ui.cellSub}>{b.code}</span>
                        </td>
                        <td style={{ minWidth: 170 }}>
                          <span className={s.meter}>
                            <Progress percent={b.percent ?? 0} tone={tone(b.status)} />
                            <span className={s.meterValue}>{b.percent === null ? '—' : f.percent(b.percent / 100)}</span>
                          </span>
                          <span className={ui.cellSub}>{b.count === null ? '—' : f.number(b.count)} / {f.number(b.capacity)}</span>
                        </td>
                        <td className={ui.num}>{b.prediction ? f.percent(b.prediction.percent / 100) : '—'}</td>
                        <td><StatusTag status={b.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
            <Panel title={t.alerts} flush>
              {alerts.length ? <Feed items={alerts.slice(0, 6)} /> : <Empty icon={<CircleCheck size={22} aria-hidden />} title={t.noAlerts} />}
            </Panel>
            <Panel title={t.brokenEquipment} description={t.brokenLead} flush>
              {broken.length ? (
                <Feed
                  items={broken.slice(0, 5).map((x) => ({
                    key: x.id,
                    icon: <Wrench size={15} />,
                    tone: x.priority === 'emergency' || x.priority === 'high' ? 'bad' : 'warn',
                    title: pick(locale, x.equipmentName!, x.equipmentNameAr),
                    sub: `${x.buildingCode} ${pick(locale, x.spaceName, x.spaceNameAr)} · ${MAINTENANCE_STATUS_LABELS[locale][x.status]}`,
                    href: `/maintenance/${x.id}`,
                  }))}
                />
              ) : (
                <Empty icon={<CircleCheck size={22} aria-hidden />} title={t.brokenNone} />
              )}
            </Panel>
            <Panel title={t.roomUse} description={t.roomUseLead} actions={<Link href="/rooms?view=use" className={s.small}>{t.seeAll}</Link>}>
              {use.length ? (
                <RankBars rows={use.slice(0, 6).map((x) => ({ key: x.roomId, label: `${x.building} ${pick(locale, x.name, x.nameAr)}`, percent: x.timePercent, value: `${f.number(x.timePercent!)}%` }))} />
              ) : (
                <p className={s.muted}>{m.common.notAvailable}</p>
              )}
            </Panel>
          </div>
          <div className={s.stack}>
            <AlarmPanel alarms={alarms} />
            <Panel title={t.roomStatus}>
              <HallChart
                ariaLabel={t.roomStatus}
                centre={f.number(spaces.items.length)}
                centreLabel={t.roomsTotal}
                data={[
                  { key: 'ok', label: t.status_available, value: spaces.items.length - closed.length, color: 'var(--series-1)' },
                  { key: 'no', label: t.status_unavailable, value: closed.length, color: 'var(--series-2)' },
                ]}
              />
            </Panel>
            <Panel title={t.energyOpen} actions={<Link href="/energy" className={s.small}>{t.seeAll}</Link>} flush>
              {open.length ? (
                <Feed
                  items={open.slice(0, 4).map((r) => ({
                    key: r.id,
                    icon: <Zap size={15} />,
                    tone: 'info',
                    title: m.energy[`kind_${r.kind}`],
                    sub: `${building.get(r.buildingId)?.code ?? ''} · ${fill(m.energy.why, { current: f.number(r.currentPercent), predicted: f.number(r.predictedPercent) })}`,
                    href: '/energy',
                  }))}
                />
              ) : (
                <Empty icon={<Lightbulb size={22} aria-hidden />} title={m.energy.noOpen} />
              )}
            </Panel>
            <News />
            <Panel title={t.shortcuts}>
              <QuickLinks
                items={[
                  { href: '/map', label: m.nav.map, icon: <MapPin size={18} aria-hidden /> },
                  { href: '/maintenance?report=1', label: m.maint.report, icon: <Wrench size={18} aria-hidden /> },
                  { href: '/rooms', label: m.nav.roomInsight, icon: <BarChart3 size={18} aria-hidden /> },
                  { href: '/reports', label: m.nav.reports, icon: <FileText size={18} aria-hidden /> },
                ]}
              />
            </Panel>
          </div>
        </div>
      </div>
    </>
  );
}
