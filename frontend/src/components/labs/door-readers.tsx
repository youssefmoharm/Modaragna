'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { DoorClosed, KeyRound, Plus } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { Button, Empty, Field, Input, Notice, Select, Textarea, ui } from '@/components/ui';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { useSubmit } from '@/components/ui/use-submit';
import { useLabText } from './parts';
import type { DoorReader, Lab } from './types';

const PATH = '/api/campus/lab-access/door';

/** A new key, shown this one time, with a command that tries it. */
function KeyOnce({ name, value, onDone }: { name: string; value: string; onDone: () => void }) {
  const { m } = useI18n();
  const [copied, setCopied] = useState(false);
  const example = `curl -X POST ${window.location.origin}${PATH} -H "Authorization: Bearer ${value}" -H "Content-Type: application/json" -d '{"card": "04A21B9C"}'`;
  return (
    <div className={ui.formGrid}>
      <Notice tone="warn" live>{m.live.counterKeyOnce}</Notice>
      <Field label={fill(m.live.counterKeyTitle, { name })} htmlFor="dr-key">
        <Input id="dr-key" readOnly dir="ltr" value={value} onFocus={(e) => e.target.select()} />
      </Field>
      <Field label={m.live.counterKeyExample} htmlFor="dr-ex">
        <Textarea id="dr-ex" readOnly dir="ltr" rows={5} value={example} onFocus={(e) => e.target.select()} />
      </Field>
      <DialogActions>
        <Button onClick={onDone}>{m.common.done}</Button>
        <Button variant="primary" onClick={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true), () => undefined)}>
          {copied ? m.live.copied : m.live.copy}
        </Button>
      </DialogActions>
    </div>
  );
}

/** Registers the reader at one laboratory door. */
export function AddReader({ labs }: { labs: Lab[] }) {
  const { m } = useI18n();
  const t = useLabText();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [made, setMade] = useState<{ label: string; key: string } | null>(null);
  const { busy, flash, setFlash, run } = useSubmit();
  const close = () => setOpen(false);
  return (
    <>
      <Button variant="primary" disabled={!labs.length} onClick={() => { setMade(null); setFlash(null); setOpen(true); }}>
        <Plus size={16} aria-hidden />
        {m.live.readerAdd}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={m.live.readerAdd} description={made ? undefined : m.live.readersLead}>
        {made ? (
          <KeyOnce name={made.label} value={made.key} onDone={close} />
        ) : (
          <form
            method="post"
            className={ui.formGrid}
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              const body = { spaceId: String(fd.get('spaceId')), label: String(fd.get('label')) };
              const r = await run(() => api<{ key: string }>('/campus/lab-access/readers', { method: 'POST', body }));
              if (r) {
                setMade({ label: body.label, key: r.key });
                router.refresh();
              }
            }}
          >
            {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
            <Field label={m.labs.lab} htmlFor="dr-lab">
              <Select id="dr-lab" name="spaceId" required defaultValue="">
                <option value="" disabled>{m.labs.chooseLab}</option>
                {labs.map((l) => (
                  <option key={l.id} value={l.id}>{t.labName(l.building, l.name, l.nameAr)}</option>
                ))}
              </Select>
            </Field>
            <Field label={m.live.readerDoor} htmlFor="dr-label">
              <Input id="dr-label" name="label" required maxLength={80} autoComplete="off" />
            </Field>
            <DialogActions>
              <Button onClick={close}>{m.common.cancel}</Button>
              <Button type="submit" variant="primary" busy={busy}>{m.live.readerAdd}</Button>
            </DialogActions>
          </form>
        )}
      </Dialog>
    </>
  );
}

export function ReaderList({ items }: { items: DoorReader[] }) {
  const { m, f } = useI18n();
  const t = useLabText();
  if (!items.length) return <Empty icon={<DoorClosed size={28} aria-hidden />} title={m.live.readersNone} />;
  return (
    <div className={ui.tableWrap} tabIndex={0}>
      <table className={ui.table}>
        <thead>
          <tr>
            <th>{m.live.readerDoor}</th>
            <th>{m.labs.lab}</th>
            <th>{m.live.readerSeen}</th>
            <th>
              <span className="visually-hidden">{m.common.actions}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.id}>
              <td>{r.label}</td>
              <td>{t.labName(r.buildingCode, r.spaceName, r.spaceNameAr)}</td>
              <td>{r.lastSeenAt ? f.dateTime(r.lastSeenAt) : m.live.readerNever}</td>
              <td>
                <ReaderActions reader={r} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReaderActions({ reader: r }: { reader: DoorReader }) {
  const { m } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState<'key' | 'remove' | null>(null);
  const [key, setKey] = useState('');
  const { busy, flash, setFlash, run } = useSubmit();
  const show = (what: 'key' | 'remove') => {
    setKey('');
    setFlash(null);
    setOpen(what);
  };
  const removing = open === 'remove';
  const submit = async () => {
    if (removing) {
      if (await run(() => api(`/campus/lab-access/readers/${r.id}`, { method: 'DELETE' }))) router.refresh();
      return;
    }
    const made = await run(() => api<{ key: string }>(`/campus/lab-access/readers/${r.id}/key`, { method: 'POST' }));
    if (made) setKey(made.key);
  };
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'flex-end' }}>
      <Button size="small" onClick={() => show('key')} aria-label={`${m.live.counterKeyNew}: ${r.label}`}>
        <KeyRound size={14} aria-hidden />
        {m.live.counterKeyNew}
      </Button>
      <Button size="small" variant="ghost" onClick={() => show('remove')} aria-label={`${m.live.readerRemove}: ${r.label}`}>
        {m.live.readerRemove}
      </Button>
      <Dialog
        open={open !== null}
        onOpenChange={(o) => !o && setOpen(null)}
        title={fill(removing ? m.live.readerRemoveTitle : m.live.counterKeyTitle, { name: r.label })}
        description={removing ? m.live.readerRemoveNote : key ? undefined : m.live.counterKeyReplace}
      >
        {key ? (
          <KeyOnce name={r.label} value={key} onDone={() => setOpen(null)} />
        ) : (
          <>
            {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
            <DialogActions>
              <Button onClick={() => setOpen(null)}>{m.common.cancel}</Button>
              <Button variant="primary" busy={busy} onClick={() => void submit()}>{removing ? m.live.readerRemove : m.live.counterKeyNew}</Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </div>
  );
}
