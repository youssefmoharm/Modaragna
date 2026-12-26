'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { Button, Field, Input, Notice, Tag, ui } from '@/components/ui';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { useSubmit } from '@/components/ui/use-submit';
import { useLabText, WEEK } from './parts';
import type { Lab, Weekday } from './types';
import s from './labs.module.css';

export function PolicyList({ labs, departments }: { labs: Lab[]; departments: Record<string, string> }) {
  const { m } = useI18n();
  const t = useLabText();
  const [open, setOpen] = useState<Lab | null>(null);
  return (
    <>
      <div className={ui.tableWrap} tabIndex={0}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th>{m.labs.lab}</th>
              <th>{m.labs.department}</th>
              <th>{m.labs.hours}</th>
              <th>
                <span className="visually-hidden">{m.common.actions}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {labs.map((l) => (
              <tr key={l.id}>
                <td>
                  <span className={ui.cellMain}>{t.labName(l.building, l.name, l.nameAr)}</span>
                  <span className={ui.cellSub}>
                    {l.status !== 'available' ? <Tag tone="warn">{m.labs.unavailable}</Tag> : l.restricted ? m.labs.restricted : m.labs.unrestricted}
                  </span>
                </td>
                <td>{l.departmentId ? (departments[l.departmentId] ?? '—') : '—'}</td>
                <td>{t.hours(l)}</td>
                <td>
                  <Button size="small" onClick={() => setOpen(l)} aria-label={`${m.labs.editHours}: ${l.name}`}>
                    {m.labs.editHours}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open ? <PolicyEdit key={open.id} lab={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function PolicyEdit({ lab, onClose }: { lab: Lab; onClose: () => void }) {
  const { m } = useI18n();
  const t = useLabText();
  const router = useRouter();
  const { busy, flash, run } = useSubmit();
  const [days, setDays] = useState<Weekday[]>(lab.accessDays);
  const [openT, setOpenT] = useState(lab.openTime);
  const [closeT, setCloseT] = useState(lab.closeTime === '24:00' ? '23:59' : lab.closeTime);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await run(
      () => api(`/campus/lab-access/labs/${lab.id}/policy`, { method: 'PUT', body: { accessDays: WEEK.filter((d) => days.includes(d)), openTime: openT, closeTime: closeT } }),
      m.labs.saved,
    );
    if (r !== undefined) router.refresh();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={fill(m.labs.hoursTitle, { lab: t.labName(lab.building, lab.name, lab.nameAr) })}>
      <form method="post" className={s.form} onSubmit={submit}>
        {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
        <fieldset className={s.days}>
          <legend className={ui.label}>{m.labs.days}</legend>
          {WEEK.map((d) => (
            <label key={d}>
              <input type="checkbox" checked={days.includes(d)} onChange={(e) => setDays(e.target.checked ? [...days, d] : days.filter((x) => x !== d))} />
              {m.daysShort[d]}
            </label>
          ))}
        </fieldset>
        <div className={s.row}>
          <Field label={m.labs.opens} htmlFor="p-open">
            <Input id="p-open" type="time" required value={openT} onChange={(e) => setOpenT(e.target.value)} />
          </Field>
          <Field label={m.labs.closes} htmlFor="p-close">
            <Input id="p-close" type="time" required value={closeT} onChange={(e) => setCloseT(e.target.value)} />
          </Field>
        </div>
        <DialogActions>
          <Button type="button" variant="ghost" onClick={onClose}>
            {m.common.close}
          </Button>
          <Button type="submit" variant="primary" busy={busy} disabled={!days.length}>
            {m.common.save}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
