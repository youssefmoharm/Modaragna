import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { PageHeader, Panel, Tag, ui } from '@/components/ui';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Unusual patterns' };

type Room = { roomId: string; name: string; nameAr: string | null; building: string; capacity: number };
type Patterns = {
  rules: { conflictCount: number; conflictDays: number; overCapacityDays: number; labUsageSigma: number; labUsageHistoryDays: number; violatorIncidents: number; violatorDays: number; faultCount: number; faultDays: number };
  bookingConflicts: (Room & { count: number })[];
  overCapacity: (Room & { date: string; present: number })[];
  labUsage: (Room & { count: number; mean: number; limit: number })[];
  repeatViolators: { userId: string; count: number; person: { fullName: string; fullNameAr: string | null; role: string } | null }[];
  repeatFaults: (Room & { equipmentName: string | null; equipmentNameAr: string | null; count: number })[];
};

export default async function PatternsPage() {
  const me = await requireRole('administrator', 'it_administrator');
  const { m, f, locale } = await getI18n();
  const p = m.patterns;
  const d = await serverFetch<Patterns>('timetable', '/patterns');
  const pick = (en: string, ar: string | null) => (locale === 'ar' && ar ? ar : en);
  const room = (r: Room) => `${r.building} ${pick(r.name, r.nameAr)}`;
  const n = (x: number) => f.number(x);

  const block = (id: string, title: string, rule: string, count: number, empty: string, head: string[], rows: ReactNode[][], link?: { href: string; label: string }) => (
    <Panel id={id} description={rule} flush={count > 0}
      title={<span className={s.row}>{title} {count ? <Tag tone="warn">{n(count)}</Tag> : <Tag tone="ok">{n(0)}</Tag>}</span>}
      actions={link && count ? <Link href={link.href}>{link.label}</Link> : undefined}>
      {count ? (
        <div className={ui.tableWrap} tabIndex={0}>
          <table className={ui.table}>
            <thead>
              <tr>
                {head.map((h, i) => (
                  <th key={h} className={i ? ui.num : undefined}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j} className={j ? ui.num : undefined}>{c}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className={s.muted}>{empty}</p>
      )}
    </Panel>
  );

  const r = d.rules;
  return (
    <>
      <PageHeader title={p.title} lead={p.lead} />
      <div className={s.stack}>
        <div className={s.colsEven}>
          {block('conflicts', p.conflicts, fill(p.conflictsRule, { count: r.conflictCount, days: r.conflictDays }), d.bookingConflicts.length, p.conflictsEmpty,
            [p.room, p.times], d.bookingConflicts.map((x) => [room(x), n(x.count)]),
            me.role === 'administrator' ? { href: '/requests', label: m.nav.requests } : undefined)}
          {block('over', p.over, fill(p.overRule, { days: r.overCapacityDays }), d.overCapacity.length, p.overEmpty,
            [p.room, p.date, p.present, p.seats], d.overCapacity.map((x) => [room(x), f.date(x.date), n(x.present), n(x.capacity)]))}
          {block('lab-usage', p.labUsage, fill(p.labUsageRule, { sigma: r.labUsageSigma, days: r.labUsageHistoryDays }), d.labUsage.length, p.labUsageEmpty,
            [p.room, p.today, p.usual, p.limit], d.labUsage.map((x) => [room(x), n(x.count), n(x.mean), n(x.limit)]))}
          {block('violators', p.violators, fill(p.violatorsRule, { count: r.violatorIncidents, days: r.violatorDays }), d.repeatViolators.length, p.violatorsEmpty,
            [p.person, p.incidents], d.repeatViolators.map((x) => [x.person ? pick(x.person.fullName, x.person.fullNameAr) : '—', n(x.count)]),
            { href: '/incidents?status=all', label: m.nav.incidents })}
          {block('faults', p.faults, fill(p.faultsRule, { count: r.faultCount, days: r.faultDays }), d.repeatFaults.length, p.faultsEmpty,
            [p.room, p.reports], d.repeatFaults.map((x) => [`${room(x)} · ${x.equipmentName ? pick(x.equipmentName, x.equipmentNameAr) : p.roomItself}`, n(x.count)]),
            { href: '/maintenance', label: m.nav.maintenance })}
        </div>
      </div>
    </>
  );
}
