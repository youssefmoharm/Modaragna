'use client';

import { useId, useState } from 'react';
import { useI18n } from '@/i18n/client';
import s from './chart.module.css';

export type Slice = { key: string; label: string; value: number; color: string };

/** Shares of one whole. The legend carries every name, count and share, so colour is never the only cue. */
export function Donut({ data, ariaLabel, centre, centreLabel, size = 148 }: { data: Slice[]; ariaLabel: string; centre: string; centreLabel: string; size?: number }) {
  const { m, f } = useI18n();
  const titleId = useId();
  const [hover, setHover] = useState<string | null>(null);
  const total = data.reduce((n, d) => n + d.value, 0);
  if (!total) return <div className={s.empty}>{m.common.notAvailable}</div>;
  const R = 50;
  const C = 2 * Math.PI * R;
  const shown = data.filter((d) => d.value > 0);
  const gap = shown.length > 1 ? 2.5 : 0;
  let at = 0;
  return (
    <div className={s.donut}>
      <div className={s.donutRing} style={{ width: size, height: size }}>
        <svg viewBox="0 0 120 120" role="img" aria-labelledby={titleId}>
          <title id={titleId}>{`${ariaLabel}. ${data.map((d) => `${d.label}: ${f.number(d.value)}`).join(', ')}`}</title>
          <g transform="rotate(-90 60 60)">
            {shown.map((d) => {
              const len = (d.value / total) * C;
              const dash = `${Math.max(0.5, len - gap)} ${C}`;
              const el = (
                <circle
                  key={d.key}
                  cx="60"
                  cy="60"
                  r={R}
                  fill="none"
                  stroke={d.color}
                  strokeWidth={hover === d.key ? 17 : 14}
                  strokeDasharray={dash}
                  strokeDashoffset={-at}
                  opacity={hover && hover !== d.key ? 0.45 : 1}
                  className={s.arc}
                  onPointerEnter={() => setHover(d.key)}
                  onPointerLeave={() => setHover(null)}
                />
              );
              at += len;
              return el;
            })}
          </g>
        </svg>
        <div className={s.donutCentre} aria-hidden>
          <strong>{centre}</strong>
          <span>{centreLabel}</span>
        </div>
      </div>
      <ul className={s.donutLegend}>
        {data.map((d) => (
          <li key={d.key} onPointerEnter={() => setHover(d.key)} onPointerLeave={() => setHover(null)}>
            <span className={s.dot} style={{ background: d.color }} aria-hidden />
            <span>{d.label}</span>
            <strong>{f.number(d.value)}</strong>
            <span className={s.share}>{f.percent(d.value / total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
