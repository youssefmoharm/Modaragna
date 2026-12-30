import type { AttendanceRecord } from '@/lib/types';
import s from './dots.module.css';

/** Whether the student was there, for every class held so far, oldest first. A class with no record counts as missed. */
export function seatsHeld(records: AttendanceRecord[], held: number): boolean[] {
  const known = [...records].sort((a, b) => a.startsAt.localeCompare(b.startsAt)).map((r) => r.status === 'present');
  return [...known, ...Array.from({ length: Math.max(0, held - known.length) }, () => false)];
}

/**
 * One seat for every class held so far, oldest first: filled when the student was there.
 * The same figure is always written beside it, so the row itself is hidden from screen readers.
 */
export function AttendanceDots({ records, held }: { records: AttendanceRecord[]; held: number }) {
  const seats = seatsHeld(records, held);
  return (
    <div className={s.row} aria-hidden>
      {seats.map((here, i) => (
        <span key={i} data-here={here} />
      ))}
    </div>
  );
}
