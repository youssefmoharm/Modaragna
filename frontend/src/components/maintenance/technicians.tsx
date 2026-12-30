'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { HardHat, UserPlus } from 'lucide-react';
import { MAINTENANCE_CATEGORIES, MAINTENANCE_CATEGORY_LABELS, type MaintenanceCategory, type Role } from '@modaragna/contracts';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { pick } from '@/lib/pick';
import { Avatar, Button, Empty, Field, Input, Notice, Panel, Select, Tag, ui } from '@/components/ui';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { flow } from '@/components/ui/flow';
import { useSubmit } from '@/components/ui/use-submit';
import type { Technician } from './types';

export type Account = { id: string; fullName: string; fullNameAr: string | null; role: Role };
type Form = { fullName: string; fullNameAr: string; trade: MaintenanceCategory; phone: string; userId: string; active: boolean };
const BLANK: Form = { fullName: '', fullNameAr: '', trade: 'general', phone: '', userId: '', active: true };

export function Technicians({ items, canManage, accounts }: { items: Technician[]; canManage: boolean; accounts: Account[] | null }) {
  const { m, f, locale } = useI18n();
  const t = m.maint;
  const router = useRouter();
  const { busy, flash, setFlash, run } = useSubmit();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState(BLANK);
  const open = (x?: Technician) => {
    setFlash(null);
    setForm(x ? { fullName: x.fullName, fullNameAr: x.fullNameAr ?? '', trade: x.trade, phone: x.phone ?? '', userId: x.userId ?? '', active: x.active } : BLANK);
    setEditing(x ? x.id : 'new');
  };
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((x) => ({ ...x, [k]: v }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await run(() =>
      api(editing === 'new' ? '/campus/maintenance/technicians' : `/campus/maintenance/technicians/${editing}`, {
        method: editing === 'new' ? 'POST' : 'PUT',
        body: { ...form, fullNameAr: form.fullNameAr || null, phone: form.phone || null, userId: form.userId || null },
      }),
    );
    if (r === undefined) return;
    setEditing(null);
    router.refresh();
  };
  const add = canManage ? <Button variant="primary" onClick={() => open()}><UserPlus size={16} aria-hidden />{t.addTechnician}</Button> : null;
  return (
    <Panel title={t.technicians} actions={items.length ? add : undefined} flush>
      {items.length ? (
        <div className={ui.tableWrap} tabIndex={0}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th>{m.common.name}</th>
                <th>{t.trade}</th>
                <th>{t.phone}</th>
                <th className={ui.num}>{t.openNow}</th>
                <th>{t.status}</th>
                {canManage ? <th><span className="visually-hidden">{m.common.actions}</span></th> : null}
              </tr>
            </thead>
            <tbody>
              {items.map((x) => {
                const name = pick(locale, x.fullName, x.fullNameAr);
                return (
                  <tr key={x.id}>
                    <td><span className={ui.person}><Avatar name={name} /><span className={ui.cellMain}>{name}</span></span></td>
                    <td>{MAINTENANCE_CATEGORY_LABELS[locale][x.trade]}</td>
                    <td>{x.phone ? <a href={`tel:${x.phone.replace(/[^+\d]/g, '')}`}><bdi dir="ltr">{x.phone}</bdi></a> : '—'}</td>
                    <td className={ui.num}>{f.number(x.openTickets)}</td>
                    <td><Tag tone={x.active ? 'ok' : 'neutral'}>{x.active ? t.active : t.inactive}</Tag></td>
                    {canManage ? <td><Button size="small" onClick={() => open(x)} aria-label={`${m.common.edit}: ${name}`}>{m.common.edit}</Button></td> : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty icon={<HardHat aria-hidden />} title={t.noTechnicians} action={add}>{canManage ? t.noTechniciansLead : undefined}</Empty>
      )}
      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)} title={editing === 'new' ? t.addTechnician : t.editTechnician}>
        <form method="post" className={flow.steps} onSubmit={save}>
          {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
          <div className={ui.formRow}>
            <Field label={m.common.name} htmlFor="te-n"><Input id="te-n" required minLength={2} maxLength={120} value={form.fullName} onChange={(e) => set('fullName', e.target.value)} /></Field>
            <Field label={m.common.nameAr} htmlFor="te-a" optional={m.common.optional}><Input id="te-a" lang="ar" dir="rtl" maxLength={120} value={form.fullNameAr} onChange={(e) => set('fullNameAr', e.target.value)} /></Field>
          </div>
          <div className={ui.formRow}>
            <Field label={t.trade} htmlFor="te-t">
              <Select id="te-t" value={form.trade} onChange={(e) => set('trade', e.target.value as MaintenanceCategory)}>
                {MAINTENANCE_CATEGORIES.map((c) => <option key={c} value={c}>{MAINTENANCE_CATEGORY_LABELS[locale][c]}</option>)}
              </Select>
            </Field>
            <Field label={t.phone} htmlFor="te-p" optional={m.common.optional}><Input id="te-p" type="tel" dir="ltr" maxLength={40} pattern="[+\d\s\(\)\-]*" value={form.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
          </div>
          {accounts ? (
            <Field label={t.account} htmlFor="te-u" hint={t.accountHint} optional={m.common.optional}>
              <Select id="te-u" value={form.userId} onChange={(e) => set('userId', e.target.value)}>
                <option value="">{t.noAccount}</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{`${pick(locale, a.fullName, a.fullNameAr)} · ${m.roles[a.role]}`}</option>)}
              </Select>
            </Field>
          ) : null}
          <label className={ui.checkbox}><input type="checkbox" checked={form.active} onChange={(e) => set('active', e.target.checked)} />{t.active}</label>
          <DialogActions>
            <Button variant="ghost" onClick={() => setEditing(null)}>{m.common.cancel}</Button>
            <Button type="submit" variant="primary" busy={busy}>{m.common.save}</Button>
          </DialogActions>
        </form>
      </Dialog>
    </Panel>
  );
}
