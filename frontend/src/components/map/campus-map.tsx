'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Armchair, Building2, ChevronRight, Coffee, FlaskConical, Library, Maximize, Minus, Plus, Presentation, Sofa, Users } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { courseColor } from '@/lib/course-color';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { AreaStatus, TimetableSession } from '@/lib/types';
import { Button, ButtonLink, cx, Progress, SearchField, Tag, ui } from '@/components/ui';
import { StatusTag } from '@/components/twin/status';
import { sceneOf } from './scene';
import s from './map.module.css';

export type MapBuilding = { id: string; code: string; name: string; nameAr: string | null; planX: number; planY: number; planW: number; planH: number };
export type MapSpace = {
  id: string; buildingId: string; name: string; nameAr: string | null; kind: 'shared_area' | 'classroom' | 'laboratory'; areaType: string | null;
  floor: number; capacity: number; status: string; unavailableReason: string | null; restricted: boolean; equipment: { id: string; name: string; nameAr: string | null }[];
};
export type MapOccupancy = Record<string, { count: number | null; capacity: number; percent: number | null; status: AreaStatus }>;

const KINDS = ['classroom', 'laboratory', 'library', 'cafeteria', 'lounge', 'waiting_area'] as const;
type Kind = (typeof KINDS)[number];
const KIND_ICON = { classroom: Presentation, laboratory: FlaskConical, library: Library, cafeteria: Coffee, lounge: Sofa, waiting_area: Users, other: Armchair } as const;
const kindOf = (x: MapSpace): Kind | 'other' => (x.kind !== 'shared_area' ? x.kind : (KINDS as readonly string[]).includes(x.areaType ?? '') ? (x.areaType as Kind) : 'other');
const norm = (v: string) => v.toLocaleLowerCase().normalize('NFKD').replace(/[\u064b-\u065f\u0670]/g, '');
const STOREY = 13;
const MAX_ZOOM = 4;

/** An illustrated map of the campus. Buildings, floors, rooms and availability all come from the building records. */
export function CampusMap({
  buildings,
  spaces,
  sessions,
  occupancy,
  initial,
  manage,
}: {
  buildings: MapBuilding[];
  spaces: MapSpace[];
  sessions: TimetableSession[];
  /** Live counts, for the roles that may see them. */
  occupancy: MapOccupancy | null;
  initial: string | null;
  manage: boolean;
}) {
  const { m, f, locale } = useI18n();
  const t = m.campusMap;
  const [sel, setSel] = useState<string | null>(initial);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<Kind | null>(null);
  const scene = useMemo(() => sceneOf(buildings), [buildings]);

  const byBuilding = useMemo(() => new Map(buildings.map((b) => [b.id, spaces.filter((x) => x.buildingId === b.id).sort((a, c) => a.floor - c.floor || a.name.localeCompare(c.name))])), [buildings, spaces]);
  const kinds = KINDS.filter((k) => spaces.some((x) => kindOf(x) === k));
  const q = norm(query.trim());
  const roomHit = (x: MapSpace) => norm(`${x.name} ${x.nameAr ?? ''}`).includes(q);
  const buildingHit = (b: MapBuilding) => norm(`${b.code} ${b.name} ${b.nameAr ?? ''}`).includes(q);
  const matched = new Set(
    buildings.filter((b) => {
      const rooms = byBuilding.get(b.id) ?? [];
      return (!kind || rooms.some((x) => kindOf(x) === kind)) && (!q || buildingHit(b) || rooms.some(roomHit));
    }).map((b) => b.id),
  );
  const filtering = !!kind || !!q;

  /* View: a centre and a zoom over the drawing, turned into a viewBox with the frame's own shape. */
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 860, h: 560 });
  const home = { x: scene.box.x + scene.box.w / 2, y: scene.box.y + scene.box.h / 2, z: 1 };
  const [view, setView] = useState(home);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setSize({ w: Math.max(200, e.contentRect.width), h: Math.max(200, e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // At zoom 1 the whole campus fits the frame, below the search and filters where those float over it.
  const inset = size.w > 640 ? 84 : 0;
  const scale = Math.min(size.w / scene.box.w, (size.h - inset) / scene.box.h) * view.z;
  const vw = size.w / scale;
  const vh = size.h / scale;
  const vx = view.x - vw / 2;
  const vy = view.y - (size.h + inset) / 2 / scale;
  const clamp = (v: { x: number; y: number; z: number }) => ({
    z: v.z,
    x: Math.min(scene.box.x + scene.box.w, Math.max(scene.box.x, v.x)),
    y: Math.min(scene.box.y + scene.box.h, Math.max(scene.box.y, v.y)),
  });
  const zoom = (by: number) => setView((v) => (v.z * by <= 1 ? home : clamp({ ...v, z: Math.min(MAX_ZOOM, v.z * by) })));
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);

  const select = (id: string | null) => {
    setSel(id);
    const b = buildings.find((x) => x.id === id);
    if (b) setView((v) => (v.z > 1 ? { ...v, x: b.planX + b.planW / 2, y: b.planY + b.planH / 2 } : v));
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('building', id);
    else url.searchParams.delete('building');
    window.history.replaceState(null, '', url);
  };

  const floorsOf = (id: string) => Math.max(1, ...(byBuilding.get(id) ?? []).map((x) => x.floor + 1));
  const order = [...buildings].sort((a, b) => a.planY + a.planH - (b.planY + b.planH));
  const b = buildings.find((x) => x.id === sel);

  return (
    <div className={s.wrap}>
      <section className={s.layout} aria-label={t.region}>
        <div className={s.stage}>
          <div className={s.controls}>
            <div className={s.search}>
              <SearchField aria-label={t.search} placeholder={t.searchPlaceholder} value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <div className={s.chips} role="group" aria-label={t.facilities}>
              {kinds.map((k) => {
                const Icon = KIND_ICON[k];
                return (
                  <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(kind === k ? null : k)}>
                    <Icon size={15} aria-hidden />
                    {t[`kind_${k}`]}
                  </button>
                );
              })}
            </div>
          </div>
          <p className="visually-hidden" role="status">
            {filtering ? (matched.size ? fill(t.matches, { n: matched.size }) : t.noMatch) : ''}
          </p>
          <div
            ref={frame}
            className={s.frame}
            dir="ltr"
            data-zoomed={view.z > 1}
            onPointerDown={(e) => {
              if (view.z <= 1 || (e.target as Element).closest('button')) return;
              drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (d) setView((v) => clamp({ ...v, x: d.vx - (e.clientX - d.x) / scale, y: d.vy - (e.clientY - d.y) / scale }));
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          >
            <svg viewBox={`${vx} ${vy} ${vw} ${vh}`} aria-hidden className={s.svg}>
              <rect x={scene.box.x - 3000} y={scene.box.y - 3000} width={scene.box.w + 6000} height={scene.box.h + 6000} className={s.ground} />
              <rect {...ringProps(scene.ring)} className={s.lawn} />
              <rect {...ringProps(scene.ring)} className={s.road} />
              <rect {...ringProps(scene.ring)} className={s.roadLine} />
              {scene.walks.map((w, i) => (
                <line key={i} {...w} className={s.walk} />
              ))}
              {scene.walks.map((w, i) => (
                <line key={i} {...w} className={s.walkLine} />
              ))}
              {scene.trees.map((tr, i) => (
                <g key={i}>
                  <ellipse cx={tr.x + 3} cy={tr.y + tr.r * 0.8} rx={tr.r} ry={tr.r * 0.55} className={s.shadow} />
                  <circle cx={tr.x} cy={tr.y} r={tr.r} className={tr.dark ? s.tree : s.tree2} />
                  <circle cx={tr.x - tr.r * 0.25} cy={tr.y - tr.r * 0.3} r={tr.r * 0.5} className={s.treeTop} />
                </g>
              ))}
              {order.map((x) => (
                <Block key={x.id} b={x} floors={floorsOf(x.id)} selected={x.id === sel} dim={filtering && !matched.has(x.id)} onSelect={() => select(x.id)} />
              ))}
            </svg>
            {order.map((x) => {
              const left = ((x.planX + x.planW / 2 - vx) / vw) * 100;
              const top = ((x.planY - floorsOf(x.id) * STOREY + x.planH * 0.4 - vy) / vh) * 100;
              const o = occupancy?.[x.id];
              const hidden = left < 0 || left > 100 || top < 0 || top > 100;
              return (
                <button
                  key={x.id}
                  type="button"
                  className={s.pin}
                  style={{ left: `${left}%`, top: `${top}%`, visibility: hidden ? 'hidden' : undefined }}
                  aria-pressed={x.id === sel}
                  data-dim={filtering && !matched.has(x.id)}
                  onClick={() => select(x.id)}
                >
                  <Building2 size={14} aria-hidden />
                  <span dir="auto">{pick(locale, x.name, x.nameAr)}</span>
                  {o && o.percent !== null ? <small>{f.percent(o.percent / 100)}</small> : null}
                </button>
              );
            })}
            <div className={s.zoom}>
              <Button size="icon" onClick={() => zoom(1.5)} disabled={view.z >= MAX_ZOOM} aria-label={t.zoomIn} title={t.zoomIn}>
                <Plus size={17} aria-hidden />
              </Button>
              <Button size="icon" onClick={() => zoom(1 / 1.5)} disabled={view.z <= 1} aria-label={t.zoomOut} title={t.zoomOut}>
                <Minus size={17} aria-hidden />
              </Button>
              <Button size="icon" onClick={() => setView(home)} disabled={view.z <= 1} aria-label={t.reset} title={t.reset}>
                <Maximize size={16} aria-hidden />
              </Button>
            </div>
          </div>
        </div>

        <aside className={s.side} aria-live="polite">
          {b ? (
            <BuildingDetail key={b.id} b={b} rooms={byBuilding.get(b.id) ?? []} floors={floorsOf(b.id)} sessions={sessions.filter((x) => x.room.building === b.code)} occupancy={occupancy?.[b.id]} manage={manage} live={!!occupancy} highlight={q || kind ? (x) => (!kind || kindOf(x) === kind) && (!q || buildingHit(b) || roomHit(x)) : null} onBack={() => select(null)} />
          ) : (
            <>
              <h2>{t.directory}</h2>
              <p className={s.hint}>{t.pick}</p>
              {matched.size === 0 ? <p className={s.hint}>{t.noMatch}</p> : null}
              <ul className={s.results}>
                {buildings.filter((x) => matched.has(x.id)).map((x) => {
                  const rooms = byBuilding.get(x.id) ?? [];
                  const hits = filtering ? rooms.filter((r) => (!kind || kindOf(r) === kind) && (!q || roomHit(r))) : [];
                  const off = rooms.filter((r) => r.status !== 'available').length;
                  return (
                    <li key={x.id}>
                      <button type="button" onClick={() => select(x.id)}>
                        <span className={s.code}>{x.code}</span>
                        <span className={s.resultText}>
                          <strong>{pick(locale, x.name, x.nameAr)}</strong>
                          <span>{hits.length ? hits.slice(0, 3).map((r) => pick(locale, r.name, r.nameAr)).join(', ') : `${fill(t.rooms, { n: rooms.length })} · ${fill(t.floors, { n: floorsOf(x.id) })}`}</span>
                          {off ? <span className={s.off}>{fill(t.someUnavailable, { n: off })}</span> : null}
                        </span>
                        <ChevronRight size={16} aria-hidden className="flip-rtl" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </aside>
      </section>
      <p className={s.hint}>{t.note}</p>
    </div>
  );
}

const ringProps = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x, y: r.y, width: r.w, height: r.h, rx: 46 });

/** One building: a roof, a front wall with a row of windows for each floor, and its shadow. */
function Block({ b, floors, selected, dim, onSelect }: { b: MapBuilding; floors: number; selected: boolean; dim: boolean; onSelect: () => void }) {
  const h = floors * STOREY;
  const { planX: x, planY: y, planW: w, planH: d } = b;
  const n = Math.max(3, Math.floor(w / 20));
  const step = w / n;
  return (
    <g className={s.block} data-selected={selected} data-dim={dim} onClick={onSelect}>
      <rect x={x - 16} y={y - h - 14} width={w + 32} height={d + h + 32} rx={18} className={s.halo} />
      <polygon points={`${x + w},${y - h + 10} ${x + w + 20},${y + 6} ${x + w + 20},${y + d + 8} ${x + 14},${y + d + 8} ${x},${y + d}`} className={s.shadow} />
      <rect x={x} y={y + d - h} width={w} height={h} className={s.wall} />
      {Array.from({ length: floors }, (_, fl) =>
        Array.from({ length: n }, (_, i) =>
          // The entrance takes the middle of the ground floor.
          fl === 0 && i === Math.floor(n / 2) ? (
            <rect key={`${fl}-${i}`} x={x + step * i + step * 0.15} y={y + d - STOREY + 2} width={step * 0.7} height={STOREY - 2} className={s.door} />
          ) : (
            <rect key={`${fl}-${i}`} x={x + step * i + step * 0.25} y={y + d - STOREY * (fl + 1) + 4} width={step * 0.5} height={6} className={s.window} />
          ),
        ),
      )}
      <rect x={x} y={y - h} width={w} height={d} className={s.roof} />
      <rect x={x + 9} y={y - h + 9} width={w - 18} height={d - 18} className={s.roofIn} />
      <rect x={x + w * 0.68} y={y - h + d * 0.2} width={w * 0.16} height={d * 0.14} className={s.unit} />
      <rect x={x + w * 0.16} y={y - h + d * 0.68} width={w * 0.12} height={d * 0.14} className={s.unit} />
      <rect x={x} y={y - h} width={w} height={d + h} className={s.edge} />
    </g>
  );
}

function BuildingDetail({
  b, rooms, floors, sessions, occupancy, manage, live, highlight, onBack,
}: {
  b: MapBuilding; rooms: MapSpace[]; floors: number; sessions: TimetableSession[]; occupancy?: MapOccupancy[string]; manage: boolean; live: boolean;
  highlight: ((x: MapSpace) => boolean) | null; onBack: () => void;
}) {
  const { m, f, locale } = useI18n();
  const t = m.campusMap;
  const levels = [...new Set(rooms.map((x) => x.floor))].sort((a, c) => a - c);
  const off = rooms.filter((x) => x.status !== 'available').length;
  return (
    <>
      <button type="button" className={cx(ui.btn, ui.ghost, ui.small, s.back)} onClick={onBack}>
        <ArrowLeft size={15} aria-hidden className="flip-rtl" />
        {t.back}
      </button>
      <div className={s.head}>
        <h2>{pick(locale, b.name, b.nameAr)}</h2>
        <span className={s.code}>{b.code}</span>
        <p>
          {fill(t.floors, { n: floors })} · {fill(t.rooms, { n: rooms.length })} · {off ? fill(t.someUnavailable, { n: off }) : t.allAvailable}
        </p>
      </div>
      {occupancy ? (
        <div className={s.occ}>
          <span>{t.occupancy}</span>
          <StatusTag status={occupancy.status} />
          <strong>{occupancy.count === null ? '—' : fill(t.people, { count: f.number(occupancy.count), capacity: f.number(occupancy.capacity) })}</strong>
          <Progress percent={occupancy.percent ?? 0} tone={occupancy.status === 'full' ? 'bad' : occupancy.status === 'near_full' ? 'warn' : undefined} />
        </div>
      ) : null}
      {sessions.length && sessions.length < 12 ? (
        <div className={s.block2}>
          <h3>{t.myClasses}</h3>
          <ul className={s.classes}>
            {sessions.map((x) => (
              <li key={x.id} style={courseColor(x.course.code)}>
                <strong>{x.course.code}</strong>
                <span>
                  {m.days[x.weekday]} {x.startTime}–{x.endTime}
                </span>
                <span>{pick(locale, x.room.name, x.room.nameAr)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {rooms.length === 0 ? <p className={s.hint}>{t.noRooms}</p> : null}
      {levels.map((level) => (
        <div key={level} className={s.block2}>
          <h3>{level === 0 ? t.ground : fill(t.floor, { n: level })}</h3>
          <ul className={s.rooms}>
            {rooms.filter((x) => x.floor === level).map((x) => {
              const k = kindOf(x);
              const Icon = KIND_ICON[k];
              const free = x.status === 'available';
              return (
                <li key={x.id} data-hit={highlight ? highlight(x) : undefined}>
                  <Icon size={16} aria-hidden />
                  <span>
                    <strong>{pick(locale, x.name, x.nameAr)}</strong>
                    <span>
                      {fill(t.places, { n: x.capacity })}
                      {x.restricted ? ` · ${t.restricted}` : ''}
                      {x.equipment.length ? ` · ${x.equipment.map((e) => pick(locale, e.name, e.nameAr)).join(', ')}` : ''}
                      {!free && x.unavailableReason ? ` · ${x.unavailableReason}` : ''}
                    </span>
                  </span>
                  <Tag tone={free ? 'ok' : 'warn'}>{free ? t.available : t.unavailable}</Tag>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {live || manage ? (
        <div className={s.actions}>
          {live ? <ButtonLink href={`/twin/${b.id}`} variant="primary">{t.openTwin}</ButtonLink> : null}
          {manage ? <Link href={`/campus?building=${b.id}`} className={cx(ui.btn, ui.secondary)}>{t.manage}</Link> : null}
        </div>
      ) : null}
    </>
  );
}
