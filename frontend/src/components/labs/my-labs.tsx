'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { Button, Empty, Field, Notice, Tag, Textarea } from '@/components/ui';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { useSubmit } from '@/components/ui/use-submit';
import { ResultTag, useLabText } from './parts';
import type { Lab, Rule } from './types';
import s from './labs.module.css';

type AttemptResult = { attempt: { decision: 'allowed' | 'denied'; rule: Rule } };
// Refusals that a grant would fix; for the others (hours, availability) asking for access cannot help.
const GRANT_HELPS: Rule[] = ['other_department', 'ta_needs_grant', 'role_not_permitted'];

/** Instructors and teaching assistants: which labs they may enter now and why. */
export function MyLabs({ labs, canRequest, simulated }: { labs: Lab[]; canRequest: boolean; simulated: boolean }) {
  const { m } = useI18n();
  const [asking, setAsking] = useState<Lab | null>(null);
  if (!labs.length) return <Empty icon={<FlaskConical size={28} aria-hidden />} title={m.labs.noLabs} />;
  return (
    <>
      <ul className={s.grid} style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {labs.map((l) => (
          <li key={l.id}>
            <LabCard lab={l} canRequest={canRequest} simulated={simulated} onAsk={() => setAsking(l)} />
          </li>
        ))}
      </ul>
      {asking ? <AskAccess lab={asking} onClose={() => setAsking(null)} /> : null}
    </>
  );
}

function LabCard({ lab: l, canRequest, simulated, onAsk }: { lab: Lab; canRequest: boolean; simulated: boolean; onAsk: () => void }) {
  const { m, f } = useI18n();
  const t = useLabText();
  const router = useRouter();
  const { busy, flash, run } = useSubmit();
  const [last, setLast] = useState<AttemptResult['attempt'] | null>(null);
  const grant = l.grants?.[0];
  const open = l.grants?.some((g) => g.status === 'requested');
  const active = l.grants?.find((g) => g.status === 'active');

  const tryEntry = async () => {
    const r = await run(() => api<AttemptResult>('/campus/lab-access/attempts', { method: 'POST', body: { spaceId: l.id } }));
    if (r) {
      setLast(r.attempt);
      router.refresh();
    }
  };

  return (
    <article className={s.card} aria-labelledby={`lab-${l.id}`}>
      <div className={s.cardHead}>
        <div>
          <h3 id={`lab-${l.id}`}>{t.labName(l.building, l.name, l.nameAr)}</h3>
          <p className={s.meta}>{t.hours(l)}</p>
        </div>
        {l.status !== 'available' ? <Tag tone="warn">{m.labs.unavailable}</Tag> : l.restricted ? <Tag tone="info">{m.labs.restricted}</Tag> : <Tag>{m.labs.unrestricted}</Tag>}
      </div>
      {l.now ? (
        <div className={s.verdict}>
          <div className={s.row}>
            <ResultTag decision={l.now.decision} />
            <strong>{l.now.decision === 'allowed' ? m.labs.nowAllowed : m.labs.nowDenied}</strong>
          </div>
          <span>{t.rule(l.now.rule)}</span>
        </div>
      ) : null}
      {active ? (
        <p className={s.meta}>{active.validUntil ? fill(m.labs.grantActiveUntil, { date: f.date(active.validUntil) }) : m.labs.grantActive}</p>
      ) : open ? (
        <p className={s.meta}>{m.labs.grantRequested}</p>
      ) : grant?.status === 'rejected' ? (
        <p className={s.meta}>
          {m.labs.grantRejected}
          {grant.note ? `: ${grant.note}` : ''}
        </p>
      ) : null}
      {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
      {last ? (
        <Notice tone={last.decision === 'allowed' ? 'ok' : 'bad'} live>
          {fill(last.decision === 'allowed' ? m.labs.attemptAllowed : m.labs.attemptDenied, { rule: t.rule(last.rule) })}
        </Notice>
      ) : null}
      <div className={s.row}>
        {simulated ? (
          <Button size="small" busy={busy} onClick={tryEntry} title={m.labs.tryEntryHint}>
            {m.labs.tryEntry}
          </Button>
        ) : null}
        {canRequest && !open && !active && l.now && l.now.decision === 'denied' && GRANT_HELPS.includes(l.now.rule) ? (
          <Button size="small" variant="ghost" onClick={onAsk}>
            {m.labs.requestAccess}
          </Button>
        ) : null}
      </div>
    </article>
  );
}

function AskAccess({ lab, onClose }: { lab: Lab; onClose: () => void }) {
  const { m } = useI18n();
  const t = useLabText();
  const router = useRouter();
  const { busy, flash, run } = useSubmit();
  const [reason, setReason] = useState('');
  const [done, setDone] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await run(() => api('/campus/lab-access/grant-requests', { method: 'POST', body: { spaceId: lab.id, reason } }), m.labs.sent);
    if (r !== undefined) {
      setDone(true);
      router.refresh();
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={fill(m.labs.requestTitle, { lab: t.labName(lab.building, lab.name, lab.nameAr) })} description={m.labs.requestLead}>
      <form method="post" className={s.form} onSubmit={submit}>
        {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
        <Field label={m.labs.reason} htmlFor="lab-reason" hint={m.labs.reasonHint}>
          <Textarea id="lab-reason" rows={3} minLength={10} maxLength={1000} required value={reason} onChange={(e) => setReason(e.target.value)} disabled={done} />
        </Field>
        <DialogActions>
          <Button type="button" variant="ghost" onClick={onClose}>
            {m.common.close}
          </Button>
          {!done ? (
            <Button type="submit" variant="primary" busy={busy}>
              {m.labs.send}
            </Button>
          ) : null}
        </DialogActions>
      </form>
    </Dialog>
  );
}
