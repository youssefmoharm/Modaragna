import type { Metadata } from 'next';
import Link from 'next/link';
import { MAINTENANCE_CATEGORY_LABELS, MAINTENANCE_PRIORITY_LABELS, MAINTENANCE_TARGET_HOURS, REPEAT_FAULT_COUNT, type MaintenanceCategory, type MaintenancePriority } from '@modaragna/contracts';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { campusDate } from '@/lib/clock';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import { Button, Empty, Field, Input, PageHeader, Panel, Select, Stat, StatGrid, ui } from '@/components/ui';
import { flow } from '@/components/ui/flow';
import { DailyBars } from '@/components/dashboard/charts';
import { RankBars } from '@/components/charts/rank-bars';
import s from '../../pages.module.css';

export const metadata: Metadata = { title: 'Maintenance analysis' };

type Row = { reported: number; resolved: number; late: number; averageHours: number | null };
type Analytics = {
  totals: Row & { reopened: number; medianHours: number | null };
  byBuilding: (Row & { buildingId: string; code: string; name: string; nameAr: string | null })[];
  byCategory: (Row & { category: MaintenanceCategory })[];
  byPriority: (Row & { priority: MaintenancePriority })[];
  technicians: { id: string; fullName: string; fullNameAr: string | null; trade: MaintenanceCategory; open: number; overdue: number; resolved: number; averageHours: number | null }[];
  recurring: { spaceId: string; spaceName: string; spaceNameAr: string | null; buildingCode: string; equipmentId: string | null; equipmentName: string | null; equipmentNameAr: string | null; category: MaintenanceCategory | null; n: number }[];
  perDay: { date: string; reported: number; resolved: number }[];
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function MaintenanceAnalytics({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; buildingId?: string }> }) {
  await requireRole('administrator', 'facility_manager', 'it_administrator');
  const { m, f, locale } = await getI18n();
  const t = m.maint;
  const sp = await searchParams;
  const ok = DATE.test(sp.from ?? '') && DATE.test(sp.to ?? '') && sp.from! <= sp.to! && Date.parse(sp.to!) - Date.parse(sp.from!) <= 366 * 86_400_000;
  const from = ok ? sp.from! : campusDate(new Date(Date.now() - 59 * 86_400_000));
  const to = ok ? sp.to! : campusDate();
  const q = new URLSearchParams({ from, to });
  if (/^[0-9a-f-]{36}$/i.test(sp.buildingId ?? '')) q.set('buildingId', sp.buildingId!);
  const [d, buildings] = await Promise.all([
    serverFetch<Analytics>('campus', `/maintenance/analytics?${q}`),
    serverFetch<{ items: { id: string; name: string; nameAr: string | null }[] }>('campus', '/buildings'),
  ]);
  const time = (h: number | null) => (h === null ? '—' : f.span(h * 60));
  const most = (rows: Row[]) => Math.max(1, ...rows.map((r) => r.reported));
  const bMax = most(d.byBuilding);
  const cMax = most(d.byCategory);
  return (
    <>
      <PageHeader back={{ href: '/maintenance', label: t.title }} title={t.analytics} lead={t.analyticsLead} />
      <div className={s.stack}>
        <form method="get" className={flow.filters}>
          <Field label={m.common.from} htmlFor="an-f"><Input id="an-f" type="date" name="from" defaultValue={from} max={campusDate()} /></Field>
          <Field label={m.common.to} htmlFor="an-t"><Input id="an-t" type="date" name="to" defaultValue={to} max={campusDate()} /></Field>
          <Field label={t.building} htmlFor="an-b">
            <Select id="an-b" name="buildingId" defaultValue={q.get('buildingId') ?? ''}>
              <option value="">{t.anyBuilding}</option>
              {buildings.items.map((b) => <option key={b.id} value={b.id}>{pick(locale, b.name, b.nameAr)}</option>)}
            </Select>
          </Field>
          <div className={flow.actions}><Button type="submit">{t.apply}</Button></div>
        </form>
        {d.totals.reported === 0 && d.totals.resolved === 0 ? (
          <Panel><Empty title={t.noData} /></Panel>
        ) : (
          <>
            <StatGrid label={fill(t.period, { from: f.date(from), to: f.date(to) })}>
              <Stat label={t.aReported} value={f.number(d.totals.reported)} />
              <Stat label={t.aResolved} value={f.number(d.totals.resolved)} percent={d.totals.reported ? (d.totals.resolved / d.totals.reported) * 100 : 0} />
              <Stat label={t.aAverage} value={time(d.totals.averageHours)} note={d.totals.medianHours === null ? undefined : fill(t.aMedian, { time: time(d.totals.medianHours) })} />
              <Stat label={t.aLate} tone="warn" value={f.number(d.totals.late)} />
              <Stat label={t.aReopened} tone="warn" value={f.number(d.totals.reopened)} />
            </StatGrid>
            <Panel title={t.perDay} id="mt-day">
              <DailyBars data={d.perDay.map((x) => ({ date: x.date, value: x.reported }))} label={t.perDay} valueLabel={t.aReported} />
            </Panel>
            <div className={s.colsEven}>
              <Panel title={t.byBuilding}>
                <RankBars rows={d.byBuilding.map((b) => ({ key: b.buildingId, label: pick(locale, b.name, b.nameAr), sub: time(b.averageHours), percent: (b.reported / bMax) * 100, value: f.number(b.reported) }))} />
              </Panel>
              <Panel title={t.byCategory}>
                <RankBars rows={d.byCategory.map((c) => ({ key: c.category, label: MAINTENANCE_CATEGORY_LABELS[locale][c.category], sub: time(c.averageHours), percent: (c.reported / cMax) * 100, value: f.number(c.reported) }))} />
              </Panel>
              <Panel title={t.byPriority} description={t.byPriorityLead}>
                <RankBars
                  rows={d.byPriority.map((p) => {
                    const target = MAINTENANCE_TARGET_HOURS[p.priority];
                    const share = p.averageHours === null ? null : (p.averageHours / target) * 100;
                    return { key: p.priority, label: MAINTENANCE_PRIORITY_LABELS[locale][p.priority], sub: fill(t.targetHours, { time: f.span(target * 60) }), percent: share, value: time(p.averageHours), tone: share !== null && share > 100 ? 'bad' : undefined };
                  })}
                />
              </Panel>
              <Panel title={t.recurring} description={fill(t.recurringLead, { n: REPEAT_FAULT_COUNT })} flush={d.recurring.length > 0}>
                {d.recurring.length ? (
                  <ul className={s.list}>
                    {d.recurring.map((r) => (
                      <li key={`${r.spaceId}${r.equipmentId ?? r.category}`}>
                        <Link className={s.itemLink} href={`/maintenance?status=all&q=${encodeURIComponent(r.spaceName)}`}>
                          <span className={s.itemTitle}>{r.equipmentName ? pick(locale, r.equipmentName, r.equipmentNameAr) : r.category ? MAINTENANCE_CATEGORY_LABELS[locale][r.category] : t.noItem}</span>
                          <span className={s.itemMeta}>{`${r.buildingCode} ${pick(locale, r.spaceName, r.spaceNameAr)} · ${fill(t.count, { n: r.n })}`}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={ui.hint}>{t.noRecurring}</p>
                )}
              </Panel>
            </div>
            <Panel title={t.byTechnician} flush>
              <div className={ui.tableWrap} tabIndex={0}>
                <table className={ui.table}>
                  <thead>
                    <tr>
                      <th>{t.technician}</th>
                      <th>{t.trade}</th>
                      <th className={ui.num}>{t.aResolved}</th>
                      <th className={ui.num}>{t.aAverage}</th>
                      <th className={ui.num}>{t.openNow}</th>
                      <th className={ui.num}>{t.overdue}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.technicians.map((x) => (
                      <tr key={x.id}>
                        <td><span className={ui.cellMain}>{pick(locale, x.fullName, x.fullNameAr)}</span></td>
                        <td>{MAINTENANCE_CATEGORY_LABELS[locale][x.trade]}</td>
                        <td className={ui.num}>{f.number(x.resolved)}</td>
                        <td className={ui.num}>{time(x.averageHours)}</td>
                        <td className={ui.num}>{f.number(x.open)}</td>
                        <td className={ui.num}>{f.number(x.overdue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </>
        )}
      </div>
    </>
  );
}
