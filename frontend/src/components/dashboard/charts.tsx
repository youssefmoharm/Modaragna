'use client';

import { useI18n } from '@/i18n/client';
import { BarChart } from '@/components/charts/bar-chart';

/** Daily counts as single-series bars (one measure per chart, one axis). */
export function DailyBars({ data, label, valueLabel, color }: { data: { date: string; value: number }[]; label: string; valueLabel: string; color?: string }) {
  const { f } = useI18n();
  return (
    <BarChart
      ariaLabel={label}
      valueLabel={valueLabel}
      color={color}
      height={180}
      data={data.map((d) => ({ label: f.dateShort(`${d.date}T12:00:00Z`), v: d.value }))}
      formatY={(v) => f.number(Math.round(v))}
    />
  );
}

export function BuildingBars({ data, label, categoryLabel }: { data: { code: string; timePercent: number | null }[]; label: string; categoryLabel: string }) {
  const { f } = useI18n();
  return (
    <BarChart
      ariaLabel={label}
      valueLabel="%"
      categoryLabel={categoryLabel}
      height={180}
      data={data.map((b) => ({ label: b.code, v: b.timePercent }))}
      formatY={(v) => `${f.number(v)}%`}
    />
  );
}
