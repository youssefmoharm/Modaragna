'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill, makeFormat } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { TimetableSession, Weekday } from '@/lib/types';
import { Button, Field, Input, Notice, Select, Tag, ui } from '@/components/ui';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { useSubmit } from '@/components/ui/use-submit';
import { DayOptions, RoomOptions, timeBad, type Room } from './session-form';
import s from './timetable.module.css';

type Named = { fullName: string; fullNameAr: string | null };
type Place = { name: string; nameAr: string | null; building: string };
type Simulation = {
  id: string;
  weekday: Weekday;
  room: Place & { capacity: number };
  enrolled: number;
  overCapacity: boolean;
  averageAttendance: number | null;
  averageBasedOn: number;
  clashes: { kind: 'room' | 'instructor'; course: string | null; weekday: Weekday; startTime: string; endTime: string }[];
  problem: 'room_unavailable' | 'building_closed' | 'room_not_permitted' | null;
  affected: { students: number; assistants: number; instructor: Named | null };
  studentClashes: { course: string; students: number }[];
  bookings: { date: string; startTime: string; endTime: string }[];
  alternatives: (Place & { id: string; capacity: number })[];
  resulting: { id: string; moved: boolean; startTime: string; endTime: string; course: string | null; instructor: Named | null; room: Place | null; inRoom: boolean; byInstructor: boolean }[];
  canApply: boolean;
};
type Plan = { sessionId: string; roomId: string; weekday: Weekday; startTime: string; endTime: string };
const planOf = (x: TimetableSession): Plan => ({ sessionId: x.id, roomId: x.roomId, weekday: x.weekday, startTime: x.startTime, endTime: x.endTime });

/** Tries a move of a weekly class. Nothing changes until it is applied. */
export function WhatIf({ sessions, rooms, start, onClose, onDone }: { sessions: TimetableSession[]; rooms: Room[]; start: TimetableSession; onClose: () => void; onDone: (text: string) => void }) {
  const { m, locale } = useI18n();
  const f = makeFormat(locale);
  const t = m.timetable;
  const w = m.schedule;
  const router = useRouter();
  const { busy, flash, run } = useSubmit();
  const [plan, setPlan] = useState(planOf(start));
  const [sim, setSim] = useState<Simulation | null>(null);
  const place = (r: Place) => `${r.building} ${pick(locale, r.name, r.nameAr)}`;
  const person = (p: Named | null) => (p ? pick(locale, p.fullName, p.fullNameAr) : '');

  const drop = () => (sim ? api(`/timetable/simulations/${sim.id}/discard`, { method: 'POST' }).catch(() => undefined) : Promise.resolve(undefined));
  const tryPlan = async (p: Plan) => {
    void drop();
    setPlan(p);
    const r = await run(() => api<{ simulation: Simulation }>('/timetable/simulations', { method: 'POST', body: p }));
    setSim(r?.simulation ?? null);
  };
  const apply = async () => {
    if (!sim || !(await run(() => api(`/timetable/simulations/${sim.id}/apply`, { method: 'POST' })))) return;
    onDone(t.applied);
    router.refresh();
  };

  return (
    <Dialog
      open
      wide={!!sim}
      onOpenChange={(o) => {
        if (o) return;
        void drop();
        onClose();
      }}
      title={t.simulateTitle}
      description={t.simulateLead}
    >
      <div className={ui.formGrid}>
        {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
        <Field label={t.session} htmlFor="s-session">
          <Select
            id="s-session"
            value={plan.sessionId}
            disabled={!!sim}
            onChange={(e) => {
              const x = sessions.find((y) => y.id === e.target.value);
              if (x) setPlan(planOf(x));
            }}
          >
            {sessions.map((x) => (
              <option key={x.id} value={x.id}>
                {x.course.code} · {m.days[x.weekday]} {x.startTime}–{x.endTime} · {place(x.room)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={m.common.room} htmlFor="s-room">
          <Select id="s-room" value={plan.roomId} disabled={!!sim} onChange={(e) => setPlan({ ...plan, roomId: e.target.value })}>
            <RoomOptions rooms={rooms} />
          </Select>
        </Field>
        <div className={ui.formRow}>
          <Field label={t.weekday} htmlFor="s-day">
            <Select id="s-day" value={plan.weekday} disabled={!!sim} onChange={(e) => setPlan({ ...plan, weekday: e.target.value as Weekday })}>
              <DayOptions />
            </Select>
          </Field>
          <Field label={t.start} htmlFor="s-start">
            <Input id="s-start" type="time" step={300} value={plan.startTime} disabled={!!sim} onChange={(e) => setPlan({ ...plan, startTime: e.target.value })} />
          </Field>
          <Field label={t.end} htmlFor="s-end" error={timeBad(plan.startTime, plan.endTime) ? t.timeOrder : undefined}>
            <Input id="s-end" type="time" step={300} value={plan.endTime} disabled={!!sim} onChange={(e) => setPlan({ ...plan, endTime: e.target.value })} />
          </Field>
        </div>
        {sim ? (
          <div className={s.impact} aria-live="polite">
            <h3>{t.impact}</h3>
            {sim.problem ? <Notice tone="bad">{w[`problem_${sim.problem}`]}</Notice> : null}
            <div>
              <strong>{t.roomFit}: </strong>
              {sim.overCapacity ? (
                <Tag tone="bad" icon={<AlertTriangle size={14} aria-hidden />}>{fill(t.tooSmall, { enrolled: sim.enrolled, capacity: sim.room.capacity })}</Tag>
              ) : (
                <Tag tone="ok" icon={<CheckCircle2 size={14} aria-hidden />}>{fill(t.fits, { enrolled: sim.enrolled, capacity: sim.room.capacity })}</Tag>
              )}
            </div>
            <div>
              <strong>{w.affected}: </strong>
              {fill(w.affectedText, { students: sim.affected.students, assistants: sim.affected.assistants, instructor: person(sim.affected.instructor) })}
            </div>
            <div>{sim.averageAttendance === null ? t.noAverage : fill(t.averageAttendance, { n: sim.averageAttendance, sessions: sim.averageBasedOn })}</div>
            <div>
              <strong>{t.clashes}: </strong>
              {sim.clashes.length === 0 ? (
                t.noClashes
              ) : (
                <ul>
                  {sim.clashes.map((c, i) => (
                    <li key={i}>{fill(t.clashWith, { kind: t[`clash_${c.kind}`], course: c.course ?? '', day: m.days[c.weekday], start: c.startTime, end: c.endTime })}</li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <strong>{w.studentClashes}: </strong>
              {sim.studentClashes.length === 0 ? w.noStudentClashes : <ul>{sim.studentClashes.map((c) => <li key={c.course}>{fill(w.studentClash, { course: c.course, n: c.students })}</li>)}</ul>}
            </div>
            {sim.bookings.length ? (
              <div>
                <strong>{w.bookings}: </strong>
                <ul>
                  {sim.bookings.map((b, i) => (
                    <li key={i}>{`${f.weekdayDate(`${b.date}T12:00:00Z`)} ${b.startTime}–${b.endTime}`}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div>
              <strong>{w.alternatives}: </strong>
              {sim.alternatives.length ? (
                <div className={s.roomPicks}>
                  {sim.alternatives.map((r) => (
                    <Button key={r.id} size="small" disabled={busy} onClick={() => void tryPlan({ ...plan, roomId: r.id })}>
                      {`${fill(w.useRoom, { room: place(r) })} · ${fill(w.seatsN, { n: r.capacity })}`}
                    </Button>
                  ))}
                </div>
              ) : (
                w.noAlternatives
              )}
            </div>
            <div>
              <strong>{`${w.resulting} (${m.days[sim.weekday]})`}</strong>
              <ol className={s.dayAfter}>
                {sim.resulting.map((x) => (
                  <li key={x.id} data-moved={x.moved}>
                    <span>{`${x.startTime}–${x.endTime}`}</span>
                    <span>{[x.course, x.room ? place(x.room) : null, person(x.instructor), x.moved ? w.moved : [x.inRoom ? w.sameRoom : null, x.byInstructor ? w.sameInstructor : null].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}</span>
                  </li>
                ))}
              </ol>
            </div>
            {sim.canApply ? null : <Notice tone="warn">{w.blocked}</Notice>}
          </div>
        ) : null}
        <DialogActions>
          {sim ? (
            <>
              <Button
                style={{ marginInlineEnd: 'auto' }}
                onClick={() => {
                  void drop();
                  setSim(null);
                }}
              >
                {w.changeSettings}
              </Button>
              <Button
                onClick={() => {
                  void drop();
                  onDone(t.discarded);
                }}
              >
                {t.discard}
              </Button>
              <Button variant="primary" busy={busy} disabled={!sim.canApply} onClick={apply}>{t.apply}</Button>
            </>
          ) : (
            <>
              <Button onClick={onClose}>{m.common.cancel}</Button>
              <Button variant="primary" busy={busy} onClick={() => void tryPlan(plan)} disabled={timeBad(plan.startTime, plan.endTime)}>{t.simulateRun}</Button>
            </>
          )}
        </DialogActions>
      </div>
    </Dialog>
  );
}
