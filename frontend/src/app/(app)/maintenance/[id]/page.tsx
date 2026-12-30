import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Users } from 'lucide-react';
import { can, MAINTENANCE_CATEGORY_LABELS, MAINTENANCE_PRIORITY_LABELS, MAINTENANCE_STATUS_LABELS, MAINTENANCE_STATUSES } from '@modaragna/contracts';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch, ServiceError, tryServerFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import { Notice, PageHeader, Panel, Tag, ui, type Tone } from '@/components/ui';
import { Facts, Flow, flow, Timeline } from '@/components/ui/flow';
import { RankBars } from '@/components/charts/rank-bars';
import { TicketActions } from '@/components/maintenance/actions';
import { LateTag, PriorityTag, StatusTag } from '@/components/maintenance/parts';
import type { HistoryItem, Technician, TicketDetail } from '@/components/maintenance/types';
import s from '../../pages.module.css';

export const metadata: Metadata = { title: 'Maintenance ticket' };

/** The most each answer can add, so the bars share one scale. */
const MOST = { safety: 60, people: 20, disruption: 25, place: 10, urgency: 10 } as const;
const TONE: Record<string, Tone> = { reported: 'warn', overdue: 'bad', reopened: 'bad', resolved: 'ok', closed: 'ok', commented: 'neutral', photo_added: 'neutral' };

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireRole('instructor', 'teaching_assistant', 'administrator', 'facility_manager', 'it_administrator');
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { m, f, locale } = await getI18n();
  const t = m.maint;
  const manager = can(me.role, 'maintenance.manage');
  const [d, technicians] = await Promise.all([
    serverFetch<TicketDetail>('campus', `/maintenance/${id}`).catch((e) => {
      if (e instanceof ServiceError && e.status === 404) notFound();
      throw e;
    }),
    manager ? tryServerFetch<{ items: Technician[] }>('campus', '/maintenance/technicians') : null,
  ]);
  const x = d.ticket;
  const done = x.status === 'resolved' || x.status === 'closed';
  const place = `${x.buildingCode} ${pick(locale, x.spaceName, x.spaceNameAr)}`;
  const person = (p: HistoryItem['actor']) => (p ? pick(locale, p.fullName, p.fullNameAr) : t.system);
  const at = MAINTENANCE_STATUSES.indexOf(x.status);
  const when = { reported: x.clockFrom, reviewed: x.reviewedAt, assigned: x.assignedAt, in_progress: x.startedAt, resolved: x.resolvedAt, closed: x.closedAt };
  const say = (h: HistoryItem) => {
    const text = (t as Record<string, string>)[`h_${h.action}`] ?? h.action;
    const p = MAINTENANCE_PRIORITY_LABELS[locale];
    return fill(text, {
      name: h.detail.technician ? pick(locale, h.detail.technician, h.detail.technicianAr) : '',
      from: h.detail.fromPriority ? p[h.detail.fromPriority] : '',
      to: h.detail.toPriority ? p[h.detail.toPriority] : '',
    });
  };
  const hours = (min: number) => f.span(min);
  return (
    <>
      <PageHeader
        back={{ href: '/maintenance', label: t.title }}
        title={<bdi>{x.title}</bdi>}
        lead={<><bdi dir="ltr">{x.reference}</bdi>{` · ${place}${x.equipmentName ? ` · ${pick(locale, x.equipmentName, x.equipmentNameAr)}` : ''}`}</>}
      />
      <div className={s.stack}>
        <Panel>
          <div className={flow.steps}>
            <div className={s.row}>
              <PriorityTag priority={x.priority} locale={locale} />
              <StatusTag status={x.status} locale={locale} />
              {x.overdue ? <LateTag>{fill(t.late, { time: hours((Date.now() - Date.parse(x.dueAt)) / 60_000) })}</LateTag> : !done ? <span className={s.muted}>{fill(t.dueNow, { when: f.relative(x.dueAt) })}</span> : null}
            </div>
            <Flow
              label={fill(t.step, { n: at + 1, total: MAINTENANCE_STATUSES.length, name: MAINTENANCE_STATUS_LABELS[locale][x.status] })}
              at={at}
              over={x.status === 'closed'}
              steps={MAINTENANCE_STATUSES.map((k) => ({ key: k, label: MAINTENANCE_STATUS_LABELS[locale][k], when: when[k] ? f.dateTime(when[k]!) : null }))}
            />
          </div>
        </Panel>
        <div className={flow.split}>
          <div className={s.stack}>
            <Panel title={t.details}>
              <div className={flow.steps}>
                <p className={flow.text} dir="auto">{x.description}</p>
                {x.resolution ? <Notice tone="ok"><strong>{t.whatDone}: </strong><bdi>{x.resolution}</bdi></Notice> : null}
                {d.photos.length ? (
                  <ul className={flow.photos}>
                    {d.photos.map((p, i) => (
                      <li key={p.id}>
                        <a href={`/api/campus/maintenance/${x.id}/photos/${p.id}`} target="_blank" rel="noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={`/api/campus/maintenance/${x.id}/photos/${p.id}`} alt={fill(t.photoAlt, { n: i + 1 })} loading="lazy" />
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <Facts
                  items={[
                    { label: t.category, value: MAINTENANCE_CATEGORY_LABELS[locale][x.category] },
                    { label: t.reporter, value: person(x.reporter), note: f.dateTime(x.createdAt) },
                    { label: t.technician, value: x.technician ? pick(locale, x.technician.fullName, x.technician.fullNameAr) : t.noTechnician },
                    { label: t.target, value: f.dateTime(x.dueAt), note: x.resolvedAt ? `${t.fixedOn}: ${f.dateTime(x.resolvedAt)}` : undefined },
                    { label: t.safety, value: t[`safety_${x.safety}`] },
                    { label: t.disruption, value: t[`disruption_${x.disruption}`] },
                    { label: t.affected, value: <span className={s.row} style={{ gap: '0.375rem' }}><Users size={14} aria-hidden />{f.number(x.affectedPeople)}</span> },
                  ]}
                />
              </div>
            </Panel>
            <Panel title={t.history}>
              <Timeline
                label={t.history}
                items={d.history.map((h) => ({
                  key: h.id,
                  what: say(h),
                  tone: TONE[h.action] ?? 'info',
                  who: `${person(h.actor)} · ${f.dateTime(h.createdAt)}`,
                  text: h.text,
                  internal: h.internal,
                  tag: h.internal ? <Tag tone="warn">{t.internalTag}</Tag> : undefined,
                }))}
              />
            </Panel>
          </div>
          <div className={s.stack}>
            <Panel title={t.action} id="next">
              <TicketActions key={`${x.status}${x.technician?.id ?? ''}`} ticket={x} allowed={d.allowed} technicians={technicians?.items ?? []} canSeeInternal={d.canSeeInternal} canAddPhoto={d.canAddPhoto} />
            </Panel>
            {x.scoreParts && x.score !== null ? (
              <Panel title={t.whyPriority} description={fill(t.whyLead, { score: x.score })}>
                <RankBars rows={x.scoreParts.map((p) => ({ key: p.factor, label: t[`factor_${p.factor}`], percent: (p.points / MOST[p.factor]) * 100, value: `${f.number(p.points)} / ${f.number(MOST[p.factor])}` }))} />
                {x.priorityChanged ? <p className={s.muted} style={{ marginBlockStart: '0.75rem' }}>{t.whyChanged}</p> : null}
              </Panel>
            ) : null}
            <Panel title={t.related} flush={d.related.length > 0}>
              {d.related.length ? (
                <ul className={s.list}>
                  {d.related.map((r) => (
                    <li key={r.id}>
                      <Link href={`/maintenance/${r.id}`} className={s.itemLink}>
                        <span className={s.itemTitle}><bdi>{r.title}</bdi></span>
                        <span className={s.itemMeta}><bdi dir="ltr">{r.reference}</bdi> · {f.date(r.createdAt)} · {MAINTENANCE_STATUS_LABELS[locale][r.status]}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={ui.hint}>{t.relatedNone}</p>
              )}
            </Panel>
          </div>
        </div>
      </div>
    </>
  );
}
