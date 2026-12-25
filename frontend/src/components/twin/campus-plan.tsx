'use client';

import { useI18n } from '@/i18n/client';
import { pick } from '@/lib/pick';
import type { AreaStatus, TwinArea, TwinBuilding } from '@/lib/types';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { STATUS_FILL, STATUS_ICON } from './status';
import s from './twin.module.css';

const ORDER: AreaStatus[] = ['empty', 'normal', 'near_full', 'full', 'unavailable'];
/** How much a status matters when several areas share a floor: the worst one colours it. */
const RANK: Record<AreaStatus, number> = { empty: 0, normal: 1, unavailable: 2, near_full: 3, full: 4 };

const FLOOR = 40; // height of one storey
const COS = Math.cos(Math.PI / 6);
type P = [number, number];
/** Isometric projection: plan x runs down to the right, plan y down to the left, z straight up. */
const iso = (x: number, y: number, z = 0): P => [(x - y) * COS, (x + y) / 2 - z];
const pts = (...p: P[]) => p.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

type Floor = { level: number; status: AreaStatus | null; ratio: number };

/** One entry per storey up to the highest one with a counted area. Storeys without one have no status. */
function floorsOf(areas: TwinArea[]): Floor[] {
  const top = Math.max(1, ...areas.map((a) => a.floor));
  return Array.from({ length: top + 1 }, (_, level) => {
    const on = areas.filter((a) => a.floor === level);
    const counted = on.filter((a) => a.count !== null);
    const capacity = counted.reduce((n, a) => n + a.capacity, 0);
    const worst = on.reduce<AreaStatus | null>((w, a) => (w === null || RANK[a.status] > RANK[w] ? a.status : w), null);
    return { level, status: worst, ratio: capacity ? Math.min(1, counted.reduce((n, a) => n + (a.count ?? 0), 0) / capacity) : 0 };
  });
}

/** A storey's two visible walls. Lit windows show how full the floor is; the wall colour shows its status. */
function Storey({ b, floor }: { b: TwinBuilding; floor: Floor }) {
  const z = floor.level * FLOOR;
  const x1 = b.planX + b.planW;
  const y1 = b.planY + b.planH;
  const nLeft = Math.max(3, Math.round(b.planW / 34));
  const nRight = Math.max(3, Math.round(b.planH / 34));
  const lit = Math.round(floor.ratio * (nLeft + nRight));
  const color = floor.status ? STATUS_FILL[floor.status] : 'var(--occ-empty)';
  const win = (i: number) => {
    const left = i < nLeft;
    const n = left ? nLeft : nRight;
    const k = left ? i : i - nLeft;
    const at = (t: number, dz: number) => (left ? iso(b.planX + b.planW * t, y1, z + dz) : iso(x1, y1 - b.planH * t, z + dz));
    const t0 = (k + 0.24) / n;
    const t1 = (k + 0.76) / n;
    return <polygon key={i} points={pts(at(t0, 11), at(t1, 11), at(t1, 28), at(t0, 28))} className={i < lit ? s.windowLit : s.window} />;
  };
  const wallLeft = pts(iso(b.planX, y1, z), iso(x1, y1, z), iso(x1, y1, z + FLOOR), iso(b.planX, y1, z + FLOOR));
  const wallRight = pts(iso(x1, y1, z), iso(x1, b.planY, z), iso(x1, b.planY, z + FLOOR), iso(x1, y1, z + FLOOR));
  return (
    <g>
      <polygon points={wallLeft} style={{ fill: color }} className={s.wall} />
      <polygon points={wallRight} style={{ fill: color }} className={s.wall} />
      <polygon points={wallRight} className={s.shade} />
      {Array.from({ length: nLeft + nRight }, (_, i) => win(i))}
    </g>
  );
}

/**
 * The campus as a model: each building stands on its real footprint with one storey per floor,
 * coloured by what the cameras count there now.
 */
export function CampusPlan({ buildings, areas, selected, onSelect }: { buildings: TwinBuilding[]; areas: TwinArea[]; selected: string | null; onSelect: (id: string) => void }) {
  const { m, locale } = useI18n();
  if (!buildings.length) return null;
  const pad = 70;
  const x0 = Math.min(...buildings.map((b) => b.planX)) - pad;
  const y0 = Math.min(...buildings.map((b) => b.planY)) - pad;
  const x1 = Math.max(...buildings.map((b) => b.planX + b.planW)) + pad;
  const y1 = Math.max(...buildings.map((b) => b.planY + b.planH)) + pad;
  const floors = new Map(buildings.map((b) => [b.id, floorsOf(areas.filter((a) => a.buildingId === b.id))]));
  const height = (b: TwinBuilding) => floors.get(b.id)!.length * FLOOR;

  const left = iso(x0, y1)[0];
  const right = iso(x1, y0)[0];
  const top = Math.min(iso(x0, y0)[1], ...buildings.map((b) => iso(b.planX, b.planY, height(b))[1] - 60));
  const bottom = iso(x1, y1)[1] + 26;

  const grid = [];
  for (let x = Math.ceil(x0 / 50) * 50; x < x1; x += 50) grid.push(<polyline key={`x${x}`} points={pts(iso(x, y0), iso(x, y1))} />);
  for (let y = Math.ceil(y0 / 50) * 50; y < y1; y += 50) grid.push(<polyline key={`y${y}`} points={pts(iso(x0, y), iso(x1, y))} />);
  // Far buildings first, so nearer ones stand in front.
  const order = [...buildings].sort((a, b) => a.planX + a.planY + (a.planW + a.planH) / 2 - (b.planX + b.planY + (b.planW + b.planH) / 2));

  return (
    <div className={s.planWrap}>
      <svg viewBox={`${left} ${top} ${right - left} ${bottom - top}`} className={s.plan} role="group" aria-label={m.twin.plan} direction="ltr">
        <defs>
          <pattern id="hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="9" height="9" fill="var(--occ-unavailable)" />
            <line x1="0" y1="0" x2="0" y2="9" stroke="var(--on-brand-2)" strokeWidth="3" />
          </pattern>
        </defs>
        <polygon points={pts(iso(x0, y1), iso(x1, y1), iso(x1, y0), [iso(x1, y0)[0], iso(x1, y0)[1] + 16], [iso(x1, y1)[0], iso(x1, y1)[1] + 16], [iso(x0, y1)[0], iso(x0, y1)[1] + 16])} className={s.slabEdge} />
        <polygon points={pts(iso(x0, y0), iso(x1, y0), iso(x1, y1), iso(x0, y1))} className={s.slab} />
        <g className={s.gridLines}>{grid}</g>
        {order.map((b) => {
          const Icon = STATUS_ICON[b.status];
          const fl = floors.get(b.id)!;
          const h = height(b);
          const isSel = selected === b.id;
          const bx = b.planX + b.planW;
          const by = b.planY + b.planH;
          const label = `${pick(locale, b.name, b.nameAr)}: ${m.status[b.status]}${b.percent !== null ? `, ${b.percent}%` : ''}${b.prediction ? `. ${m.twin.forecast} ${b.prediction.percent}%${b.prediction.lowConfidence ? `, ${m.status.lowConfidence}` : ''}` : ''}`;
          const [cx, cy] = iso(b.planX + b.planW / 2, b.planY + b.planH / 2, h);
          const roof = pts(iso(b.planX, b.planY, h), iso(bx, b.planY, h), iso(bx, by, h), iso(b.planX, by, h));
          return (
            <g
              key={b.id}
              className={s.building}
              data-selected={isSel}
              role="button"
              tabIndex={0}
              aria-pressed={isSel}
              aria-label={label}
              onClick={() => onSelect(b.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(b.id);
                }
              }}
            >
              <polygon points={pts(iso(b.planX, b.planY), iso(bx + 46, b.planY), iso(bx + 46, by), iso(bx, by), iso(b.planX, by))} className={s.cast} />
              {fl.map((x) => (
                <Storey key={x.level} b={b} floor={x} />
              ))}
              <polygon points={roof} className={s.roof} />
              <polygon points={pts(iso(b.planX + 12, b.planY + 12, h), iso(bx - 12, b.planY + 12, h), iso(bx - 12, by - 12, h), iso(b.planX + 12, by - 12, h))} className={s.roofInner} />
              <polygon points={pts(iso(b.planX, b.planY, h), iso(bx, b.planY, h), iso(bx, b.planY), iso(bx, by), iso(b.planX, by), iso(b.planX, by, h))} className={s.outline} />
              <g transform={`translate(${cx.toFixed(1)}, ${cy.toFixed(1)})`}>
                <g className={s.pin}>
                <line x1={0} y1={0} x2={0} y2={-26} />
                <circle cx={0} cy={0} r={4} />
                <rect x={-79} y={-68} width={158} height={44} rx={10} />
                <g transform="translate(-68, -57)">
                  <Icon size={22} aria-hidden />
                </g>
                <text x={-38} y={-39} className={s.code}>
                  {b.code}
                </text>
                <text x={68} y={-38} textAnchor="end" className={s.pct}>
                  <AnimatedNumber value={b.percent} suffix="%" />
                </text>
                </g>
              </g>
            </g>
          );
        })}
      </svg>
      <div className={s.legendRow}>
        <ul className={s.legend} aria-label={m.twin.legend}>
          {ORDER.map((st) => {
            const Icon = STATUS_ICON[st];
            return (
              <li key={st}>
                <svg width="16" height="16" aria-hidden>
                  <rect width="16" height="16" rx="4" fill={STATUS_FILL[st]} />
                </svg>
                <Icon size={15} aria-hidden />
                {m.status[st]}
              </li>
            );
          })}
        </ul>
        <p className={s.legendNote}>{m.model.lead}</p>
      </div>
    </div>
  );
}
