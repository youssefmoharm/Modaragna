'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { REPEAT_FAULT_DAYS } from '@modaragna/contracts';
import { Wrench } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { Button, Empty, Field, Input, Notice, SearchField, Select, Tag, Textarea, ui, type Tone } from '@/components/ui';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { useSubmit } from '@/components/ui/use-submit';
import s from '../labs/labs.module.css';

export type Priority = 'low' | 'medium' | 'high';
export type TicketStatus = 'open' | 'in_progress' | 'resolved';
type Person = { fullName: string; fullNameAr: string | null } | null;
export type Ticket = {
  id: string; spaceId: string; equipmentId: string | null; title: string; description: string; priority: Priority; status: TicketStatus;
  spaceName: string; spaceNameAr: string | null; buildingCode: string;
  equipmentName: string | null; equipmentNameAr: string | null;
  reporter: Person; resolver: Person; resolution: string | null; resolvedAt: string | null; createdAt: string;
  recentReports: number;
};
export type RoomOption = { id: string; name: string; nameAr: string | null; buildingCode: string; equipment: { id: string; name: string; nameAr: string | null }[] };

const PRIORITY_TONE: Record<Priority, Tone> = { high: 'bad', medium: 'warn', low: 'neutral' };
const STATUS_TONE: Record<TicketStatus, Tone> = { open: 'warn', in_progress: 'info', resolved: 'ok' };

function useNames() {
  const { locale } = useI18n();
  const pick = (en: string, ar: string | null) => (locale === 'ar' && ar ? ar : en);
  return {
    pick,
    person: (p: Person) => (p ? pick(p.fullName, p.fullNameAr) : '—'),
    room: (code: string, name: string, nameAr: string | null) => `${code} ${pick(name, nameAr)}`,
  };
}

export function ReportFault({ rooms }: { rooms: RoomOption[] }) {
  const { m } = useI18n();
  const n = useNames();
  const router = useRouter();
  const { busy, flash, setFlash, run } = useSubmit();
  const [open, setOpen] = useState(false);
  const blank = { spaceId: '', equipmentId: '', title: '', description: '', priority: 'medium' as Priority };
  const [form, setForm] = useState(blank);
  const room = rooms.find((r) => r.id === form.spaceId);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value, ...(k === 'spaceId' ? { equipmentId: '' } : {}) }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await run(() =>
      api<{ recentReports: number; repeat: boolean }>('/campus/maintenance', {
        method: 'POST',
        body: { spaceId: form.spaceId, equipmentId: form.equipmentId || null, title: form.title, description: form.description, priority: form.priority },
      }),
    );
    if (r) {
      setFlash({ tone: 'ok', text: r.repeat ? fill(m.maint.reportedRepeat, { n: r.recentReports, days: REPEAT_FAULT_DAYS }) : m.maint.reported });
      setForm(blank);
      router.refresh();
    }
  };
  return (
    <>
      <Button variant="primary" onClick={() => (setFlash(null), setOpen(true))}>
        {m.maint.report}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={m.maint.report} description={m.maint.reportLead}>
        <form method="post" className={s.form} onSubmit={submit}>
          {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
          <Field label={m.maint.room} htmlFor="mt-room">
            <Select id="mt-room" required value={form.spaceId} onChange={set('spaceId')}>
              <option value="">{m.maint.chooseRoom}</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {n.room(r.buildingCode, r.name, r.nameAr)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={m.maint.item} htmlFor="mt-item">
            <Select id="mt-item" value={form.equipmentId} onChange={set('equipmentId')} disabled={!room}>
              <option value="">{m.maint.noItem}</option>
              {room?.equipment.map((e) => (
                <option key={e.id} value={e.id}>
                  {n.pick(e.name, e.nameAr)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={m.maint.titleField} htmlFor="mt-title">
            <Input id="mt-title" required minLength={3} maxLength={140} value={form.title} onChange={set('title')} />
          </Field>
          <Field label={m.maint.description} htmlFor="mt-desc" hint={m.maint.descriptionHint}>
            <Textarea id="mt-desc" rows={3} required minLength={5} maxLength={2000} value={form.description} onChange={set('description')} />
          </Field>
          <Field label={m.maint.priority} htmlFor="mt-pri">
            <Select id="mt-pri" value={form.priority} onChange={set('priority')}>
              {(['low', 'medium', 'high'] as const).map((p) => (
                <option key={p} value={p}>
                  {m.maint[`priority_${p}`]}
                </option>
              ))}
            </Select>
          </Field>
          <DialogActions>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              {m.common.close}
            </Button>
            <Button type="submit" variant="primary" busy={busy}>
              {m.maint.send}
            </Button>
          </DialogActions>
        </form>
      </Dialog>
    </>
  );
}

export function TicketList({ items, canManage, repeat }: { items: Ticket[]; canManage: boolean; repeat: { count: number; days: number } }) {
  const { m, f } = useI18n();
  const n = useNames();
  const [resolving, setResolving] = useState<Ticket | null>(null);
  const [q, setQ] = useState('');
  const [priority, setPriority] = useState('');
  const needle = q.trim().toLowerCase();
  const shown = items.filter((t) => (!priority || t.priority === priority) && (!needle || `${t.title} ${t.description} ${t.buildingCode} ${t.spaceName} ${t.spaceNameAr ?? ''} ${t.equipmentName ?? ''} ${t.equipmentNameAr ?? ''}`.toLowerCase().includes(needle)));
  if (!items.length) return <Empty icon={<Wrench aria-hidden />} title={m.maint.empty}>{m.maint.emptyLead}</Empty>;
  return (
    <>
      <div className={s.tools}>
        <SearchField aria-label={m.views.searchFaults} placeholder={m.views.searchFaults} value={q} onChange={(e) => setQ(e.target.value)} />
        <Select aria-label={m.maint.priority} value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="">{m.views.anyPriority}</option>
          {(['high', 'medium', 'low'] as const).map((p) => (
            <option key={p} value={p}>
              {m.maint[`priority_${p}`]}
            </option>
          ))}
        </Select>
      </div>
      {shown.length === 0 ? <Empty icon={<Wrench aria-hidden />} title={m.views.noMatch} /> : null}
      <div className={ui.tableWrap} tabIndex={0} hidden={shown.length === 0}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th>{m.maint.priority}</th>
              <th>{m.maint.fault}</th>
              <th>{m.maint.where}</th>
              <th>{m.maint.reporter}</th>
              <th>{m.maint.status}</th>
              {canManage ? (
                <th>
                  <span className="visually-hidden">{m.common.actions}</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {shown.map((t) => (
              <tr key={t.id}>
                <td>
                  <Tag tone={PRIORITY_TONE[t.priority]}>{m.maint[`priority_${t.priority}`]}</Tag>
                </td>
                <td>
                  <span className={ui.cellMain}>{t.title}</span>
                  <span className={ui.cellSub}>{t.description}</span>
                  {t.resolution ? (
                    <span className={ui.cellSub}>
                      {t.resolution} · {fill(m.maint.resolvedBy, { person: n.person(t.resolver), when: t.resolvedAt ? f.dateTime(t.resolvedAt) : '' })}
                    </span>
                  ) : null}
                </td>
                <td>
                  <span className={ui.cellMain}>{n.room(t.buildingCode, t.spaceName, t.spaceNameAr)}</span>
                  <span className={ui.cellSub}>{t.equipmentName ? n.pick(t.equipmentName, t.equipmentNameAr) : m.maint.noItem}</span>
                  {t.recentReports >= repeat.count ? (
                    <Tag tone="bad">{fill(m.maint.repeat, { n: t.recentReports, days: repeat.days })}</Tag>
                  ) : null}
                </td>
                <td>
                  <span className={ui.cellMain}>{n.person(t.reporter)}</span>
                  <span className={ui.cellSub}>{f.dateTime(t.createdAt)}</span>
                </td>
                <td>
                  <Tag tone={STATUS_TONE[t.status]}>{m.maint[`status_${t.status}`]}</Tag>
                </td>
                {canManage ? (
                  <td>
                    <TicketActions ticket={t} onResolve={() => setResolving(t)} />
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {resolving ? <ResolveDialog key={resolving.id} ticket={resolving} onClose={() => setResolving(null)} /> : null}
    </>
  );
}

function TicketActions({ ticket: t, onResolve }: { ticket: Ticket; onResolve: () => void }) {
  const { m } = useI18n();
  const router = useRouter();
  const { busy, flash, run } = useSubmit();
  const move = async (status: 'in_progress' | 'open') => {
    const r = await run(() => api(`/campus/maintenance/${t.id}/status`, { method: 'POST', body: { status } }));
    if (r !== undefined) router.refresh();
  };
  return (
    <div className={s.row}>
      {flash?.tone === 'bad' ? <Notice tone="bad" live>{flash.text}</Notice> : null}
      {t.status === 'open' ? (
        <Button size="small" busy={busy} onClick={() => move('in_progress')} aria-label={`${m.maint.start}: ${t.title}`}>
          {m.maint.start}
        </Button>
      ) : null}
      {t.status !== 'resolved' ? (
        <Button size="small" variant="primary" onClick={onResolve} aria-label={`${m.maint.resolve}: ${t.title}`}>
          {m.maint.resolve}
        </Button>
      ) : (
        <Button size="small" variant="ghost" busy={busy} onClick={() => move('open')} aria-label={`${m.maint.reopen}: ${t.title}`}>
          {m.maint.reopen}
        </Button>
      )}
    </div>
  );
}

function ResolveDialog({ ticket: t, onClose }: { ticket: Ticket; onClose: () => void }) {
  const { m } = useI18n();
  const router = useRouter();
  const { busy, flash, run } = useSubmit();
  const [text, setText] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await run(() => api(`/campus/maintenance/${t.id}/status`, { method: 'POST', body: { status: 'resolved', resolution: text } }));
    if (r !== undefined) {
      router.refresh();
      onClose();
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={m.maint.resolveTitle} description={t.title}>
      <form method="post" className={s.form} onSubmit={submit}>
        {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
        <Field label={m.maint.resolution} htmlFor="mt-res" hint={m.maint.resolutionHint}>
          <Textarea id="mt-res" rows={3} required minLength={5} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <DialogActions>
          <Button type="button" variant="ghost" onClick={onClose}>
            {m.common.cancel}
          </Button>
          <Button type="submit" variant="primary" busy={busy}>
            {m.maint.resolve}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
