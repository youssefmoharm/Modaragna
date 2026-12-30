'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { Button, Empty, Field, Input, Notice, Select, Textarea, ui } from '@/components/ui';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { useSubmit } from '@/components/ui/use-submit';
import { campusIso, GrantTag, useLabText } from './parts';
import type { Grant, Lab, PersonOption } from './types';
import s from './labs.module.css';

export function GrantList({ items }: { items: Grant[] }) {
  const { m, f } = useI18n();
  const t = useLabText();
  const [open, setOpen] = useState<Grant | null>(null);
  if (!items.length) return <Empty icon={<KeyRound size={28} aria-hidden />} title={m.labs.noGrants} />;
  return (
    <>
      <div className={ui.tableWrap} tabIndex={0}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th>{m.labs.person}</th>
              <th>{m.labs.lab}</th>
              <th>{m.labs.status}</th>
              <th>{m.labs.validity}</th>
              <th>
                <span className="visually-hidden">{m.common.actions}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((g) => (
              <tr key={g.id}>
                <td>
                  <span className={ui.cellMain}>{t.person(g.person)}</span>
                  <span className={ui.cellSub}>{g.reason}</span>
                </td>
                <td>{t.labName(g.buildingCode, g.spaceName, g.spaceNameAr)}</td>
                <td>
                  <GrantTag status={g.status} />
                  {g.decisionNote ? <span className={ui.cellSub}>{g.decisionNote}</span> : null}
                </td>
                <td>{g.status === 'active' ? (g.validUntil ? fill(m.labs.untilDate, { date: f.date(g.validUntil) }) : m.labs.permanent) : '—'}</td>
                <td>
                  {g.status === 'requested' || g.status === 'active' ? (
                    <Button size="small" onClick={() => setOpen(g)} aria-label={`${g.status === 'requested' ? m.labs.approve : m.labs.revoke}: ${t.person(g.person)}`}>
                      {g.status === 'requested' ? `${m.labs.approve} / ${m.labs.decline}` : m.labs.revoke}
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open ? <GrantDecision key={open.id} grant={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function GrantDecision({ grant: g, onClose }: { grant: Grant; onClose: () => void }) {
  const { m } = useI18n();
  const t = useLabText();
  const router = useRouter();
  const { busy, flash, run } = useSubmit();
  const [until, setUntil] = useState('');
  const [note, setNote] = useState('');
  const go = async (path: string, body: unknown, ok: string) => {
    const r = await run(() => api(`/campus/lab-access/grants/${g.id}/${path}`, { method: 'POST', body }), ok);
    if (r !== undefined) {
      router.refresh();
      onClose();
    }
  };
  const requested = g.status === 'requested';
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${t.person(g.person)} · ${t.labName(g.buildingCode, g.spaceName, g.spaceNameAr)}`} description={g.reason}>
      <div className={s.form}>
        {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
        {requested ? (
          <Field label={m.labs.validUntil} htmlFor="g-until" optional={m.users.optional} hint={m.labs.grantLead}>
            <Input id="g-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
          </Field>
        ) : null}
        <Field label={requested ? m.labs.decisionNote : m.labs.revokeNote} htmlFor="g-note" hint={requested ? m.labs.declineNote : undefined}>
          <Textarea id="g-note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <DialogActions>
          <Button type="button" variant="ghost" onClick={onClose}>
            {m.common.cancel}
          </Button>
          {requested ? (
            <>
              <Button variant="danger" busy={busy} onClick={() => go('decision', { decision: 'reject', note }, m.labs.declined)}>
                {m.labs.decline}
              </Button>
              <Button
                variant="primary"
                busy={busy}
                onClick={() => go('decision', { decision: 'approve', validUntil: until ? campusIso(`${until}T23:59`) : null, note: note || null }, m.labs.granted)}
              >
                {m.labs.approve}
              </Button>
            </>
          ) : (
            <Button variant="danger" busy={busy} onClick={() => go('revoke', { note }, m.labs.revoked)}>
              {m.labs.revoke}
            </Button>
          )}
        </DialogActions>
      </div>
    </Dialog>
  );
}

export function GrantAccess({ labs, people }: { labs: Lab[]; people: PersonOption[] }) {
  const { m, locale } = useI18n();
  const t = useLabText();
  const router = useRouter();
  const { busy, flash, setFlash, run } = useSubmit();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ spaceId: '', userId: '', reason: '', until: '' });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await run(
      () =>
        api('/campus/lab-access/grants', {
          method: 'POST',
          body: { spaceId: form.spaceId, userId: form.userId, reason: form.reason, validUntil: form.until ? campusIso(`${form.until}T23:59`) : null },
        }),
      m.labs.granted,
    );
    if (r !== undefined) {
      router.refresh();
      setForm({ spaceId: '', userId: '', reason: '', until: '' });
    }
  };
  return (
    <>
      <Button variant="primary" onClick={() => (setFlash(null), setOpen(true))}>
        {m.labs.grant}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={m.labs.grantTitle} description={m.labs.grantLead}>
        <form method="post" className={s.form} onSubmit={submit}>
          {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
          <Field label={m.labs.lab} htmlFor="ga-lab">
            <Select id="ga-lab" required value={form.spaceId} onChange={set('spaceId')}>
              <option value="">{m.labs.chooseLab}</option>
              {labs.map((l) => (
                <option key={l.id} value={l.id}>
                  {t.labName(l.building, l.name, l.nameAr)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={m.labs.person} htmlFor="ga-person">
            <Select id="ga-person" required value={form.userId} onChange={set('userId')}>
              <option value="">{m.labs.choosePerson}</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {`${locale === 'ar' && p.fullNameAr ? p.fullNameAr : p.fullName} · ${m.roles[p.role as 'instructor']}`}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={m.labs.grantReason} htmlFor="ga-reason">
            <Textarea id="ga-reason" rows={2} minLength={5} maxLength={1000} required value={form.reason} onChange={set('reason')} />
          </Field>
          <Field label={m.labs.validUntil} htmlFor="ga-until" optional={m.users.optional}>
            <Input id="ga-until" type="date" value={form.until} onChange={set('until')} />
          </Field>
          <DialogActions>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              {m.common.close}
            </Button>
            <Button type="submit" variant="primary" busy={busy}>
              {m.labs.grant}
            </Button>
          </DialogActions>
        </form>
      </Dialog>
    </>
  );
}
