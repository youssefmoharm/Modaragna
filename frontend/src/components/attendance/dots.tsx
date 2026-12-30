import type { AttendanceRecord } from '@/lib/types';
import type { SeatState } from '@/components/plan/hall';
import s from './dots.module.css';

export type Mark = 'present' | 'late' | 'absent';
/** Late is still attended. */
export const attended = (m: Mark | null) => m === 'present' || m === 'late';
const SEAT: Record<Mark, SeatState> = { present: 'on', late: 'warn', absent: 'off' };

/** The student's mark in every class held so far, oldest first. A class with no record counts as missed. */
export function seatsHeld(records: Pick<AttendanceRecord, 'startsAt' | 'status'>[], held: number): SeatState[] {
  const known = [...records].sort((a, b) => a.startsAt.localeCompare(b.startsAt)).map((r) => SEAT[r.status]);
  return [...known, ...Array.from({ length: Math.max(0, held - known.length) }, () => 'off' as const)];
}

/**
 * One seat for every class held so far, oldest first: filled when the student was there, half filled when late.
 * The same figures are always written beside it, so the row itself is hidden from screen readers.
 */
export function AttendanceDots({ records, held }: { records: Pick<AttendanceRecord, 'startsAt' | 'status'>[]; held: number }) {
  return (
    <div className={s.row} aria-hidden>
      {seatsHeld(records, held).map((x, i) => (
        <span key={i} data-seat={x} />
      ))}
    </div>
  );
}
