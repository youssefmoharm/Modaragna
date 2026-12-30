'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import {
  DISRUPTIONS, MAINTENANCE_CATEGORIES, MAINTENANCE_CATEGORY_LABELS, MAINTENANCE_PRIORITY_LABELS, MAX_MAINTENANCE_PHOTOS, REPEAT_FAULT_DAYS, SAFETY_IMPACTS,
  type MaintenanceCategory,
} from '@modaragna/contracts';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import { Button, Field, Input, Notice, Select, Textarea, ui } from '@/components/ui';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { Choices, flow } from '@/components/ui/flow';
import { useSubmit } from '@/components/ui/use-submit';
import type { RoomOption, Ticket } from './types';

const LONGEST_SIDE = 1600;
/** Redraws a picture small enough to send. Drawing it again also drops the location a phone stores in it. */
export async function shrink(file: File): Promise<Blob> {
  const image = await createImageBitmap(file);
  const k = Math.min(1, LONGEST_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * k));
  canvas.height = Math.max(1, Math.round(image.height * k));
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('unreadable'))), 'image/jpeg', 0.82));
}
export const sendPhoto = (ticketId: string, photo: Blob) => api(`/campus/maintenance/${ticketId}/photos`, { method: 'POST', body: photo, headers: { 'content-type': 'image/jpeg' } });

type Photo = { blob: Blob; url: string };
const BLANK = { spaceId: '', equipmentId: '', category: 'general' as MaintenanceCategory, title: '', description: '', safety: 'none' as (typeof SAFETY_IMPACTS)[number], disruption: 'none' as (typeof DISRUPTIONS)[number], people: '' };

export function ReportFault({ rooms, startOpen }: { rooms: RoomOption[]; startOpen?: boolean }) {
  const { m, f, locale } = useI18n();
  const t = m.maint;
  const router = useRouter();
  const { busy, flash, setFlash, run } = useSubmit();
  const [open, setOpen] = useState(!!startOpen);
  const [form, setForm] = useState(BLANK);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [sent, setSent] = useState<{ id: string; text: string; lost: number } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const room = rooms.find((r) => r.id === form.spaceId);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((x) => ({ ...x, [k]: v, ...(k === 'spaceId' ? { equipmentId: '' } : {}) }));
  const addPhotos = async (files: FileList | null) => {
    if (!files) return;
    setFlash(null);
    const next: Photo[] = [];
    for (const file of [...files].slice(0, MAX_MAINTENANCE_PHOTOS - photos.length)) {
      const blob = await shrink(file).catch(() => null);
      if (!blob) {
        setFlash({ tone: 'bad', text: t.photoUnreadable });
        continue;
      }
      const url = URL.createObjectURL(blob);
      urls.current.push(url);
      next.push({ blob, url });
    }
    setPhotos((p) => [...p, ...next].slice(0, MAX_MAINTENANCE_PHOTOS));
    if (picker.current) picker.current.value = '';
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await run(async () => {
      const created = await api<{ ticket: Ticket; recentReports: number; repeat: boolean }>('/campus/maintenance', {
        method: 'POST',
        body: { spaceId: form.spaceId, equipmentId: form.equipmentId || null, category: form.category, title: form.title, description: form.description, safety: form.safety, disruption: form.disruption, affectedPeople: Number(form.people) || 0 },
      });
      // The report is safe by now; a photo that fails is said, not hidden.
      let lost = 0;
      for (const p of photos) await sendPhoto(created.ticket.id, p.blob).catch(() => lost++);
      return { ...created, lost };
    });
    if (!r) return;
    const text = r.repeat
      ? fill(t.reportedRepeat, { ref: r.ticket.reference, n: r.recentReports, days: REPEAT_FAULT_DAYS })
      : fill(t.reported, { ref: r.ticket.reference, priority: MAINTENANCE_PRIORITY_LABELS[locale][r.ticket.priority], due: f.dateTime(r.ticket.dueAt) });
    setSent({ id: r.ticket.id, text, lost: r.lost });
    setForm(BLANK);
    setPhotos([]);
    router.refresh();
  };
  return (
    <>
      <Button variant="primary" onClick={() => (setFlash(null), setSent(null), setOpen(true))}>
        {t.report}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={t.report} description={sent ? undefined : t.reportLead}>
        {sent ? (
          <>
            <Notice tone="ok" live>{sent.text}</Notice>
            {sent.lost ? <Notice tone="warn">{fill(t.photoFailed, { n: sent.lost })}</Notice> : null}
            <DialogActions>
              <Button variant="ghost" onClick={() => setOpen(false)}>{m.common.close}</Button>
              <Link href={`/maintenance/${sent.id}`} className={`${ui.btn} ${ui.primary}`}>{t.openReport}</Link>
            </DialogActions>
          </>
        ) : (
          <form method="post" className={flow.steps} onSubmit={submit}>
            {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
            <div className={ui.formRow}>
              <Field label={t.room} htmlFor="mt-room">
                <Select id="mt-room" required value={form.spaceId} onChange={(e) => set('spaceId', e.target.value)}>
                  <option value="">{t.chooseRoom}</option>
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>{`${r.buildingCode} ${pick(locale, r.name, r.nameAr)}`}</option>
                  ))}
                </Select>
              </Field>
              <Field label={t.item} htmlFor="mt-item">
                <Select id="mt-item" value={form.equipmentId} onChange={(e) => set('equipmentId', e.target.value)} disabled={!room}>
                  <option value="">{t.noItem}</option>
                  {room?.equipment.map((x) => (
                    <option key={x.id} value={x.id}>{pick(locale, x.name, x.nameAr)}</option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label={t.category} htmlFor="mt-cat">
              <Select id="mt-cat" value={form.category} onChange={(e) => set('category', e.target.value as MaintenanceCategory)}>
                {MAINTENANCE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{MAINTENANCE_CATEGORY_LABELS[locale][c]}</option>
                ))}
              </Select>
            </Field>
            <Field label={t.titleField} htmlFor="mt-title">
              <Input id="mt-title" required minLength={3} maxLength={140} value={form.title} onChange={(e) => set('title', e.target.value)} />
            </Field>
            <Field label={t.description} htmlFor="mt-desc" hint={t.descriptionHint}>
              <Textarea id="mt-desc" rows={3} required minLength={5} maxLength={2000} value={form.description} onChange={(e) => set('description', e.target.value)} aria-describedby="mt-desc-hint" />
            </Field>
            <Choices legend={t.safety} name="mt-safety" value={form.safety} onChange={(v) => set('safety', v)} options={SAFETY_IMPACTS.map((v) => ({ value: v, label: t[`safety_${v}`], tone: v === 'danger' ? ('bad' as const) : undefined }))} />
            {form.safety === 'danger' ? <Notice tone="bad" live>{t.dangerNote}</Notice> : null}
            <Choices legend={t.disruption} name="mt-use" value={form.disruption} onChange={(v) => set('disruption', v)} options={DISRUPTIONS.map((v) => ({ value: v, label: t[`disruption_${v}`] }))} />
            <Field label={t.people} htmlFor="mt-people" optional={m.common.optional}>
              <Input id="mt-people" type="number" inputMode="numeric" min={0} max={20000} value={form.people} onChange={(e) => set('people', e.target.value)} style={{ maxWidth: '8rem' }} />
            </Field>
            <Field label={t.photos} htmlFor="mt-photos" optional={m.common.optional} hint={fill(t.photosHint, { n: MAX_MAINTENANCE_PHOTOS })}>
              {photos.length ? (
                <ul className={flow.photos}>
                  {photos.map((p, i) => (
                    <li key={p.url}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.url} alt={fill(t.photoAlt, { n: i + 1 })} />
                      <button type="button" onClick={() => setPhotos((x) => x.filter((y) => y !== p))} aria-label={fill(t.removePhoto, { n: i + 1 })}>
                        <X size={15} aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              <input ref={picker} id="mt-photos" className="visually-hidden" type="file" accept="image/*" multiple disabled={photos.length >= MAX_MAINTENANCE_PHOTOS} onChange={(e) => void addPhotos(e.target.files)} />
              <span>
                <Button size="small" disabled={photos.length >= MAX_MAINTENANCE_PHOTOS} onClick={() => picker.current?.click()}>
                  <ImagePlus size={15} aria-hidden />
                  {t.addPhoto}
                </Button>
              </span>
            </Field>
            <DialogActions>
              <Button variant="ghost" onClick={() => setOpen(false)}>{m.common.cancel}</Button>
              <Button type="submit" variant="primary" busy={busy}>{t.send}</Button>
            </DialogActions>
          </form>
        )}
      </Dialog>
    </>
  );
}
