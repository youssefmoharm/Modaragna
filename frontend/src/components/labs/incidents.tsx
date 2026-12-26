'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Siren } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { Button, Empty, Field, Notice, Textarea, ui } from '@/components/ui';
import { Dialog } from '@/components/ui/dialog';
import { useSubmit } from '@/components/ui/use-submit';
import { IncidentStatusTag, SeverityTag, useLabText } from './parts';
import type { Attempt, Incident, IncidentNote } from './types';
import s from './labs.module.css';

export function IncidentList({ items, canManage, openId }: { items: Incident[]; canManage: boolean; openId?: string }) {
  const { m, f } = useI18n();
  const t = useLabText();
  const [open, setOpen] = useState<string | null>(openId ?? null);
  return (
    <>
      {items.length ? (
        <div className={ui.tableWrap} tabIndex={0}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th>{m.labs.severity}</th>
                <th>{m.labs.person}</th>
                <th>{m.labs.lab}</th>
                <th>{m.labs.rule}</th>
                <th className={ui.num}>{m.labs.attempts}</th>
                <th>{m.labs.status}</th>
                <th>
                  <span className="visually-hidden">{m.common.actions}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id}>
                  <td>
                    <SeverityTag severity={i.severity} />
                  </td>
                  <td>{i.reason === 'unknown_card' ? m.live.unknownCard : t.person(i.person)}</td>
                  <td>{t.labName(i.buildingCode, i.spaceName, i.spaceNameAr)}</td>
                  <td>
                    <span className={ui.cellMain}>{t.rule(i.reason)}</span>
                    <span className={ui.cellSub}>{fill(m.labs.firstLast, { first: f.dateTime(i.firstAt), last: f.time(i.lastAt) })}</span>
                  </td>
                  <td className={ui.num}>{f.number(i.attemptCount)}</td>
                  <td>
                    <IncidentStatusTag status={i.status} />
                  </td>
                  <td>
                    <Button size="small" onClick={() => setOpen(i.id)} aria-label={`${m.labs.openIncident}: ${(i.reason === 'unknown_card' ? m.live.unknownCard : t.person(i.person))}`}>
                      {m.labs.openIncident}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty icon={<Siren size={28} aria-hidden />} title={m.labs.noIncidents} />
      )}
      {open ? <IncidentDetail key={open} id={open} canManage={canManage} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

type Detail = { incident: Incident; notes: IncidentNote[]; attempts: Omit<Attempt, 'person' | 'spaceName' | 'spaceNameAr' | 'buildingCode'>[] };

function IncidentDetail({ id, canManage, onClose }: { id: string; canManage: boolean; onClose: () => void }) {
  const { m, f } = useI18n();
  const t = useLabText();
  const router = useRouter();
  const { busy, flash, run } = useSubmit();
  const [data, setData] = useState<Detail | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState('');
  const load = () =>
    api<Detail>(`/campus/incidents/${id}`, { background: true })
      .then(setData)
      .catch(() => setFailed(true));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const act = async (action: IncidentNote['action']) => {
    const r = await run(() => api(`/campus/incidents/${id}/actions`, { method: 'POST', body: { action, text: text.trim() || null } }), m.labs.actionDone);
    if (r !== undefined) {
      setText('');
      await load();
      router.refresh();
    }
  };

  const i = data?.incident;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={i ? fill(m.labs.incidentTitle, { person: (i.reason === 'unknown_card' ? m.live.unknownCard : t.person(i.person)), lab: t.labName(i.buildingCode, i.spaceName, i.spaceNameAr) }) : m.labs.incident}
      description={data?.attempts.every((a) => a.source === 'door_reader') ? undefined : m.labs.simulatedBanner}
      wide
    >
      <div className={s.stack}>
        {failed ? <Notice tone="bad">{m.errors.network}</Notice> : null}
        {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
        {i ? (
          <>
            <div className={s.row}>
              <SeverityTag severity={i.severity} />
              <IncidentStatusTag status={i.status} />
              <span>{t.rule(i.reason)}</span>
            </div>
            {i.resolution ? <Notice tone="ok">{i.resolution}</Notice> : null}
            <section className={s.stack} aria-label={m.labs.timeline}>
              <h3>{m.labs.timeline}</h3>
              <ol className={s.timeline}>
                {data!.attempts.map((a) => (
                  <li key={`a${a.id}`}>
                    <strong>{f.dateTime(a.attemptedAt)}</strong> · {m.labs.result_denied} · {t.rule(a.rule)} · {m.labs[`source_${a.source}`]}
                  </li>
                ))}
                {data!.notes.map((n) => (
                  <li key={`n${n.id}`}>
                    <strong>{f.dateTime(n.createdAt)}</strong> · {m.labs[`action_${n.action}`]} · {t.person(n.author)}
                    {n.text ? <p>{n.text}</p> : null}
                  </li>
                ))}
              </ol>
            </section>
            {canManage ? (
              <div className={s.form}>
                <Field label={i.status === 'resolved' ? m.labs.noteText : m.labs.resolution} htmlFor="inc-text" hint={i.status === 'resolved' ? undefined : m.labs.resolutionHint}>
                  <Textarea id="inc-text" rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
                </Field>
                <div className={s.row}>
                  {i.status === 'open' ? (
                    <Button busy={busy} onClick={() => act('acknowledged')}>
                      {m.labs.acknowledge}
                    </Button>
                  ) : null}
                  {i.status === 'open' || i.status === 'acknowledged' ? (
                    <Button busy={busy} onClick={() => act('investigating')}>
                      {m.labs.investigate}
                    </Button>
                  ) : null}
                  {i.status !== 'resolved' ? (
                    <Button variant="primary" busy={busy} disabled={text.trim().length < 5} onClick={() => act('resolved')}>
                      {m.labs.resolve}
                    </Button>
                  ) : (
                    <Button busy={busy} onClick={() => act('reopened')}>
                      {m.labs.reopen}
                    </Button>
                  )}
                  <Button variant="ghost" busy={busy} disabled={text.trim().length < 3} onClick={() => act('note')}>
                    {m.labs.addNote}
                  </Button>
                </div>
              </div>
            ) : (
              <Notice tone="info">{m.labs.readOnly}</Notice>
            )}
          </>
        ) : null}
      </div>
    </Dialog>
  );
}

