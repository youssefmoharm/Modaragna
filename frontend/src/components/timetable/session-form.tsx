'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { WEEK } from '@/lib/clock';
import { pick } from '@/lib/pick';
import type { Course, Weekday } from '@/lib/types';
import { Button, Field, Input, Notice, Select, ui } from '@/components/ui';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { useSubmit } from '@/components/ui/use-submit';

export type Room = { id: string; name: string; nameAr: string | null; buildingCode: string; buildingId: string; buildingName: string; buildingNameAr: string | null; capacity: number; kind: string };
export type Draft = { id?: string; courseId: string; instructorId: string; roomId: string; weekday: Weekday; startTime: string; endTime: string };
export const EMPTY_DRAFT: Draft = { courseId: '', instructorId: '', roomId: '', weekday: 'sun', startTime: '10:00', endTime: '11:30' };
export const timeBad = (a: string, b: string) => a >= b;

export function RoomOptions({ rooms }: { rooms: Room[] }) {
  const { locale } = useI18n();
  return rooms.map((r) => (
    <option key={r.id} value={r.id}>
      {r.buildingCode} {pick(locale, r.name, r.nameAr)} ({r.capacity})
    </option>
  ));
}
export function DayOptions() {
  const { m } = useI18n();
  return WEEK.map((d) => (
    <option key={d} value={d}>
      {m.days[d]}
    </option>
  ));
}

/** Adds a weekly class, or changes one for every week. */
export function SessionForm({ initial, courses, rooms, onClose, onDone }: { initial: Draft; courses: Course[]; rooms: Room[]; onClose: () => void; onDone: (text: string) => void }) {
  const { m, locale } = useI18n();
  const router = useRouter();
  const { busy, flash, run } = useSubmit();
  const [draft, setDraft] = useState(initial);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const course = courses.find((c) => c.id === draft.courseId);
  const finish = (text: string) => {
    onDone(text);
    router.refresh();
  };

  if (confirmDelete)
    return (
      <Dialog open onOpenChange={(o) => !o && setConfirmDelete(false)} title={m.timetable.deleteTitle} description={m.timetable.deleteBody}>
        {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
        <DialogActions>
          <Button onClick={() => setConfirmDelete(false)}>{m.common.cancel}</Button>
          <Button
            variant="danger"
            busy={busy}
            onClick={async () => {
              if (await run(() => api(`/timetable/sessions/${draft.id}`, { method: 'DELETE' }))) finish(m.timetable.deleted);
            }}
          >
            {m.common.delete}
          </Button>
        </DialogActions>
      </Dialog>
    );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={draft.id ? m.timetable.editTitle : m.timetable.addTitle}>
      <form
        method="post"
        className={ui.formGrid}
        onSubmit={async (e) => {
          e.preventDefault();
          const { id, ...body } = draft;
          if (await run(() => api(id ? `/timetable/sessions/${id}` : '/timetable/sessions', { method: id ? 'PATCH' : 'POST', body }))) finish(m.timetable.saved);
        }}
      >
        {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
        <Field label={m.common.course} htmlFor="d-course">
          <Select
            id="d-course"
            required
            value={draft.courseId}
            onChange={(e) => {
              const c = courses.find((x) => x.id === e.target.value);
              setDraft({ ...draft, courseId: e.target.value, instructorId: c?.instructors[0]?.id ?? '' });
            }}
          >
            <option value="">{m.timetable.pickCourse}</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {pick(locale, c.title, c.titleAr)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={m.common.instructor} htmlFor="d-instr">
          <Select id="d-instr" required value={draft.instructorId} onChange={(e) => setDraft({ ...draft, instructorId: e.target.value })} disabled={!course}>
            <option value="">{m.timetable.pickInstructor}</option>
            {course?.instructors.map((i) => (
              <option key={i.id} value={i.id}>
                {pick(locale, i.fullName, i.fullNameAr)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={m.common.room} htmlFor="d-room">
          <Select id="d-room" required value={draft.roomId} onChange={(e) => setDraft({ ...draft, roomId: e.target.value })}>
            <option value="">{m.timetable.pickRoom}</option>
            <RoomOptions rooms={rooms} />
          </Select>
        </Field>
        <div className={ui.formRow}>
          <Field label={m.timetable.weekday} htmlFor="d-day">
            <Select id="d-day" value={draft.weekday} onChange={(e) => setDraft({ ...draft, weekday: e.target.value as Weekday })}>
              <DayOptions />
            </Select>
          </Field>
          <Field label={m.timetable.start} htmlFor="d-start">
            <Input id="d-start" type="time" step={300} required value={draft.startTime} onChange={(e) => setDraft({ ...draft, startTime: e.target.value })} />
          </Field>
          <Field label={m.timetable.end} htmlFor="d-end" error={timeBad(draft.startTime, draft.endTime) ? m.timetable.timeOrder : undefined}>
            <Input id="d-end" type="time" step={300} required value={draft.endTime} onChange={(e) => setDraft({ ...draft, endTime: e.target.value })} aria-invalid={timeBad(draft.startTime, draft.endTime)} />
          </Field>
        </div>
        <DialogActions>
          {draft.id ? (
            <Button variant="danger" onClick={() => setConfirmDelete(true)} style={{ marginInlineEnd: 'auto' }}>
              {m.common.delete}
            </Button>
          ) : null}
          <Button onClick={onClose}>{m.common.cancel}</Button>
          <Button type="submit" variant="primary" busy={busy} disabled={!draft.courseId || !draft.instructorId || !draft.roomId || timeBad(draft.startTime, draft.endTime)}>
            {m.common.save}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
