'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { Button, Field, Input, Notice, ui } from '@/components/ui';
import { ConfirmButton } from '@/components/ui/confirm';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { useSubmit } from '@/components/ui/use-submit';

/**
 * Departments and equipment types are both a short code plus an English and an Arabic name.
 * One dialog serves both; the service validates the code format and uniqueness.
 */
type Kind = 'department' | 'equipment';
type Item = { id: string; code: string; name: string; nameAr: string | null };

const PATH: Record<Kind, string> = { department: '/users/departments', equipment: '/campus/equipment' };

export function CatalogDialog({ kind, item }: { kind: Kind; item?: Item }) {
  const { m } = useI18n();
  const t = kind === 'department' ? m.departments : m.equipment;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { busy, flash, setFlash, run } = useSubmit();
  return (
    <>
      {item ? (
        <Button size="small" variant="ghost" onClick={() => { setFlash(null); setOpen(true); }} aria-label={`${m.common.edit} ${item.code}`}>
          <Pencil size={14} aria-hidden />
          {m.common.edit}
        </Button>
      ) : (
        <Button variant="primary" onClick={() => { setFlash(null); setOpen(true); }}>
          <Plus size={16} aria-hidden />
          {t.add}
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen} title={item ? t.editTitle : t.add} description={t.codeHint}>
        <form
          method="post"
          className={ui.formGrid}
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const raw = String(fd.get('code')).trim();
            const body = {
              code: kind === 'department' ? raw.toUpperCase() : raw.toLowerCase(),
              name: String(fd.get('name')),
              nameAr: String(fd.get('nameAr') || '') || null,
            };
            const ok = await run(() =>
              item ? api(`${PATH[kind]}/${item.id}`, { method: 'PATCH', body }) : api(PATH[kind], { method: 'POST', body }),
            );
            if (ok) {
              setOpen(false);
              router.refresh();
            }
          }}
        >
          {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
          <Field label={t.code} htmlFor={`${kind}-code`}>
            <Input id={`${kind}-code`} name="code" defaultValue={item?.code} required minLength={2} maxLength={kind === 'department' ? 12 : 32} dir="ltr" />
          </Field>
          <Field label={t.name} htmlFor={`${kind}-name`}>
            <Input id={`${kind}-name`} name="name" defaultValue={item?.name} required minLength={2} maxLength={120} />
          </Field>
          <Field label={t.nameAr} htmlFor={`${kind}-name-ar`} optional={m.users.optional}>
            <Input id={`${kind}-name-ar`} name="nameAr" defaultValue={item?.nameAr ?? ''} dir="rtl" maxLength={120} />
          </Field>
          <DialogActions>
            <Button onClick={() => setOpen(false)}>{m.common.cancel}</Button>
            <Button type="submit" variant="primary" busy={busy}>{m.common.save}</Button>
          </DialogActions>
        </form>
      </Dialog>
    </>
  );
}

export function CatalogDelete({ kind, item }: { kind: Kind; item: Item }) {
  const { m } = useI18n();
  const t = kind === 'department' ? m.departments : m.equipment;
  const router = useRouter();
  return (
    <ConfirmButton
      size="small"
      variant="ghost"
      label={m.common.delete}
      title={fill(t.deleteTitle, { code: item.code })}
      body={t.deleteBody}
      onConfirm={async () => {
        await api(`${PATH[kind]}/${item.id}`, { method: 'DELETE' });
        router.refresh();
      }}
    />
  );
}
