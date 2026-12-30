import type { Metadata } from 'next';
import Link from 'next/link';
import { BarChart3, HardHat, Wrench } from 'lucide-react';
import { can, MAINTENANCE_CATEGORIES, MAINTENANCE_CATEGORY_LABELS, MAINTENANCE_PRIORITIES, MAINTENANCE_PRIORITY_LABELS, REPEAT_FAULT_COUNT, REPEAT_FAULT_DAYS } from '@modaragna/contracts';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch, tryServerFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import { Button, ButtonLink, Empty, Field, Input, PageHeader, Panel, Select, Stat, StatGrid, ui } from '@/components/ui';
import { flow } from '@/components/ui/flow';
import { Pager } from '@/components/ui/pager';
import { AutoRefresh } from '@/components/auto-refresh';
import { LateTag, PriorityTag, RepeatTag, StatusTag } from '@/components/maintenance/parts';
import { ReportFault } from '@/components/maintenance/report-fault';
import type { MaintenanceSummary, RoomOption, Technician, TicketPage } from '@/components/maintenance/types';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Maintenance' };

const VIEWS = ['open', 'done', 'all'] as const;
const SORTS = ['urgent', 'due', 'newest', 'oldest'] as const;
const UUID = /^[0-9a-f-]{36}$/i;
type Params = Partial<Record<'status' | 'category' | 'priority' | 'technicianId' | 'buildingId' | 'overdue' | 'mine' | 'q' | 'sort' | 'page' | 'report', string>>;

export default async function MaintenancePage({ searchParams }: { searchParams: Promise<Params> }) {
  const me = await requireRole('instructor', 'teaching_assistant', 'administrator', 'facility_manager', 'it_administrator');
  const { m, f, locale } = await getI18n();
  const t = m.maint;
  const sp = await searchParams;
  const manager = can(me.role, 'maintenance.manage');

  // Only well-formed values reach the service; it checks them again.
  const q = new URLSearchParams();
  const one = (k: keyof Params, ok: boolean) => ok && sp[k] && q.set(k, sp[k]!);
  one('status', (VIEWS as readonly string[]).includes(sp.status ?? ''));
  one('category', (MAINTENANCE_CATEGORIES as readonly string[]).includes(sp.category ?? ''));
  one('priority', (MAINTENANCE_PRIORITIES as readonly string[]).includes(sp.priority ?? ''));
  one('technicianId', sp.technicianId === 'none' || UUID.test(sp.technicianId ?? ''));
  one('buildingId', UUID.test(sp.buildingId ?? ''));
  one('overdue', sp.overdue === 'true');
  one('mine', sp.mine === 'true');
  one('sort', (SORTS as readonly string[]).includes(sp.sort ?? ''));
  if (sp.q?.trim()) q.set('q', sp.q.trim().slice(0, 100));
  const status = q.get('status') ?? 'open';
  const filtered = [...q.keys()].some((k) => k !== 'status' && k !== 'sort');
  const page = Math.max(1, Number(sp.page) || 1);

  const [list, sum, rooms, buildings, technicians] = await Promise.all([
    serverFetch<TicketPage>('campus', `/maintenance?${new URLSearchParams([...q, ['page', String(page)]])}`),
    manager ? serverFetch<MaintenanceSummary>('campus', '/maintenance/summary') : null,
    serverFetch<{ items: RoomOption[] }>('campus', '/spaces'),
    serverFetch<{ items: { id: string; code: string; name: string; nameAr: string | null }[] }>('campus', '/buildings'),
    manager ? tryServerFetch<{ items: Technician[] }>('campus', '/maintenance/technicians') : null,
  ]);
  const view = (v: string) => {
    const u = new URLSearchParams(q);
    u.set('status', v);
    return `/maintenance?${u}`;
  };
  return (
    <>
      <AutoRefresh seconds={60} />
      <PageHeader
        title={t.title}
        lead={manager ? t.lead : t.leadMine}
        actions={
          <>
            <ReportFault rooms={rooms.items} startOpen={sp.report === '1'} />
            {manager ? (
              <>
                <ButtonLink href="/maintenance/analytics"><BarChart3 size={16} aria-hidden />{t.analytics}</ButtonLink>
                <ButtonLink href="/maintenance/technicians"><HardHat size={16} aria-hidden />{t.technicians}</ButtonLink>
              </>
            ) : null}
          </>
        }
      />
      <div className={s.stack}>
        {sum ? (
          <StatGrid label={t.title}>
            <Stat label={t.statOpen} value={f.number(sum.open)} note={fill(t.statOpenNote, { n: sum.reported })} href="/maintenance" />
            <Stat label={t.statUrgent} tone="bad" value={f.number(sum.emergency + sum.high)} note={fill(t.statUrgentNote, { n: sum.emergency })} href="/maintenance?priority=high" />
            <Stat label={t.statOverdue} tone="bad" value={f.number(sum.overdue)} note={t.statOverdueNote} href="/maintenance?overdue=true" />
            <Stat label={t.statUnassigned} tone="warn" value={f.number(sum.unassigned)} note={fill(t.statUnassignedNote, { n: sum.inProgress })} href="/maintenance?technicianId=none" />
            <Stat label={t.statResolved} value={f.number(sum.resolved7d)} note={fill(t.statResolvedNote, { n: sum.awaitingClose })} href="/maintenance?status=done" />
          </StatGrid>
        ) : null}
        <nav className={ui.segmented} aria-label={t.status} style={{ justifySelf: 'start' }}>
          {VIEWS.map((v) => (
            <Link key={v} href={view(v)} aria-current={v === status ? 'page' : undefined}>{t[`filter_${v}`]}</Link>
          ))}
        </nav>
        <form method="get" action="/maintenance" role="search" className={flow.filters}>
          <input type="hidden" name="status" value={status} />
          <div className={flow.wide}>
            <Field label={m.common.search} htmlFor="f-q">
              <Input id="f-q" name="q" type="search" placeholder={t.search} defaultValue={sp.q ?? ''} />
            </Field>
          </div>
          <Field label={t.priority} htmlFor="f-p">
            <Select id="f-p" name="priority" defaultValue={q.get('priority') ?? ''}>
              <option value="">{t.anyPriority}</option>
              {[...MAINTENANCE_PRIORITIES].reverse().map((x) => <option key={x} value={x}>{MAINTENANCE_PRIORITY_LABELS[locale][x]}</option>)}
            </Select>
          </Field>
          <Field label={t.category} htmlFor="f-c">
            <Select id="f-c" name="category" defaultValue={q.get('category') ?? ''}>
              <option value="">{t.anyCategory}</option>
              {MAINTENANCE_CATEGORIES.map((x) => <option key={x} value={x}>{MAINTENANCE_CATEGORY_LABELS[locale][x]}</option>)}
            </Select>
          </Field>
          <Field label={t.building} htmlFor="f-b">
            <Select id="f-b" name="buildingId" defaultValue={q.get('buildingId') ?? ''}>
              <option value="">{t.anyBuilding}</option>
              {buildings.items.map((b) => <option key={b.id} value={b.id}>{pick(locale, b.name, b.nameAr)}</option>)}
            </Select>
          </Field>
          {technicians ? (
            <Field label={t.technician} htmlFor="f-t">
              <Select id="f-t" name="technicianId" defaultValue={q.get('technicianId') ?? ''}>
                <option value="">{t.anyTechnician}</option>
                <option value="none">{t.noTechnician}</option>
                {technicians.items.map((x) => <option key={x.id} value={x.id}>{pick(locale, x.fullName, x.fullNameAr)}</option>)}
              </Select>
            </Field>
          ) : null}
          <Field label={t.sort} htmlFor="f-s">
            <Select id="f-s" name="sort" defaultValue={q.get('sort') ?? 'urgent'}>
              {SORTS.map((x) => <option key={x} value={x}>{t[`sort_${x}`]}</option>)}
            </Select>
          </Field>
          <div className={flow.actions}>
            <label className={ui.checkbox}><input type="checkbox" name="overdue" value="true" defaultChecked={q.has('overdue')} />{t.onlyOverdue}</label>
            {manager ? <label className={ui.checkbox}><input type="checkbox" name="mine" value="true" defaultChecked={q.has('mine')} />{t.mine}</label> : null}
            <Button type="submit">{t.apply}</Button>
            {filtered ? <ButtonLink href={`/maintenance?status=${status}`} variant="ghost">{t.clear}</ButtonLink> : null}
          </div>
        </form>
        <Panel title={fill(t.count, { n: f.number(list.total) })} flush>
          {list.items.length ? (
            <div className={ui.tableWrap} tabIndex={0}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th>{t.priority}</th>
                    <th>{t.fault}</th>
                    <th>{t.where}</th>
                    <th>{t.technician}</th>
                    <th>{t.status}</th>
                    <th>{t.due}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.items.map((x) => {
                    const open = x.status !== 'resolved' && x.status !== 'closed';
                    return (
                      <tr key={x.id}>
                        <td><PriorityTag priority={x.priority} locale={locale} /></td>
                        <td style={{ minWidth: 220 }}>
                          <Link className={ui.cellMain} href={`/maintenance/${x.id}`}><bdi>{x.title}</bdi></Link>
                          <span className={ui.cellSub}>
                            <bdi dir="ltr">{x.reference}</bdi> · {MAINTENANCE_CATEGORY_LABELS[locale][x.category]} · {f.relative(x.createdAt)}
                          </span>
                        </td>
                        <td>
                          <span className={ui.cellMain}>{`${x.buildingCode} ${pick(locale, x.spaceName, x.spaceNameAr)}`}</span>
                          <span className={ui.cellSub}>{x.equipmentName ? pick(locale, x.equipmentName, x.equipmentNameAr) : t.noItem}</span>
                          {open && x.recentReports >= REPEAT_FAULT_COUNT ? <RepeatTag>{fill(t.repeat, { n: x.recentReports, days: REPEAT_FAULT_DAYS })}</RepeatTag> : null}
                        </td>
                        <td>{x.technician ? pick(locale, x.technician.fullName, x.technician.fullNameAr) : <span className={s.muted}>{t.noTechnician}</span>}</td>
                        <td><StatusTag status={x.status} locale={locale} /></td>
                        <td className={flow.nowrap}>
                          {open ? (
                            <>
                              {x.overdue ? <LateTag>{t.overdue}</LateTag> : null}
                              <span className={ui.cellSub}>{f.relative(x.dueAt)}</span>
                            </>
                          ) : x.resolvedAt ? (
                            <span className={ui.cellSub}>{f.dateShort(x.resolvedAt)}</span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty icon={<Wrench aria-hidden />} title={filtered ? t.emptyFiltered : t.empty}>{filtered ? undefined : t.emptyLead}</Empty>
          )}
        </Panel>
        <Pager path="/maintenance" params={q} page={page} pages={Math.ceil(list.total / list.pageSize)} />
      </div>
    </>
  );
}
