'use client';

import { useI18n } from '@/i18n/client';
import { LineChart } from '@/components/charts/line-chart';

/** Attendance rate per class, one line per course, on a fixed 0 to 100% scale. */
export function AttendanceTrend({ label, series }: { label: string; series: { key: string; label: string; points: { t: number; v: number }[] }[] }) {
  const { f } = useI18n();
  return (
    <LineChart
      ariaLabel={label}
      height={220}
      yMax={100}
      series={series.filter((x) => x.points.length).slice(0, 4).map((x, i) => ({ ...x, color: `var(--series-${i + 1})` }))}
      formatX={(t) => f.dateShort(t)}
      formatY={(v) => f.percent(v / 100)}
    />
  );
}
