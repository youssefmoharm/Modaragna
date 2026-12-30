import type { Metadata } from 'next';
import Link from 'next/link';
import { BellRing, SlidersHorizontal } from 'lucide-react';
import { ALARM_CATEGORIES, ALARM_CATEGORY_LABELS, ALARM_SEVERITIES, ALARM_SEVERITY_LABELS } from '@modaragna/contracts';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import { Button, ButtonLink, Empty, Field, Input, PageHeader, Panel, Select, Stat, StatGrid, ui } from '@/components/ui';
import { flow } from '@/components/ui/flow';
import { Pager } from '@/components/ui/pager';
import { Hall, type SeatState } from '@/components/plan/hall';
import { AutoRefresh } from '@/components/auto-refresh';
import { DailyBars } from '@/components/dashboard/charts';
import { AlarmQueue } from '@/components/alarms/queue';
import { ActivityFeed } from '@/components/alarms/feed';
import type { AlarmList, AlarmSummary } from '@/components/alarms/types';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Alarm Center' };

const VIEWS = ['open', 'unacknowledged', 'resolved', 'closed', 'all'] as const;
const SORTS = ['severity', 'newest', 'oldest', 'recent'] as const;
const SEAT: Record<(typeof ALARM_SEVERITIES)[number], SeatState> = { critical: 'bad', high: 'bad', medium: 'warn', low: 'on' };
type Params = Partial<Record<'status' | 'severity' | 'category' | 'buildingId' | 'escalated' | 'assigned' | 'q' | 'sort' | 'page', string>>;

export default async function AlarmsPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireRole('administrator', 'facility_manager', 'it_administrator');
  const { m, f, locale } = await getI18n();
  const t = m.alarms;
  const sp = await searchParams;
  const q = new URLSearchParams();
  const one = (k: keyof Params, ok: boolean) => ok && sp[k] && q.set(k, sp[k]!);
  one('status', (VIEWS as readonly string[]).includes(sp.status ?? ''));
  one('severity', (ALARM_SEVERITIES as readonly string[]).includes(sp.severity ?? ''));
  one('category', (ALARM_CATEGORIES as readonly string[]).includes(sp.category ?? ''));
  one('buildingId', /^[0-9a-f-]{36}$/i.test(sp.buildingId ?? ''));
  one('escalated', sp.escalated === 'true');
  one('assigned', sp.assigned === 'me');
  one('sort', (SORTS as readonly string[]).includes(sp.sort ?? ''));
  if (sp.q?.trim()) q.set('q', sp.q.trim().slice(0, 100));
  const status = q.get('status') ?? 'open';
  const filtered = [...q.keys()].some((k) => k !== 'status' && k !== 'sort');
  const page = Math.max(1, Number(sp.page) || 1);
  const [list, sum, buildings] = await Promise.all([
    serverFetch<AlarmList>('notification', `/alarms?${new URLSearchParams([...q, ['page', String(page)]])}`),
    serverFetch<AlarmSummary>('notification', '/alarms/summary'),
    serverFetch<{ items: { id: string; name: string; nameAr: string | null }[] }>('campus', '/buildings'),
  ]);
  const view = (v: string) => {
    const u = new URLSearchParams(q);
    u.set('status', v);
    return `/alarms?${u}`;
  };
  const time = (n: number | null) => (n === null ? '—' : f.span(n));
  return (
    <>
      <AutoRefresh seconds={30} />
      <PageHeader
        title={t.title}
        lead={t.lead}
        actions={
          <>
            <ButtonLink href="/alarms/rules"><SlidersHorizontal size={16} aria-hidden />{t.rules}</ButtonLink>
            <ButtonLink href="/settings#quiet" variant="ghost">{t.myAlerts}</ButtonLink>
          </>
        }
        hall={
          <Hall
            label={t.hallLabel}
            figure={f.number(sum.open)}
            figureLabel={t.hallFigure}
            caption={sum.open ? t.hallCaption : t.allClear}
            tiers={[...ALARM_SEVERITIES].reverse().map((x) => ({
              key: x, label: ALARM_SEVERITY_LABELS[locale][x], value: f.number(sum.severity[x]),
              // With nothing open the hall still has its rows, unlit.
              seats: sum.severity[x] ? Array.from({ length: Math.min(60, sum.severity[x]) }, () => SEAT[x]) : (Array.from({ length: 7 }, () => 'off') as SeatState[]),
            }))}
          />
        }
      />
      <div className={s.stack}>
        <StatGrid label={t.title}>
          <Stat label={t.statUnanswered} tone="bad" value={f.number(sum.unacknowledged)} note={t.statUnansweredNote} href="/alarms?status=unacknowledged" />
          <Stat label={t.statEscalated} tone="bad" value={f.number(sum.escalated)} note={t.statEscalatedNote} href="/alarms?escalated=true" />
          <Stat label={t.statAnswer} value={time(sum.averages.acknowledgeMinutes)} note={t.statAnswerNote} />
          <Stat label={t.statResolve} value={time(sum.averages.resolveMinutes)} note={fill(t.statResolveNote, { n: sum.resolvedWeek })} />
        </StatGrid>
        <nav className={ui.segmented} aria-label={m.common.status} style={{ justifySelf: 'start', maxWidth: '100%', overflowX: 'auto' }}>
          {VIEWS.map((v) => <Link key={v} href={view(v)} aria-current={v === status ? 'page' : undefined}>{t[`view_${v}`]}</Link>)}
        </nav>
        <form method="get" action="/alarms" role="search" className={flow.filters}>
          <input type="hidden" name="status" value={status} />
          <div className={flow.wide}>
            <Field label={m.common.search} htmlFor="al-q"><Input id="al-q" name="q" type="search" placeholder={t.search} defaultValue={sp.q ?? ''} /></Field>
          </div>
          <Field label={t.severity} htmlFor="al-s">
            <Select id="al-s" name="severity" defaultValue={q.get('severity') ?? ''}>
              <option value="">{t.anySeverity}</option>
              {[...ALARM_SEVERITIES].reverse().map((x) => <option key={x} value={x}>{ALARM_SEVERITY_LABELS[locale][x]}</option>)}
            </Select>
          </Field>
          <Field label={t.category} htmlFor="al-c">
            <Select id="al-c" name="category" defaultValue={q.get('category') ?? ''}>
              <option value="">{t.anyCategory}</option>
              {list.categories.map((x) => <option key={x} value={x}>{ALARM_CATEGORY_LABELS[locale][x]}</option>)}
            </Select>
          </Field>
          <Field label={t.building} htmlFor="al-b">
            <Select id="al-b" name="buildingId" defaultValue={q.get('buildingId') ?? ''}>
              <option value="">{t.anyBuilding}</option>
              {buildings.items.map((b) => <option key={b.id} value={b.id}>{pick(locale, b.name, b.nameAr)}</option>)}
            </Select>
          </Field>
          <Field label={t.sort} htmlFor="al-o">
            <Select id="al-o" name="sort" defaultValue={q.get('sort') ?? 'severity'}>
              {SORTS.map((x) => <option key={x} value={x}>{t[`sort_${x}`]}</option>)}
            </Select>
          </Field>
          <div className={flow.actions}>
            <label className={ui.checkbox}><input type="checkbox" name="escalated" value="true" defaultChecked={q.has('escalated')} />{t.onlyEscalated}</label>
            <label className={ui.checkbox}><input type="checkbox" name="assigned" value="me" defaultChecked={q.has('assigned')} />{t.onlyMine}</label>
            <Button type="submit">{t.apply}</Button>
            {filtered ? <ButtonLink href={`/alarms?status=${status}`} variant="ghost">{t.clear}</ButtonLink> : null}
          </div>
        </form>
        <div className={s.cols}>
          <div className={s.stack}>
            <Panel title={fill(t.count, { n: f.number(list.total) })} flush>
              {list.items.length ? <AlarmQueue items={list.items} /> : <Empty icon={<BellRing aria-hidden />} title={filtered ? t.emptyFiltered : t.empty}>{filtered ? undefined : t.emptyLead}</Empty>}
            </Panel>
            <Pager path="/alarms" params={q} page={page} pages={list.pages} />
          </div>
          <div className={s.stack}>
            <Panel title={t.perDay} id="al-day">
              <DailyBars data={sum.daily.map((d) => ({ date: d.day, value: d.n }))} label={t.perDay} valueLabel={t.raised} />
            </Panel>
            <Panel title={t.activity} flush={sum.activity.length > 0}>
              {sum.activity.length ? <ActivityFeed items={sum.activity.slice(0, 8)} /> : <p className={s.muted}>{t.noActivity}</p>}
            </Panel>
          </div>
        </div>
      </div>
    </>
  );
}
