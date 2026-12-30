'use client';

import { useId, useState } from 'react';
import { useI18n } from '@/i18n/client';
import { deal, hallRows, seatsOf } from '@/components/plan/seats';
import s from './chart.module.css';

export type Slice = { key: string; label: string; value: number; color: string };

const FIRST = 66;
const PITCH = 23;

/**
 * Shares of one whole as a hall of seats: one seat for each thing counted, seated in blocks.
 * Above 160 things the hall has 100 seats and says so. The list carries every name, count and
 * share, so colour is never the only cue.
 */
export function HallChart({ data, ariaLabel, centre, centreLabel }: { data: Slice[]; ariaLabel: string; centre: string; centreLabel: string }) {
  const { m, f } = useI18n();
  const titleId = useId();
  const [hover, setHover] = useState<string | null>(null);
  const total = data.reduce((n, d) => n + d.value, 0);
  if (!total) return <div className={s.empty}>{m.common.notAvailable}</div>;
  const scaled = total > 160;
  const size = scaled ? 100 : total;
  const counts = scaled ? deal(data.map((d) => d.value), size) : data.map((d) => d.value);
  const rows = hallRows(size, FIRST, PITCH);
  const owners = data.flatMap((d, i) => Array.from({ length: counts[i]! }, () => d));
  const seats = seatsOf(rows, PITCH - 4)
    .flat()
    .sort((a, b) => a.angle - b.angle || a.row - b.row);
  const R = rows[rows.length - 1]!.r + PITCH / 2 + 2;
  return (
    <div className={s.hall}>
      <svg viewBox={`${-R} ${-R} ${2 * R} ${R + 4}`} role="img" aria-labelledby={titleId} direction="ltr" style={{ maxWidth: 170 + rows.length * 34 }}>
        <title id={titleId}>{`${ariaLabel}. ${data.map((d) => `${d.label}: ${f.number(d.value)}`).join(', ')}`}</title>
        {seats.map((seat, i) => {
          const d = owners[i]!;
          return <path key={i} d={seat.d} fill={d.color} stroke={d.color} strokeWidth={4} strokeLinejoin="round" opacity={hover && hover !== d.key ? 0.3 : 1} className={s.seat} onPointerEnter={() => setHover(d.key)} onPointerLeave={() => setHover(null)} />;
        })}
        <text className={s.hallFigure} y={-17} aria-hidden>
          {centre}
        </text>
        <text className={s.hallLabel} y={-1} aria-hidden>
          {centreLabel}
        </text>
      </svg>
      <ul className={s.hallLegend}>
        {data.map((d) => (
          <li key={d.key} onPointerEnter={() => setHover(d.key)} onPointerLeave={() => setHover(null)}>
            <span className={s.dot} style={{ background: d.color }} aria-hidden />
            <span>{d.label}</span>
            <strong>{f.number(d.value)}</strong>
            <span className={s.share}>{f.percent(d.value / total)}</span>
          </li>
        ))}
      </ul>
      {scaled ? <p className={s.hallNote}>{m.hall.hundred}</p> : null}
    </div>
  );
}
