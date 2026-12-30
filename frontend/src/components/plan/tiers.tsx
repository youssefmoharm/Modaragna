import { hallRows, seatsOf } from './seats';

/** One seat per enrolled student, lit from the left for everyone who is present. */
export function SeatMap({ present, total, label, className }: { present: number; total: number; label: string; className?: string }) {
  if (total < 1) return null;
  const rows = hallRows(total, 62, 27);
  const seats = seatsOf(rows, 21).flat().sort((a, b) => a.angle - b.angle || a.row - b.row);
  const R = rows[rows.length - 1]!.r + 16;
  return (
    <svg className={className} viewBox={`${-R} ${-R} ${2 * R} ${R + 10}`} role="img" aria-label={label} direction="ltr">
      <path d="M-34 6a34 34 0 0 1 68 0Z" fill="var(--sky)" opacity={0.35} />
      {seats.map((p, i) => (
        <path key={i} d={p.d} fill={i < present ? 'var(--sky)' : 'transparent'} stroke={i < present ? 'var(--sky)' : 'var(--on-brand-2)'} strokeOpacity={i < present ? 1 : 0.55} strokeWidth={i < present ? 4 : 1.5} strokeLinejoin="round" />
      ))}
    </svg>
  );
}
