'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill, makeFormat } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { CalendarItem } from '@/lib/types';
import { Button, ButtonLink, Field, Notice, Textarea } from '@/components/ui';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { Facts, flow } from '@/components/ui/flow';
import { useSubmit } from '@/components/ui/use-submit';

/** Everything about one class on one date, and what the administrator can do with it. */
export function ClassDialog({ item: x, today, canManage, onClose, onEdit, onTry, onDone }: { item: CalendarItem; today: string; canManage: boolean; onClose: () => void; onEdit: () => void; onTry: () => void; onDone: (text: string) => void }) {
  const { m, locale } = useI18n();
  const f = makeFormat(locale);
  const t = m.schedule;
  const router = useRouter();
  const { busy, flash, run } = useSubmit();
  const [calling, setCalling] = useState(false);
  const [reason, setReason] = useState('');
  const date = f.weekdayDate(`${x.date}T12:00:00Z`);
  const manage = canManage && x.kind === 'class';
  const finish = (text: string) => {
    onDone(fill(text, { date }));
    router.refresh();
  };

  if (calling)
    return (
      <Dialog open onOpenChange={(o) => !o && setCalling(false)} title={fill(t.callOffTitle, { date })} description={t.callOffLead}>
        <form
          method="post"
          className={flow.steps}
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => api(`/timetable/sessions/${x.id}/cancellations`, { method: 'POST', body: { date: x.date, reason } }))) finish(t.callOffDone);
          }}
        >
          {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
          <Field label={t.reason} htmlFor="off-why">
            <Textarea id="off-why" rows={3} required minLength={5} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <DialogActions>
            <Button onClick={() => setCalling(false)}>{m.common.back}</Button>
            <Button type="submit" variant="danger" busy={busy}>{t.callOff}</Button>
          </DialogActions>
        </form>
      </Dialog>
    );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={x.course ? `${x.course.code} · ${pick(locale, x.course.title, x.course.titleAr)}` : t.booking} description={x.kind === 'booking' ? t.bookingLead : undefined}>
      <div className={flow.steps}>
        {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
        {x.cancelled ? <Notice tone="warn">{`${t.off}: ${x.cancelled.reason}`}</Notice> : null}
        {x.room?.status === 'unavailable' ? <Notice tone="warn">{t.outOfUse}</Notice> : null}
        <Facts
          items={[
            { label: t.when, value: date, note: `${x.startTime}–${x.endTime}` },
            ...(x.room ? [{ label: t.where, value: `${x.room.building} ${pick(locale, x.room.name, x.room.nameAr)}`, note: <Link href={`/map?building=${x.room.building}`}>{m.views.showOnMap}</Link> }] : []),
            ...(x.instructor ? [{ label: t.who, value: pick(locale, x.instructor.fullName, x.instructor.fullNameAr) }] : []),
            ...(x.course && x.room ? [{ label: t.students, value: fill(t.seats, { enrolled: x.course.enrolled, capacity: x.room.capacity }), note: x.course.term ?? undefined }] : []),
            ...(x.kind === 'class' && x.room ? [{ label: t.attendance, value: x.room.hasAttendanceCamera ? m.teaching.method_face_recognition : m.teaching.method_qr_code }] : []),
            ...(x.purpose ? [{ label: t.purpose, value: x.purpose }] : []),
          ]}
        />
        <DialogActions>
          <Button onClick={onClose} style={{ marginInlineEnd: 'auto' }}>{m.common.close}</Button>
          {x.kind === 'booking' && canManage ? <ButtonLink href="/requests">{t.openRequests}</ButtonLink> : null}
          {manage && x.date >= today ? (
            x.cancelled ? (
              <Button
                busy={busy}
                onClick={async () => {
                  if (await run(() => api(`/timetable/sessions/${x.id}/cancellations/${x.date}`, { method: 'DELETE' }))) finish(t.restored);
                }}
              >
                {t.restore}
              </Button>
            ) : (
              <Button onClick={() => setCalling(true)}>{t.callOff}</Button>
            )
          ) : null}
          {manage ? <Button onClick={onTry}>{t.tryChange}</Button> : null}
          {manage ? <Button variant="primary" onClick={onEdit}>{t.edit}</Button> : null}
        </DialogActions>
      </div>
    </Dialog>
  );
}
