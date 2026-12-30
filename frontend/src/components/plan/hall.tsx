import type { CSSProperties } from 'react';
import { hallRows, seatShape, seatsOf, type Row } from './seats';
import s from './hall.module.css';

export type SeatState = 'on' | 'off' | 'warn' | 'bad';
export type Tier = { key: string; label: string; value: string; seats: SeatState[]; color?: CSSProperties };

const PITCH = 25;

/**
 * The hall on a start page. Every tier is one course, building or system, every seat is one real
 * thing in it, and the list under the drawing repeats each tier in words.
 */
export function Hall({ tiers, figure, figureLabel, label, caption }: { tiers: Tier[]; figure: string; figureLabel: string; label: string; caption: string }) {
  const filled = tiers.filter((t) => t.seats.length > 0);
  // A big hall gets a wider stage, so the figure in the middle stays readable.
  const first = filled.reduce((n, t) => n + t.seats.length, 0) > 80 ? 116 : 78;
  const k = first / 78;
  let r = first;
  const blocks = filled.map((t) => {
    // A tier with many seats runs over as many rows as it needs.
    const rows: Row[] = hallRows(t.seats.length, r, PITCH);
    r = rows[rows.length - 1]!.r + PITCH + (filled.length > 1 ? 5 : 0);
    // Seats light up from the left, across all rows of the tier, so a share reads as an angle.
    const seats = seatsOf(rows, PITCH - 5).flat().sort((a, b) => a.angle - b.angle || a.row - b.row);
    return { t, seats };
  });
  const R = Math.max(r - PITCH / 2, 150);
  return (
    <figure className={s.hall}>
      <svg viewBox={`${-R} ${-R} ${2 * R} ${R + 6}`} role="img" aria-label={`${label}: ${figure} ${figureLabel}. ${tiers.map((t) => `${t.label} ${t.value}`).join(', ')}`} direction="ltr">
        <g className={s.lines}>
          {Array.from({ length: 16 }, (_, i) => (
            <circle key={i} r={R + 14 + i * PITCH * 1.4} />
          ))}
        </g>
        {blocks.map(({ t, seats }, i) => (
          <g key={t.key} className={s.tier} style={{ ...t.color, animationDelay: `${i * 90}ms` }}>
            {seats.map((seat, j) => (
              <path key={j} d={seat.d} data-state={t.seats[j]} />
            ))}
          </g>
        ))}
        <text className={s.figure} y={-22 * k} style={{ fontSize: k * (figure.length > 5 ? 27 : figure.length > 3 ? 34 : 42) }}>
          {figure}
        </text>
        <text className={s.figureLabel} y={-3 * k} style={{ fontSize: 12 * k }}>
          {figureLabel}
        </text>
      </svg>
      <figcaption>
        <ul>
          {tiers.map((t) => (
            <li key={t.key} style={t.color}>
              {t.color ? <i aria-hidden /> : null}
              <span>{t.label}</span> <strong>
                <bdi dir="ltr">{t.value}</bdi>
              </strong>
            </li>
          ))}
        </ul>
        <p>{caption}</p>
      </figcaption>
    </figure>
  );
}

/** Two rows with nobody in them, for a list with nothing to show. Decorative. */
export function EmptyRow() {
  return (
    <svg viewBox="-64 -64 128 68" width={128} height={68} focusable="false">
      {seatsOf([{ r: 36, n: 6 }, { r: 54, n: 9 }], 13)
        .flat()
        .map((x, i) => (
          <path key={i} d={x.d} />
        ))}
    </svg>
  );
}

/** Rows of empty seats behind a page title. Decorative. */
export function HallRows({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 720 200" preserveAspectRatio="xMaxYMax slice" aria-hidden focusable="false">
      {Array.from({ length: 13 }, (_, i) => {
        const r = 96 + i * 34;
        const n = Math.round((r * 2 * Math.PI) / 34);
        const step = (r * 2 * Math.PI) / n;
        return <circle key={r} cx={500} cy={236} r={r} strokeDasharray={`${step - 6} 6`} opacity={i % 3 === 1 ? 0.6 : 1} />;
      })}
    </svg>
  );
}

const ROW_COUNT = 11;
const SECTION = Math.PI / 6;

/**
 * The hall on the sign-in page: one block of seats for each of the six roles, in the order of the
 * role cards. Choosing a card lights its block and names it on the stage (auth.module.css).
 */
export function SignInHall({ roles, name, className }: { roles: string[]; name: string; className?: string }) {
  return (
    <svg className={className} viewBox="-400 -600 800 600" preserveAspectRatio="xMidYMax slice" aria-hidden focusable="false" direction="ltr">
      {roles.map((role, k) => (
        <g key={role} data-block={k}>
          {Array.from({ length: ROW_COUNT }, (_, row) => {
            const r = 186 + row * 44;
            const n = Math.round((r * SECTION - 18) / 40);
            const from = Math.PI + k * SECTION + 9 / r;
            const step = (SECTION - 18 / r) / n;
            return (
              <g key={row} style={{ transitionDelay: `${row * 28}ms` }}>
                {Array.from({ length: n }, (_, i) => (
                  <path key={i} d={seatShape(r, from + i * step, from + (i + 1) * step, 34, 6)} />
                ))}
              </g>
            );
          })}
        </g>
      ))}
      <circle r={148} />
      <text data-name="none" y={-52}>
        {name}
      </text>
      {roles.map((role, k) => (
        <text key={role} data-name={k} y={-52}>
          {role}
        </text>
      ))}
    </svg>
  );
}
