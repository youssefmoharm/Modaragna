import type { ReactNode } from 'react';
import { Figure, Progress } from '@/components/ui';
import s from './chart.module.css';

export type RankRow = { key: string; label: ReactNode; sub?: ReactNode; percent: number | null; value: ReactNode; tone?: 'ok' | 'warn' | 'bad'; color?: string };

/** Named things compared on one 0 to 100% scale, with the value written beside each bar. */
export function RankBars({ rows }: { rows: RankRow[] }) {
  return (
    <ul className={s.rank}>
      {rows.map((r) => (
        <li key={r.key}>
          <span className={s.rankLabel}>
            <bdi>{r.label}</bdi>
            {r.sub ? <small><bdi>{r.sub}</bdi></small> : null}
          </span>
          <strong>
            <Figure>{r.value}</Figure>
          </strong>
          <Progress percent={r.percent ?? 0} tone={r.tone} color={r.color} />
        </li>
      ))}
    </ul>
  );
}
