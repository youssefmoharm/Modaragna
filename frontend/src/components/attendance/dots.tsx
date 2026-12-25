import type { AttendanceRecord } from '@/lib/types';
import s from './dots.module.css';

/**
 * One seat for every class held so far, oldest first: filled when the student was there.
 * The same figure is always written beside it, so the row itself is hidden from screen readers.
 */
export function AttendanceDots({ records, held }: { records: AttendanceRecord[]; held: number }) {
  const known = [...records].sort((a, b) => a.startsAt.localeCompare(b.startsAt)).map((r) => r.status === 'present');
  // A class with no record for this student counts as missed.
  const seats = [...known, ...Array.from({ length: Math.max(0, held - known.length) }, () => false)];
  return (
    <div className={s.row} aria-hidden>
      {seats.map((here, i) => (
        <span key={i} data-here={here} />
      ))}
    </div>
  );
}
