import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { ALARM_CATEGORY_LABELS, ALARM_STATUS_LABELS, ALARM_STATUSES } from '@modaragna/contracts';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch, ServiceError, tryServerFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import { ButtonLink, Notice, PageHeader, Panel, Tag, type Tone } from '@/components/ui';
import { Facts, Flow, flow, Timeline } from '@/components/ui/flow';
import { AutoRefresh } from '@/components/auto-refresh';
import { AlarmActions } from '@/components/alarms/actions';
import { sayAlarm } from '@/components/alarms/feed';
import { AlarmStatusTag, alarmText, isOpen, SeverityTag } from '@/components/alarms/parts';
import type { AlarmDetail, AlarmPerson } from '@/components/alarms/types';
import a from '@/components/alarms/alarms.module.css';
import s from '../../pages.module.css';

export const metadata: Metadata = { title: 'Alarm' };

const TONE: Record<string, Tone> = { detected: 'bad', repeated: 'warn', continued: 'warn', escalated: 'bad', severity_changed: 'warn', resolved: 'ok', condition_cleared: 'ok', closed: 'ok', reopened: 'bad', noted: 'neutral' };

export default async function AlarmPage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole('administrator', 'facility_manager', 'it_administrator');
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { m, f, locale } = await getI18n();
  const t = m.alarms;
  const [d, people] = await Promise.all([
    serverFetch<AlarmDetail>('notification', `/alarms/${id}`).catch((e) => {
      // Another team's alarm looks the same as one that does not exist.
      if (e instanceof ServiceError && (e.status === 404 || e.status === 403)) notFound();
      throw e;
    }),
    tryServerFetch<{ items: NonNullable<AlarmPerson>[] }>('notification', '/alarms/people'),
  ]);
  const x = d.alarm;
  const name = (p: AlarmPerson) => (p ? pick(locale, p.fullName, p.fullNameAr) : null);
  const names = new Map((people?.items ?? []).map((p) => [p.id, name(p)!]));
  const and = new Intl.ListFormat(locale === 'ar' ? 'ar' : 'en', { type: 'conjunction' });
  const at = ALARM_STATUSES.indexOf(x.status);
  // When each step was reached, from the history itself.
  const reached = (to: string) => d.history.findLast((h) => h.to === to)?.at;
  const history = await Promise.all(d.history.map(async (h) => ({ h, what: await sayAlarm(h, names) })));
  return (
    <>
      <AutoRefresh seconds={30} />
      <PageHeader back={{ href: '/alarms', label: t.title }} title={alarmText(locale, x, 'title')} lead={<><bdi dir="ltr">{x.reference}</bdi>{` · ${ALARM_CATEGORY_LABELS[locale][x.category]}${x.place ? ` · ${pick(locale, x.place, x.placeAr)}` : ''}`}</>} />
      <div className={s.stack}>
        <Panel>
          <div className={flow.steps}>
            <div className={s.row}>
              <SeverityTag severity={x.severity} locale={locale} />
              <AlarmStatusTag status={x.status} locale={locale} />
              {x.simulated ? <Tag>{t.simulated}</Tag> : null}
              {x.nextEscalationAt && isOpen(x.status) ? <span className={s.muted}>{fill(t.escalatesAt, { team: and.format(d.rule.escalateTo.map((r) => m.roles[r])), when: f.relative(x.nextEscalationAt) })}</span> : null}
            </div>
            <Flow
              label={fill(t.step, { n: at + 1, total: ALARM_STATUSES.length, name: ALARM_STATUS_LABELS[locale][x.status] })}
              at={at}
              over={x.status === 'closed'}
              steps={ALARM_STATUSES.map((k) => {
                const when = k === 'detected' ? x.detectedAt : reached(k);
                return { key: k, label: ALARM_STATUS_LABELS[locale][k], when: when ? f.dateTime(when) : null };
              })}
            />
          </div>
        </Panel>
        <div className={flow.split}>
          <div className={s.stack}>
            <Panel title={t.details}>
              <div className={flow.steps}>
                <p className={flow.text}>{alarmText(locale, x, 'body')}</p>
                {x.resolution ? <Notice tone="ok"><strong>{t.resolution}: </strong><bdi>{x.resolution}</bdi></Notice> : null}
                {isOpen(x.status) ? (
                  <div className={a.advice}>
                    <h2>{t.whatToDo}</h2>
                    <p>{alarmText(locale, x, 'action')}</p>
                    {x.link ? <ButtonLink href={x.link} size="small">{t.openPlace}<ArrowRight size={15} aria-hidden className="flip-rtl" /></ButtonLink> : null}
                  </div>
                ) : null}
                <Facts
                  items={[
                    { label: t.detectedAt, value: f.dateTime(x.detectedAt), note: f.relative(x.detectedAt) },
                    { label: t.lastSeen, value: f.dateTime(x.lastSeenAt), note: x.occurrences > 1 ? fill(t.times, { n: x.occurrences }) : undefined },
                    { label: t.team, value: x.assignedTeam ? m.roles[x.assignedTeam] : t.onlyInvolved },
                    { label: t.assignee, value: name(x.assignee) ?? t.nobody },
                  ]}
                />
              </div>
            </Panel>
            <Panel title={t.history} description={t.historyLead}>
              <Timeline label={t.history} items={history.map(({ h, what }) => ({ key: h.id, what, tone: TONE[h.action] ?? 'info', who: `${name(h.actor) ?? t.system} · ${f.dateTime(h.at)}`, text: h.text }))} />
            </Panel>
          </div>
          <Panel title={t.next} id="next">
            <AlarmActions key={x.status} alarm={x} allowed={d.allowed} people={people?.items ?? []} />
          </Panel>
        </div>
      </div>
    </>
  );
}
