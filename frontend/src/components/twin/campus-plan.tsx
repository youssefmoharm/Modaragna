'use client';

import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/i18n/client';
import { pick } from '@/lib/pick';
import type { AreaStatus, TwinArea, TwinBuilding } from '@/lib/types';
import { AnimatedNumber } from '@/components/ui/animated-number';
import { SiteGround } from '@/components/map/site-drawing';
import { CORNERS, EDGE, placeOf, PLACES, UNNAMED, type Point, type Roof } from '@/components/map/site';
import { STATUS_FILL, STATUS_ICON } from './status';
import s from './twin.module.css';

const ORDER: AreaStatus[] = ['empty', 'normal', 'near_full', 'full', 'unavailable'];
/** How much a status matters when several areas share a floor: the worst one colours it. */
const RANK: Record<AreaStatus, number> = { empty: 0, normal: 1, unavailable: 2, near_full: 3, full: 4 };

const FLOOR = 17; // height of one storey
const LOW = 9; // height of the buildings without counted areas
const SCALE = 2;
const COS = Math.cos(Math.PI / 6);
type P = [number, number];
/** Isometric projection of the site plan: plan x runs down to the right, plan y down to the left, z straight up. */
const iso = (x: number, y: number, z = 0): P => [(x - y) * COS * SCALE, ((x + y) / 2) * SCALE - z];
const GROUND = `matrix(${COS * SCALE} ${SCALE / 2} ${-COS * SCALE} ${SCALE / 2} 0 0)`;
const pts = (...p: P[]) => p.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
const ring = (o: readonly Point[], z: number) => `M${pts(...o.map(([x, y]) => iso(x, y, z)))}Z`;
const middle = (o: readonly Point[]): Point => [o.reduce((n, p) => n + p[0], 0) / o.length, o.reduce((n, p) => n + p[1], 0) / o.length];
const depth = (o: readonly Point[]) => { const [x, y] = middle(o); return x + y; };
const spanOf = (r: Roof) => { const xs = r.outline.map((p) => p[0]); const ys = r.outline.map((p) => p[1]); return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)); };
const farFirst = (a: Roof, b: Roof) => depth(a.outline) - depth(b.outline);

/** The walls of an outline that face the viewer. `right` marks those on the shaded side. */
function facing(o: readonly Point[]) {
  const area = o.reduce((n, [x, y], i) => { const [u, v] = o[(i + 1) % o.length]!; return n + x * v - u * y; }, 0);
  return o.flatMap((a, i) => {
    const b = o[(i + 1) % o.length]!;
    const nx = (b[1] - a[1]) * Math.sign(area);
    const ny = (a[0] - b[0]) * Math.sign(area);
    return nx + ny > 0.01 ? [{ a, b, right: nx > ny }] : [];
  });
}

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

/** One block of a building on its outline from the site plan. Lit windows show how full each floor is; the wall colour shows its status. */
function Block({ roof, floors }: { roof: Roof; floors: Floor[] }) {
  const sides = facing(roof.outline);
  const bays = sides.map(({ a, b }) => Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5)));
  const total = bays.reduce((n, x) => n + x, 0);
  const h = floors.length * FLOOR;
  return (
    <g>
      {floors.map((floor) => {
        const z = floor.level * FLOOR;
        const lit = Math.round(floor.ratio * total);
        let n = 0;
        return sides.map(({ a, b, right }, k) => {
          const face = pts(iso(...a, z), iso(...b, z), iso(...b, z + FLOOR), iso(...a, z + FLOOR));
          const at = (t: number, dz: number) => iso(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, z + dz);
          return (
            <g key={`${floor.level}-${k}`}>
              <polygon points={face} style={{ fill: floor.status ? STATUS_FILL[floor.status] : 'var(--occ-empty)' }} className={s.wall} />
              {right ? <polygon points={face} className={s.shade} /> : null}
              {Array.from({ length: bays[k]! }, (_, i) => {
                const t0 = (i + 0.22) / bays[k]!;
                const t1 = (i + 0.78) / bays[k]!;
                return <polygon key={i} points={pts(at(t0, 4.5), at(t1, 4.5), at(t1, 12.5), at(t0, 12.5))} className={n++ < lit ? s.windowLit : s.window} />;
              })}
            </g>
          );
        });
      })}
      {roof.courts.map((c, i) => <path key={i} d={ring(c, h)} className={s.well} />)}
      <path d={[roof.outline, ...roof.courts].map((o) => ring(o, h)).join('')} fillRule="evenodd" className={s.roof} />
    </g>
  );
}

/** A building on the plan that has no counted areas: only its shape, so nothing about it is implied. */
function Quiet({ roof }: { roof: Roof }) {
  return (
    <g className={s.quiet}>
      {facing(roof.outline).map(({ a, b }, i) => <polygon key={i} points={pts(iso(...a), iso(...b), iso(...b, LOW), iso(...a, LOW))} className={s.quietWall} />)}
      <path d={[roof.outline, ...roof.courts].map((o) => ring(o, LOW)).join('')} fillRule="evenodd" className={s.quietRoof} />
    </g>
  );
}

const PIN = { w: 158, h: 44, gap: 10 };

/**
 * The campus as a model of its site plan. Buildings with counted areas rise one storey per floor,
 * coloured by what the cameras count there now; the others stand low and plain.
 */
export function CampusPlan({ buildings, areas, selected, onSelect }: { buildings: TwinBuilding[]; areas: TwinArea[]; selected: string | null; onSelect: (id: string) => void }) {
  const { m, locale } = useI18n();
  const wrap = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setCompact(e.contentRect.width < 560));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (!buildings.length) return null;

  const live = buildings.flatMap((b) => {
    const place = placeOf(b.code);
    if (!place) return [];
    const mine = place.parts?.[b.code];
    const roofs = (mine ? mine.map((i) => place.roofs[i]!) : [...place.roofs]).sort(farFirst);
    const floors = floorsOf(areas.filter((a) => a.buildingId === b.id));
    const main = roofs.reduce((x, r) => (spanOf(r) > spanOf(x) ? r : x));
    return [{ b, roofs, floors, top: iso(...middle(main.outline), floors.length * FLOOR) }];
  });
  const used = new Set(live.flatMap((l) => l.roofs));
  const block: Roof = { outline: UNNAMED.block.split(' ').map((p) => p.split(',').map(Number) as unknown as Point), courts: [] };
  const drawn = [
    ...[...PLACES.flatMap((p) => p.roofs), block].filter((r) => !used.has(r)).map((r) => ({ at: depth(r.outline), roof: r, live: null as (typeof live)[number] | null })),
    ...live.flatMap((l) => l.roofs.map((r) => ({ at: depth(r.outline), roof: r, live: l }))),
  ].sort((a, b) => a.at - b.at);

  const ground = CORNERS.map(([x, y]) => iso(x, y));
  const left = Math.min(...ground.map((p) => p[0])) - 24;
  const right = Math.max(...ground.map((p) => p[0])) + 24;
  const bottom = Math.max(...ground.map((p) => p[1])) + 26;
  // The labels stand in rows above the model, in the order of the buildings below them, so they never cover one another.
  const k = compact ? 1.85 : 1.08;
  const perRow = Math.max(1, Math.floor((right - left + PIN.gap) / (PIN.w * k + PIN.gap)));
  const rows = Math.ceil(live.length / perRow);
  const labelTop = Math.min(...ground.map((p) => p[1]), ...live.map((l) => l.top[1])) - 34;
  const top = labelTop - rows * (PIN.h * k + PIN.gap);
  const pins = [...live].sort((a, b) => a.top[0] - b.top[0]).map((l, i) => {
    const row = Math.floor(i / perRow);
    const inRow = Math.min(perRow, live.length - row * perRow);
    const step = (right - left) / inRow;
    return { ...l, x: left + step * ((i % perRow) + 0.5), y: top + row * (PIN.h * k + PIN.gap) };
  });

  return (
    <div className={s.planWrap} ref={wrap}>
      <svg viewBox={`${left} ${top} ${right - left} ${bottom - top}`} className={s.plan} role="group" aria-label={m.twin.plan} direction="ltr">
        <defs>
          <pattern id="hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="9" height="9" fill="var(--occ-unavailable)" />
            <line x1="0" y1="0" x2="0" y2="9" stroke="var(--on-brand-2)" strokeWidth="3" />
          </pattern>
        </defs>
        <g transform={`translate(0 14) ${GROUND}`} className={s.slabEdge}>
          <path d={EDGE} />
        </g>
        <g transform={GROUND} className={s.site}>
          <SiteGround flat />
        </g>
        {drawn.map((x, i) =>
          x.live ? (
            <g key={i} className={s.building} data-selected={selected === x.live.b.id} onClick={() => onSelect(x.live!.b.id)}>
              <path d={ring(x.roof.outline, 0) + ring(x.roof.outline, x.live.floors.length * FLOOR)} className={s.outline} />
              <Block roof={x.roof} floors={x.live.floors} />
            </g>
          ) : (
            <Quiet key={i} roof={x.roof} />
          ),
        )}
        {pins.map(({ b, x, y, top: [tx, ty] }) => {
          const Icon = STATUS_ICON[b.status];
          const isSel = selected === b.id;
          const label = `${pick(locale, b.name, b.nameAr)}: ${m.status[b.status]}${b.percent !== null ? `, ${b.percent}%` : ''}${b.prediction ? `. ${m.twin.forecast} ${b.prediction.percent}%${b.prediction.lowConfidence ? `, ${m.status.lowConfidence}` : ''}` : ''}`;
          return (
            <g
              key={b.id}
              className={s.pin}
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
              <polyline points={pts([x, y + PIN.h * k], [x, labelTop + 6], [tx, ty])} />
              <circle cx={tx} cy={ty} r={compact ? 7 : 4.5} />
              <g transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${k}) translate(${-PIN.w / 2} 0)`}>
                <rect width={PIN.w} height={PIN.h} rx={10} />
                <g transform="translate(11 11)">
                  <Icon size={22} aria-hidden />
                </g>
                <text x={41} y={29} className={s.code}>
                  {b.code}
                </text>
                <text x={147} y={30} textAnchor="end" className={s.pct}>
                  <AnimatedNumber value={b.percent} suffix="%" />
                </text>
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
