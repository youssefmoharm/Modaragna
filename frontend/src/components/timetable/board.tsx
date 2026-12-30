'use client';

import { useState } from 'react';
import { CalendarX2, FlaskConical, Plus } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import type { CalendarItem, Course, TimetableSession } from '@/lib/types';
import { Button, Empty, Notice, Panel } from '@/components/ui';
import { ClassDialog } from './class-dialog';
import { DayCards } from './day-cards';
import { MonthGrid } from './month-grid';
import { EMPTY_DRAFT, SessionForm, type Draft, type Room } from './session-form';
import { WeekGrid } from './week-grid';
import { WhatIf } from './what-if';
import p from '@/app/(app)/pages.module.css';

/** The timetable for one period. Everyone can open a class; the administrator can also change it. */
export function TimetableBoard({ view, items, dates, month, today, dayHref, filtered, manage, tryId }: {
  view: 'day' | 'week' | 'month';
  items: CalendarItem[];
  dates: string[];
  month: string;
  today: string;
  dayHref: Record<string, string>;
  filtered: boolean;
  manage?: { sessions: TimetableSession[]; courses: Course[]; rooms: Room[] };
  /** A class to try a change on straight away, from an alarm. */
  tryId?: string;
}) {
  const { m } = useI18n();
  const t = m.schedule;
  const [open, setOpen] = useState<CalendarItem | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [trial, setTrial] = useState<TimetableSession | null>(manage?.sessions.find((x) => x.id === tryId) ?? null);
  const [flash, setFlash] = useState<string | null>(null);
  const done = (text: string) => {
    setOpen(null);
    setDraft(null);
    setTrial(null);
    setFlash(text);
  };
  return (
    <>
      {manage ? (
        <div className={p.row}>
          <Button variant="primary" disabled={!manage.rooms.length} onClick={() => (setFlash(null), setDraft({ ...EMPTY_DRAFT, roomId: manage.rooms[0]?.id ?? '' }))}>
            <Plus size={16} aria-hidden />
            {m.timetable.add}
          </Button>
          <Button disabled={!manage.sessions.length} onClick={() => (setFlash(null), setTrial(manage.sessions[0]!))}>
            <FlaskConical size={16} aria-hidden />
            {m.timetable.simulate}
          </Button>
        </div>
      ) : null}
      {flash ? <Notice tone="ok" live>{flash}</Notice> : null}
      {manage && !manage.rooms.length ? <Notice tone="warn">{m.timetable.noTeachingRooms}</Notice> : null}
      {items.length === 0 ? (
        <Panel>
          <Empty icon={<CalendarX2 size={28} aria-hidden />} title={filtered ? t.noneFiltered : t.none} />
        </Panel>
      ) : view === 'day' ? (
        <DayCards items={items} isToday={dates[0] === today} onSelect={setOpen} />
      ) : view === 'week' ? (
        <WeekGrid items={items} dates={dates} today={today} onSelect={setOpen} />
      ) : (
        <MonthGrid items={items} dates={dates} month={month} today={today} dayHref={dayHref} onSelect={setOpen} />
      )}
      {open ? (
        <ClassDialog
          key={`${open.id}${open.date}`}
          item={open}
          today={today}
          canManage={!!manage}
          onClose={() => setOpen(null)}
          onEdit={() => {
            setDraft({ id: open.id, courseId: open.courseId, instructorId: open.instructorId, roomId: open.roomId, weekday: open.weekday, startTime: open.startTime, endTime: open.endTime });
            setOpen(null);
          }}
          onTry={() => {
            setTrial(manage?.sessions.find((x) => x.id === open.id) ?? null);
            setOpen(null);
          }}
          onDone={done}
        />
      ) : null}
      {draft && manage ? <SessionForm initial={draft} courses={manage.courses} rooms={manage.rooms} onClose={() => setDraft(null)} onDone={done} /> : null}
      {trial && manage ? <WhatIf sessions={manage.sessions} rooms={manage.rooms} start={trial} onClose={() => setTrial(null)} onDone={done} /> : null}
    </>
  );
}
