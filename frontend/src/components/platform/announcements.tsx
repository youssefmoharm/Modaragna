'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ROLES, type Role } from '@modaragna/contracts';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { campusDate } from '@/lib/clock';
import { fill } from '@/lib/format';
import { Button, Field, Input, Notice, Textarea, ui } from '@/components/ui';
import { ConfirmButton } from '@/components/ui/confirm';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { flow } from '@/components/ui/flow';
import { useSubmit } from '@/components/ui/use-submit';

const BLANK = { title: '', titleAr: '', body: '', bodyAr: '', audience: [] as Role[], important: false, expiresOn: '' };

export function NewAnnouncement() {
  const { m } = useI18n();
  const t = m.announce;
  const router = useRouter();
  const { busy, flash, setFlash, run } = useSubmit();
  const [open, setOpen] = useState(false);
  const [x, setX] = useState(BLANK);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await run(() => api<{ reached: number }>('/notifications/announcements', { method: 'POST', body: { ...x, titleAr: x.titleAr || null, bodyAr: x.bodyAr || null, expiresOn: x.expiresOn || null } }));
    if (!r) return;
    setFlash({ tone: 'ok', text: fill(t.published, { n: r.reached }) });
    setX(BLANK);
    router.refresh();
  };
  return (
    <>
      <Button variant="primary" onClick={() => (setFlash(null), setOpen(true))}>{t.add}</Button>
      <Dialog open={open} onOpenChange={setOpen} title={t.add} description={t.lead}>
        <form method="post" className={flow.steps} onSubmit={submit}>
          {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
          <Field label={t.titleEn} htmlFor="an-t"><Input id="an-t" lang="en" dir="ltr" required minLength={3} maxLength={140} value={x.title} onChange={(e) => setX({ ...x, title: e.target.value })} /></Field>
          <Field label={t.bodyEn} htmlFor="an-b"><Textarea id="an-b" lang="en" dir="ltr" rows={3} required minLength={5} maxLength={4000} value={x.body} onChange={(e) => setX({ ...x, body: e.target.value })} /></Field>
          <Field label={t.titleAr} htmlFor="an-ta" optional={m.common.optional}><Input id="an-ta" lang="ar" dir="rtl" maxLength={140} value={x.titleAr} onChange={(e) => setX({ ...x, titleAr: e.target.value })} /></Field>
          <Field label={t.bodyAr} htmlFor="an-ba" optional={m.common.optional} hint={t.arHint}><Textarea id="an-ba" lang="ar" dir="rtl" rows={3} maxLength={4000} value={x.bodyAr} onChange={(e) => setX({ ...x, bodyAr: e.target.value })} /></Field>
          <fieldset className={flow.choices}>
            <legend>{t.audience}</legend>
            <div>
              <label><input type="checkbox" checked={x.audience.length === 0} onChange={() => setX({ ...x, audience: [] })} />{t.everyone}</label>
              {ROLES.map((r) => (
                <label key={r}>
                  <input type="checkbox" checked={x.audience.includes(r)} onChange={(e) => setX({ ...x, audience: e.target.checked ? [...x.audience, r] : x.audience.filter((y) => y !== r) })} />
                  {m.roles[r]}
                </label>
              ))}
            </div>
          </fieldset>
          <Field label={t.expires} htmlFor="an-e" optional={m.common.optional}><Input id="an-e" type="date" min={campusDate()} value={x.expiresOn} onChange={(e) => setX({ ...x, expiresOn: e.target.value })} style={{ maxWidth: '12rem' }} /></Field>
          <label className={ui.checkbox}><input type="checkbox" checked={x.important} onChange={(e) => setX({ ...x, important: e.target.checked })} />{t.important}</label>
          <DialogActions>
            <Button variant="ghost" onClick={() => setOpen(false)}>{m.common.close}</Button>
            <Button type="submit" variant="primary" busy={busy}>{t.publish}</Button>
          </DialogActions>
        </form>
      </Dialog>
    </>
  );
}

export function Withdraw({ id }: { id: string }) {
  const { m } = useI18n();
  const router = useRouter();
  return (
    <ConfirmButton
      size="small"
      variant="secondary"
      label={m.announce.withdraw}
      title={m.announce.withdrawTitle}
      body={m.announce.withdrawBody}
      onConfirm={async () => {
        await api(`/notifications/announcements/${id}`, { method: 'DELETE' });
        router.refresh();
      }}
    />
  );
}
