'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { ImagePlus } from 'lucide-react';
import { MAINTENANCE_CATEGORIES, MAINTENANCE_CATEGORY_LABELS, MAINTENANCE_PRIORITIES, MAINTENANCE_PRIORITY_LABELS, type MaintenanceAction, type MaintenanceCategory, type MaintenancePriority } from '@modaragna/contracts';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import { Button, Field, Notice, Select, Textarea, ui } from '@/components/ui';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { flow } from '@/components/ui/flow';
import { useSubmit } from '@/components/ui/use-submit';
import { sendPhoto, shrink } from './report-fault';
import type { Technician, Ticket } from './types';

type Act = MaintenanceAction['action'];
/** The step that moves the work forward comes first and is the filled button. */
const ORDER: Act[] = ['review', 'assign', 'start', 'resolve', 'close', 'reopen', 'prioritise', 'comment'];
const NEEDS_TEXT: Partial<Record<Act, number>> = { resolve: 5, reopen: 5, prioritise: 5, comment: 2 };

export function TicketActions({ ticket, allowed, technicians, canSeeInternal, canAddPhoto }: { ticket: Ticket; allowed: Act[]; technicians: Technician[]; canSeeInternal: boolean; canAddPhoto: boolean }) {
  const { m, locale } = useI18n();
  const t = m.maint;
  const router = useRouter();
  const { busy, flash, setFlash, run } = useSubmit();
  // The new state of the ticket replaces these buttons; until it is here they do not answer.
  const [loading, startLoading] = useTransition();
  const [act, setAct] = useState<Act | null>(null);
  const [text, setText] = useState('');
  const [priority, setPriority] = useState<MaintenancePriority>(ticket.priority);
  const [category, setCategory] = useState<MaintenanceCategory>(ticket.category);
  const [technicianId, setTechnicianId] = useState('');
  const [internal, setInternal] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const list = ORDER.filter((a) => allowed.includes(a));
  // Someone who is already assigned can be replaced; after that starting the work is the main step.
  const main = list.find((a) => a !== 'comment' && a !== 'prioritise' && !(a === 'assign' && ticket.technician));
  const name = (a: Act) => (a === 'assign' && ticket.technician ? t.act_reassign : t[`act_${a}`]);
  const show = (a: Act) => {
    setFlash(null);
    setText('');
    setPriority(ticket.priority);
    setCategory(ticket.category);
    setTechnicianId('');
    setInternal(false);
    setAct(a);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!act) return;
    const body = {
      action: act,
      text: text.trim() || null,
      ...(act === 'review' ? { priority, category } : {}),
      ...(act === 'prioritise' ? { priority } : {}),
      ...(act === 'assign' ? { technicianId } : {}),
      ...(act === 'comment' ? { internal } : {}),
    };
    const r = await run(() => api(`/campus/maintenance/${ticket.id}/actions`, { method: 'POST', body }), t.done);
    if (r !== undefined) {
      setAct(null);
      startLoading(() => router.refresh());
    }
  };
  const addPhoto = async (file: File | undefined) => {
    if (!file) return;
    const blob = await shrink(file).catch(() => null);
    if (picker.current) picker.current.value = '';
    if (!blob) return setFlash({ tone: 'bad', text: t.photoUnreadable });
    const r = await run(() => sendPhoto(ticket.id, blob), t.done);
    if (r !== undefined) startLoading(() => router.refresh());
  };
  // A changed priority always needs its reason, as the target time moves with it.
  const min = act === 'review' && priority !== ticket.priority ? 5 : act ? (NEEDS_TEXT[act] ?? 0) : 0;
  const leads = t as Record<string, string>;
  return (
    <div className={flow.steps}>
      {flash && !act ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
      {list.length || canAddPhoto ? null : <p className={ui.hint}>{t.noAction}</p>}
      <div className={flow.actions}>
        {list.map((a) => (
          <Button key={a} variant={a === main ? 'primary' : 'secondary'} disabled={loading} onClick={() => show(a)}>
            {name(a)}
          </Button>
        ))}
        {canAddPhoto ? (
          <>
            <input ref={picker} className="visually-hidden" type="file" accept="image/*" tabIndex={-1} aria-label={t.addPhoto} onChange={(e) => void addPhoto(e.target.files?.[0])} />
            <Button busy={busy && !act} onClick={() => picker.current?.click()}>
              <ImagePlus size={16} aria-hidden />
              {t.addPhoto}
            </Button>
          </>
        ) : null}
      </div>
      {act ? (
        <Dialog open onOpenChange={(o) => !o && setAct(null)} title={name(act)} description={leads[`actLead_${act}`] ?? ticket.title}>
          <form method="post" className={flow.steps} onSubmit={submit}>
            {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
            {act === 'review' ? (
              <Field label={t.category} htmlFor="ma-cat">
                <Select id="ma-cat" value={category} onChange={(e) => setCategory(e.target.value as MaintenanceCategory)}>
                  {MAINTENANCE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{MAINTENANCE_CATEGORY_LABELS[locale][c]}</option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {act === 'review' || act === 'prioritise' ? (
              <Field label={t.priority} htmlFor="ma-pri">
                <Select id="ma-pri" value={priority} onChange={(e) => setPriority(e.target.value as MaintenancePriority)}>
                  {[...MAINTENANCE_PRIORITIES].reverse().map((p) => (
                    <option key={p} value={p}>{MAINTENANCE_PRIORITY_LABELS[locale][p]}</option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {act === 'assign' ? (
              <Field label={t.technician} htmlFor="ma-tech">
                <Select id="ma-tech" required value={technicianId} onChange={(e) => setTechnicianId(e.target.value)}>
                  <option value="">{t.chooseTechnician}</option>
                  {/* People of the right trade first, then whoever has the least open. */}
                  {[...technicians]
                    .filter((x) => x.active && x.id !== ticket.technician?.id)
                    .sort((a, b) => Number(b.trade === ticket.category) - Number(a.trade === ticket.category) || a.openTickets - b.openTickets)
                    .map((x) => (
                      <option key={x.id} value={x.id}>{`${pick(locale, x.fullName, x.fullNameAr)} · ${MAINTENANCE_CATEGORY_LABELS[locale][x.trade]} · ${fill(t.openCount, { n: x.openTickets })}`}</option>
                    ))}
                </Select>
              </Field>
            ) : null}
            <Field label={act === 'resolve' ? t.whatDone : act === 'reopen' || act === 'prioritise' || min ? (act === 'comment' ? t.comment : t.reason) : t.note} htmlFor="ma-text" optional={min ? undefined : m.common.optional}>
              <Textarea id="ma-text" rows={3} required={min > 0} minLength={min || undefined} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
            </Field>
            {act === 'comment' && canSeeInternal ? (
              <label className={ui.checkbox}>
                <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
                {t.internal}
              </label>
            ) : null}
            <DialogActions>
              <Button variant="ghost" onClick={() => setAct(null)}>{m.common.cancel}</Button>
              <Button type="submit" variant="primary" busy={busy}>{name(act)}</Button>
            </DialogActions>
          </form>
        </Dialog>
      ) : null}
    </div>
  );
}
