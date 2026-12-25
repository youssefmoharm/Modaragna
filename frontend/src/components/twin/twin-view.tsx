'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n/client';
import { Lightbulb, TriangleAlert } from 'lucide-react';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { TwinArea, TwinBuilding } from '@/lib/types';
import { ButtonLink, ui } from '@/components/ui';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { CampusPlan } from './campus-plan';
import { StatusTag } from './status';
import s from './twin.module.css';

export function TwinView({ buildings, areas, initial, generatedAt, children }: { buildings: TwinBuilding[]; areas: TwinArea[]; initial: string | null; generatedAt: string; children?: ReactNode }) {
  const { m, f, locale } = useI18n();
  const [sel, setSel] = useState<string | null>(initial ?? buildings[0]?.id ?? null);
  const b = buildings.find((x) => x.id === sel);
  const bAreas = areas.filter((a) => a.buildingId === sel).sort((x, y) => y.floor - x.floor || x.name.localeCompare(y.name));
  return (
    <section className={s.layout} aria-label={m.twin.plan}>
      <div className={s.stage}>
        {children}
        <CampusPlan buildings={buildings} areas={areas} selected={sel} onSelect={setSel} />
      </div>
      <div className={s.side}>
        <div className={s.picker} role="group" aria-label={m.model.list}>
          {buildings.map((x) => (
            <button key={x.id} type="button" aria-pressed={x.id === sel} onClick={() => setSel(x.id)} title={pick(locale, x.name, x.nameAr)}>
              {x.code}
            </button>
          ))}
        </div>
        {!b ? (
          <p className={ui.hint}>{m.twin.selectHint}</p>
        ) : (
          <>
            <div className={s.sideHead}>
              <h2>{pick(locale, b.name, b.nameAr)}</h2>
              <StatusTag status={b.status} />
              <p>
                <strong>
                  <AnimatedNumber value={b.count} />
                </strong>{' '}
                {fill(m.twin.ofCapacity, { capacity: b.capacity })}
              </p>
              {b.prediction ? (
                <p className={ui.hint}>
                  {m.twin.forecast}: {b.prediction.predicted} ({b.prediction.percent}%){b.prediction.lowConfidence ? ` · ${m.status.lowConfidence}` : ''}
                </p>
              ) : null}
            </div>
            <ul className={s.areas} aria-live="polite">
              {bAreas.map((a) => {
                const ratio = a.count === null ? 0 : Math.min(1, a.count / a.capacity);
                return (
                  <li key={a.areaId} data-status={a.status}>
                    <div className={s.areaName}>
                      <strong>{pick(locale, a.name, a.nameAr)}</strong>
                      <span>
                        {fill(m.twin.floor, { n: a.floor })}
                        {a.unavailableReason ? ` · ${(m.twin as Record<string, string>)[`reason_${a.unavailableReason}`] ?? a.unavailableReason}` : ''}
                      </span>
                    </div>
                    <div className={s.areaCount}>
                      <strong>
                        <AnimatedNumber value={a.count} />
                      </strong>{' '}
                      / {a.capacity}
                    </div>
                    <div className={s.areaMeter} aria-hidden>
                      <div style={{ width: `${ratio * 100}%` }} />
                    </div>
                    {a.status !== 'normal' && a.status !== 'empty' ? <StatusTag status={a.status} /> : null}
                    {a.prediction ? (
                      <span className={s.areaNext}>
                        {m.twin.forecast}: {a.prediction.predicted}
                        {a.prediction.lowConfidence ? ` (${m.status.lowConfidence})` : ''}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <div className={s.sideFoot}>
              {b.overcrowdedAreas > 0 ? (
                <span className={s.flag}>
                  <TriangleAlert size={16} aria-hidden />
                  {fill(m.twin.overcrowded, { n: b.overcrowdedAreas })}
                </span>
              ) : null}
              {b.openRecommendations.length > 0 ? (
                <Link href="/energy" className={s.flag}>
                  <Lightbulb size={16} aria-hidden />
                  {fill(m.twin.recommendations, { n: b.openRecommendations.length })}
                </Link>
              ) : null}
              <ButtonLink href={`/twin/${b.id}`} variant="primary">
                {m.twin.viewBuilding}
              </ButtonLink>
              <span className={ui.hint}>{fill(m.twin.refreshed, { time: f.time(generatedAt) })}</span>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
