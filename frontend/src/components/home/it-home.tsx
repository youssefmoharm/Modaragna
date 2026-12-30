import type { ReactNode } from 'react';
import Link from 'next/link';
import { Camera, CircleCheck, CircleX, FlaskConical, Hammer, LogIn, ScrollText, ServerCog, ShieldX, UserPlus, Wrench } from 'lucide-react';
import { MAINTENANCE_PRIORITY_LABELS, MAINTENANCE_STATUS_LABELS, ROLES, type Integration } from '@modaragna/contracts';
import { getI18n } from '@/i18n/server';
import { serverFetch, tryServerFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { servicesHealth } from '@/lib/health';
import { pick } from '@/lib/pick';
import { Empty, PageHeader, Panel, Stat, StatGrid, Tag } from '@/components/ui';
import { HallChart } from '@/components/charts/hall-chart';
import type { Ticket } from '@/components/maintenance/types';
import type { NotificationItem } from '@/lib/types';
import { Hall, type SeatState } from '@/components/plan/hall';
import type { AlarmList } from '@/components/alarms/types';
import { News } from '@/components/platform/news';
import { AlarmPanel } from './alarm-panel';
import { Announcements, Feed, QuickLinks } from './parts';
import h from './home.module.css';
import s from '@/app/(app)/pages.module.css';

type Camera_ = { id: string; active: boolean; health: { online: boolean } | null };
type Summary = {
  denied24h: number;
  failedSignIns24h: number;
  signIns24h: number;
  recentDenied: { occurredAt: string; userEmail: string | null; detail: { path?: string; role?: string; method?: string; service?: string } | null }[];
};
const RANK = { emergency: 0, high: 1, medium: 2, low: 3 } as const;
const urgent = (x: Ticket) => x.priority === 'high' || x.priority === 'emergency';

/** What IT looks after: services, cameras, sign-ins, refused actions and open faults. Every figure is measured or counted when the page opens. */
export async function ItHome({ tabs }: { tabs: ReactNode }) {
  const { m, f, locale } = await getI18n();
  const t = m.homes;
  const [health, cameras, audit, faults, news, alarms, links, ...counts] = await Promise.all([
    servicesHealth(),
    tryServerFetch<{ items: Camera_[] }>('campus', '/cameras'),
    serverFetch<Summary>('user', '/audit/summary'),
    serverFetch<{ items: Ticket[] }>('campus', '/maintenance?status=open'),
    tryServerFetch<{ items: NotificationItem[] }>('notification', '/?filter=all&limit=3'),
    tryServerFetch<AlarmList>('notification', '/alarms?status=open&pageSize=5'),
    tryServerFetch<{ items: Integration[] }>('notification', '/integrations'),
    ...ROLES.map((r) => tryServerFetch<{ total: number }>('user', `/users?role=${r}&pageSize=5`).then((x) => x?.total ?? 0)),
  ]);
  const up = health.filter((x) => x.ok).length;
  const cams = cameras?.items ?? [];
  const state = (c: Camera_) => (!c.active ? 'off' : !c.health ? 'silent' : c.health.online ? 'online' : 'offline');
  const cam = { online: 0, offline: 0, silent: 0, off: 0 };
  cams.forEach((c) => cam[state(c)]++);
  const people = counts.reduce((n, x) => n + x, 0);
  const issues = [...faults.items].sort((a, b) => RANK[a.priority] - RANK[b.priority] || a.createdAt.localeCompare(b.createdAt));
  // Administrators, facility managers and IT are a handful of accounts, so they share one slice.
  const [students = 0, instructors = 0, tas = 0, ...managers] = (['student', 'instructor', 'teaching_assistant', 'administrator', 'facility_manager', 'it_administrator'] as const).map((r) => counts[ROLES.indexOf(r)] ?? 0);

  return (
    <>
      <PageHeader
        title={t.itTitle}
        lead={t.itLead}
        actions={tabs}
        hall={
          <Hall
            label={t.health}
            figure={`${f.number(up + cam.online)}/${f.number(health.length + cams.length)}`}
            figureLabel={m.hall.working}
            caption={m.hall.systems}
            tiers={[
              { key: 'services', label: m.hall.services, value: `${f.number(up)} / ${f.number(health.length)}`, seats: health.map((x) => (x.ok ? 'on' : 'bad')) },
              { key: 'cameras', label: m.hall.cameras, value: `${f.number(cam.online)} / ${f.number(cams.length)}`, seats: cams.map((c) => ({ online: 'on', offline: 'bad', silent: 'warn', off: 'off' })[state(c)] as SeatState) },
            ]}
          />
        }
      />
    <div className={s.stack}>
      <StatGrid>
        <Stat label={t.servicesUp} icon={<ServerCog size={17} />} tone={up === health.length ? 'ok' : 'bad'} value={`${f.number(up)} / ${f.number(health.length)}`} note={t.servicesNote} />
        <Stat label={t.camerasOnline} icon={<Camera size={17} />} tone={cam.offline ? 'warn' : 'ok'} value={cameras ? `${f.number(cam.online)} / ${f.number(cams.length)}` : '—'} note={fill(t.camerasNote, { n: cam.offline })} href="/campus/cameras" />
        <Stat label={t.signIns} icon={<LogIn size={17} />} value={f.number(audit.signIns24h)} note={fill(t.failedNote, { n: audit.failedSignIns24h })} href="/audit?action=sign_in" />
        <Stat label={t.refused} icon={<ShieldX size={17} />} tone={audit.denied24h ? 'warn' : 'neutral'} value={f.number(audit.denied24h)} note={t.refusedNote} href="/audit?result=denied" />
        <Stat label={t.maintenanceNow} icon={<Hammer size={17} />} tone={issues.some(urgent) ? 'warn' : 'neutral'} value={f.number(issues.length)} note={fill(t.maintenanceNote, { n: issues.filter(urgent).length })} href="/maintenance" />
      </StatGrid>

      <Panel title={t.health} description={t.healthLead} flush>
        <ul className={h.health}>
          {health.map((x) => (
            <li key={x.name}>
              <span>{t[`svc_${x.name}`]}</span>
              <Tag tone={x.ok ? 'ok' : 'bad'} icon={x.ok ? <CircleCheck size={14} aria-hidden /> : <CircleX size={14} aria-hidden />}>
                {x.ok ? t.up : t.down}
              </Tag>
              <small>{fill(t.ms, { n: f.number(x.ms) })}</small>
            </li>
          ))}
        </ul>
      </Panel>

      <div className={s.cols}>
        <div className={s.stack}>
          <AlarmPanel alarms={alarms} />
          <Panel title={t.issues} description={t.issuesLead} actions={<Link href="/maintenance" className={s.small}>{t.seeAll}</Link>} flush>
            {issues.length ? (
              <Feed
                items={issues.slice(0, 5).map((x) => ({
                  key: x.id,
                  icon: <Wrench size={15} />,
                  href: `/maintenance/${x.id}`,
                  tone: urgent(x) ? 'bad' : x.priority === 'medium' ? 'warn' : 'neutral',
                  title: x.title,
                  sub: `${MAINTENANCE_PRIORITY_LABELS[locale][x.priority]} · ${x.buildingCode} ${pick(locale, x.spaceName, x.spaceNameAr)}${x.equipmentName ? ` · ${pick(locale, x.equipmentName, x.equipmentNameAr)}` : ''} · ${MAINTENANCE_STATUS_LABELS[locale][x.status]}`,
                  when: f.relative(x.createdAt),
                }))}
              />
            ) : (
              <Empty icon={<CircleCheck size={22} aria-hidden />} title={t.noIssues} />
            )}
          </Panel>
          <Panel title={m.nav.notifications} actions={<Link href="/notifications" className={s.small}>{t.seeAll}</Link>} flush>
            <Announcements items={news?.items ?? []} />
          </Panel>
          <Panel title={t.accounts} actions={<Link href="/users" className={s.small}>{t.seeAll}</Link>}>
            <HallChart
              ariaLabel={t.accounts}
              centre={f.number(people)}
              centreLabel={t.accountsTotal}
              data={[
                { key: 's', label: m.roles.student, value: students, color: 'var(--series-1)' },
                { key: 'i', label: m.roles.instructor, value: instructors, color: 'var(--series-2)' },
                { key: 't', label: m.roles.teaching_assistant, value: tas, color: 'var(--series-3)' },
                { key: 'm', label: t.manage, value: managers.reduce((n, x) => n + x, 0), color: 'var(--series-4)' },
              ]}
            />
          </Panel>
          <Panel title={t.recentRefused} actions={<Link href="/audit?result=denied" className={s.small}>{t.seeAll}</Link>} flush>
            {audit.recentDenied.length ? (
              <Feed
                items={audit.recentDenied.slice(0, 5).map((x, i) => ({
                  key: String(i),
                  icon: <ShieldX size={15} />,
                  tone: 'bad',
                  title: x.userEmail ?? m.audit.system,
                  sub: x.detail?.path
                    ? fill(t.refusedDetail, { role: (m.roles as Record<string, string>)[x.detail.role ?? ''] ?? '', what: [(t as Record<string, string>)[`svc_${x.detail.service}`], x.detail.path].filter(Boolean).join(' ') })
                    : undefined,
                  when: f.relative(x.occurredAt),
                }))}
              />
            ) : (
              <Empty icon={<CircleCheck size={22} aria-hidden />} title={t.noRefused} />
            )}
          </Panel>
        </div>
        <div className={s.stack}>
          <Panel title={t.shortcuts}>
            <QuickLinks
              items={[
                { href: '/users', label: m.nav.users, icon: <UserPlus size={18} aria-hidden /> },
                { href: '/campus/cameras', label: m.nav.cameras, icon: <Camera size={18} aria-hidden /> },
                { href: '/lab-access', label: m.nav.labAccess, icon: <FlaskConical size={18} aria-hidden /> },
                { href: '/audit', label: m.nav.audit, icon: <ScrollText size={18} aria-hidden /> },
              ]}
            />
          </Panel>
          <Panel title={t.integrationsTitle} actions={<Link href="/integrations" className={s.small}>{t.seeAll}</Link>} flush>
            {links ? (
              <ul className={h.health}>
                {links.items.map((x) => (
                  <li key={x.key}>
                    <span>{(m.integrations as Record<string, string>)[`name_${x.key}`]}</span>
                    <Tag tone={({ connected: 'ok', simulated: 'info', not_configured: 'neutral', unavailable: 'bad' } as const)[x.state]}>{m.integrations[`state_${x.state}`]}</Tag>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty title={m.common.notAvailable} />
            )}
          </Panel>
          <News />
          <Panel title={t.cameraHealth}>
            <HallChart
              ariaLabel={t.cameraHealth}
              centre={f.number(cams.length)}
              centreLabel={t.camerasTotal}
              data={[
                { key: 'online', label: t.cam_online, value: cam.online, color: 'var(--series-3)' },
                { key: 'offline', label: t.cam_offline, value: cam.offline, color: 'var(--series-2)' },
                { key: 'silent', label: t.cam_silent, value: cam.silent, color: 'var(--series-4)' },
                { key: 'off', label: t.cam_off, value: cam.off, color: 'var(--idle)' },
              ]}
            />
          </Panel>
        </div>
      </div>
    </div>
    </>
  );
}
