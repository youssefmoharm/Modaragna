/**
 * The lecture hall seen from above: curved rows of seats facing the stage. "Modaragna" means
 * "our lecture hall", so this is the product's own picture. On the sign-in page it is only a
 * drawing; on an attendance sheet every seat is one enrolled student.
 */
type Seat = { x: number; y: number; a: number };

/** Seats on concentric arcs around (cx, cy), in rows from the stage outwards. Angles in degrees, 270 is straight up. */
function arcs(cx: number, cy: number, rows: { r: number; n: number }[], from: number, to: number, aisles: number[] = []): Seat[][] {
  return rows.map(({ r, n }) =>
    Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 0.5)) / n)
      .filter((deg) => !aisles.some((x) => (Math.abs(deg - x) * Math.PI * r) / 180 < 24))
      .map((deg) => ({
        x: Math.round((cx + r * Math.cos((deg * Math.PI) / 180)) * 10) / 10,
        y: Math.round((cy + r * Math.sin((deg * Math.PI) / 180)) * 10) / 10,
        a: Math.round((deg + 90) * 10) / 10,
      })),
  );
}

/** Full-bleed drawing for the sign-in page. Decorative, and shows no data. */
export function HallDrawing({ className }: { className?: string }) {
  const rows = Array.from({ length: 11 }, (_, i) => ({ r: 190 + i * 66, n: Math.round(((190 + i * 66) * Math.PI * 1.1) / 47) }));
  const seats = arcs(400, 900, rows, 171, 369, [237, 303]);
  const tone = (row: number, i: number) => {
    const k = (row * 37 + i * 53 + row * i * 7) % 23;
    return k < 2 ? '#ffffff' : k < 7 ? '#a9cdf3' : k < 12 ? '#3f74bd' : '#143c78';
  };
  return (
    <svg className={className} viewBox="0 0 800 900" preserveAspectRatio="xMidYMax slice" aria-hidden focusable="false" direction="ltr">
      {rows.map(({ r }) => (
        <circle key={r} cx={400} cy={900} r={r + 24} fill="none" stroke="#0e3368" strokeWidth={2} />
      ))}
      {seats.flatMap((row, ri) =>
        row.map((p, i) => <path key={`${ri}-${i}`} d="M-16 9V-3a11 11 0 0 1 11-11H5A11 11 0 0 1 16-3V9a4 4 0 0 1-4 4h-24a4 4 0 0 1-4-4Z" transform={`translate(${p.x} ${p.y}) rotate(${p.a})`} fill={tone(ri, i)} />),
      )}
      <circle cx={400} cy={900} r={118} fill="#a9cdf3" />
      <circle cx={400} cy={900} r={78} fill="#ffffff" />
    </svg>
  );
}

/** One seat per enrolled student, filled from the front row for everyone who is present. */
export function SeatMap({ present, total, label, className }: { present: number; total: number; label: string; className?: string }) {
  if (total < 1) return null;
  // Add rows until the hall is big enough, then share the seats out by the length of each row.
  let count = 2;
  const radii = (k: number) => Array.from({ length: k }, (_, i) => 62 + i * 27);
  while (radii(count).reduce((a, r) => a + Math.floor((r * Math.PI * 0.95) / 24), 0) < total) count++;
  const rs = radii(count);
  const sum = rs.reduce((a, r) => a + r, 0);
  let left = total;
  const rows = rs.map((r, i) => {
    const n = i === rs.length - 1 ? left : Math.min(left, Math.round((total * r) / sum));
    left -= n;
    return { r, n };
  });
  const seats = arcs(0, 0, rows, 185, 355).flat();
  const R = rs[rs.length - 1]! + 16;
  return (
    <svg className={className} viewBox={`${-R} ${-R} ${2 * R} ${R + 10}`} role="img" aria-label={label} direction="ltr">
      <path d="M-34 6a34 34 0 0 1 68 0Z" fill="var(--sky)" opacity={0.35} />
      {seats.map((p, i) => (
        <rect
          key={i}
          x={-8.5}
          y={-8.5}
          width={17}
          height={17}
          rx={5}
          transform={`translate(${p.x} ${p.y}) rotate(${p.a})`}
          fill={i < present ? 'var(--sky)' : 'transparent'}
          stroke={i < present ? 'var(--sky)' : 'var(--on-brand-2)'}
          strokeOpacity={i < present ? 1 : 0.55}
          strokeWidth={1.5}
        />
      ))}
    </svg>
  );
}
