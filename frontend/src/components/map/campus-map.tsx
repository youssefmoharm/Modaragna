'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Armchair, ChevronRight, Coffee, FlaskConical, Library, Maximize, Minus, Plus, Presentation, Sofa, Users } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { courseColor } from '@/lib/course-color';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { AreaStatus, TimetableSession } from '@/lib/types';
import { Button, ButtonLink, cx, Progress, SearchField, Tag, ui } from '@/components/ui';
import { StatusTag } from '@/components/twin/status';
import { SiteBuilding, SiteGround } from './site-drawing';
import { placeOf, PLACES, VIEW, type Place, type Point } from './site';
import s from './map.module.css';

export type MapBuilding = { id: string; code: string; name: string; nameAr: string | null };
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
const MAX_ZOOM = 5;
/** Room kept on each side of the campus for the names, in pixels. */
const SIDE = 190;
const GUTTER = 90;

/** What the map and the directory list: a building on the site plan, or a building record the plan does not show. */
type Entry = { id: string; no: number | null; name: string; nameAr: string; short: string; shortAr: string; place: Place | null; records: MapBuilding[] };

/** Spreads labels down one side so that none overlap, each as near its building as the others allow. */
function spread(tops: number[], gap: number, max: number) {
  const out = [...tops];
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i]!, out[i - 1]! + gap);
  if (out.length) out[out.length - 1] = Math.min(out[out.length - 1]!, max);
  for (let i = out.length - 2; i >= 0; i--) out[i] = Math.min(out[i]!, out[i + 1]! - gap);
  return out;
}

/**
 * The campus as its site plan draws it. The plan gives the buildings, their names and where they stand;
 * floors, rooms, availability and live counts come only from the building records linked to each place.
 */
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
  const entries = useMemo<Entry[]>(
    () => [
      ...PLACES.map((p, i) => ({ id: p.key, no: i + 1, name: p.name, nameAr: p.nameAr, short: p.short, shortAr: p.shortAr, place: p, records: buildings.filter((b) => p.codes.includes(b.code)) })),
      ...buildings.filter((b) => !placeOf(b.code)).map((b) => ({ id: b.id, no: null, name: b.name, nameAr: b.nameAr ?? b.name, short: b.name, shortAr: b.nameAr ?? b.name, place: null, records: [b] })),
    ],
    [buildings],
  );
  const [sel, setSel] = useState<string | null>(() => entries.find((e) => e.id === initial || e.records.some((b) => b.id === initial || b.code === initial))?.id ?? null);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<Kind | null>(null);

  const roomsOf = useMemo(() => {
    const by = new Map(entries.map((e) => [e.id, spaces.filter((x) => e.records.some((b) => b.id === x.buildingId))]));
    return (e: Entry) => by.get(e.id) ?? [];
  }, [entries, spaces]);
  const kinds = KINDS.filter((k) => spaces.some((x) => kindOf(x) === k));
  const q = norm(query.trim());
  const roomHit = (x: MapSpace) => norm(`${x.name} ${x.nameAr ?? ''}`).includes(q);
  const nameHit = (e: Entry) => norm([e.name, e.nameAr, e.short, e.shortAr, ...e.records.flatMap((b) => [b.code, b.name, b.nameAr ?? ''])].join(' ')).includes(q);
  const matched = new Set(entries.filter((e) => (!kind || roomsOf(e).some((x) => kindOf(x) === kind)) && (!q || nameHit(e) || roomsOf(e).some(roomHit))).map((e) => e.id));
  const filtering = !!kind || !!q;

  /* View: a centre and a zoom over the drawing, turned into a viewBox with the frame's own shape. */
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 860, h: 560 });
  const home = { x: VIEW.x + VIEW.w / 2, y: VIEW.y + VIEW.h / 2, z: 1 };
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
  const scale = Math.min((size.w - (size.w >= 720 ? 2 * GUTTER : 0)) / VIEW.w, (size.h - inset) / VIEW.h) * view.z;
  const vw = size.w / scale;
  const vh = size.h / scale;
  const vx = view.x - vw / 2;
  const vy = view.y - (size.h + inset) / 2 / scale;
  const clamp = (v: { x: number; y: number; z: number }) => ({
    z: v.z,
    x: Math.min(VIEW.x + VIEW.w, Math.max(VIEW.x, v.x)),
    y: Math.min(VIEW.y + VIEW.h, Math.max(VIEW.y, v.y)),
  });
  const zoom = (by: number) => setView((v) => (v.z * by <= 1 ? home : clamp({ ...v, z: Math.min(MAX_ZOOM, v.z * by) })));
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);

  const select = (id: string | null) => {
    setSel(id);
    const at = entries.find((x) => x.id === id)?.place?.at;
    if (at) setView((v) => (v.z > 1 ? { ...v, x: at[0], y: at[1] } : v));
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('building', id);
    else url.searchParams.delete('building');
    window.history.replaceState(null, '', url);
  };

  const chosen = entries.find((x) => x.id === sel);
  const placed = entries.filter((e): e is Entry & { place: Place } => !!e.place);
  const px = ([x, y]: Point) => ({ x: (x - vx) * scale, y: (y - vy) * scale });
  /** At full view on a wide frame every building is named beside the campus, joined by a line as on the site plan. */
  const beside = view.z <= 1 && size.w >= 720;
  const labels = placed.map((e) => ({ e, p: px(e.place.at), left: e.place.at[0] < 407 && e.place.key !== 'theater' })).sort((a, b) => a.p.y - b.p.y);
  const callouts = [true, false].flatMap((left) => {
    const side = labels.filter((l) => l.left === left);
    // The zoom buttons stand below the names on the right.
    const tops = spread(side.map((l) => l.p.y), 30, size.h - (left ? 22 : 76));
    return side.map((l, i) => ({ ...l, top: tops[i]! }));
  });
  const percentOf = (e: Entry) => {
    const live = e.records.map((b) => occupancy?.[b.id]).filter((o) => o && o.count !== null);
    const capacity = live.reduce((n, o) => n + o!.capacity, 0);
    return capacity ? live.reduce((n, o) => n + o!.count!, 0) / capacity : null;
  };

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
              <SiteGround />
              {placed.map((e) => (
                <SiteBuilding key={e.id} place={e.place} selected={e.id === sel} dim={filtering && !matched.has(e.id)} onSelect={() => select(e.id)} />
              ))}
            </svg>
            {beside ? (
              <svg className={s.leaders} aria-hidden width={size.w} height={size.h}>
                {callouts.map(({ e, p, left, top }) => {
                  const edge = left ? SIDE : size.w - SIDE;
                  const bend = left ? edge + 14 : edge - 14;
                  return (
                    <g key={e.id} data-on={e.id === sel} data-dim={filtering && !matched.has(e.id)}>
                      <polyline points={`${edge},${top} ${bend},${top} ${p.x},${p.y}`} />
                      <circle cx={p.x} cy={p.y} r={3.5} />
                    </g>
                  );
                })}
              </svg>
            ) : null}
            {(beside ? callouts : labels.map((l) => ({ ...l, top: l.p.y }))).map(({ e, p, left, top }) => {
              const share = percentOf(e);
              const mode = beside ? 'beside' : view.z >= 2.2 ? 'tag' : 'dot';
              const off = !beside && (p.x < 0 || p.x > size.w || p.y < 0 || p.y > size.h);
              return (
                <button
                  key={e.id}
                  type="button"
                  className={s.pin}
                  data-mode={mode}
                  data-side={left ? 'left' : 'right'}
                  style={{ top, ...(beside ? (left ? { right: size.w - SIDE } : { left: size.w - SIDE }) : { left: p.x }), visibility: off ? 'hidden' : undefined }}
                  aria-pressed={e.id === sel}
                  aria-label={`${pick(locale, e.name, e.nameAr)}${share === null ? '' : `, ${f.percent(share)}`}`}
                  data-dim={filtering && !matched.has(e.id)}
                  onClick={() => select(e.id)}
                >
                  <b>{f.number(e.no!)}</b>
                  {mode === 'dot' ? null : <span dir="auto">{pick(locale, e.short, e.shortAr)}</span>}
                  {mode !== 'dot' && share !== null ? <small>{f.percent(share)}</small> : null}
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
          {chosen ? (
            <PlaceDetail
              key={chosen.id}
              e={chosen}
              rooms={roomsOf(chosen)}
              sessions={sessions.filter((x) => chosen.records.some((b) => b.code === x.room.building))}
              occupancy={occupancy}
              manage={manage}
              highlight={q || kind ? (x) => (!kind || kindOf(x) === kind) && (!q || nameHit(chosen) || roomHit(x)) : null}
              onBack={() => select(null)}
            />
          ) : (
            <>
              <h2>{t.directory}</h2>
              <p className={s.hint}>{t.pick}</p>
              {matched.size === 0 ? <p className={s.hint}>{t.noMatch}</p> : null}
              <ul className={s.results}>
                {entries.filter((x) => matched.has(x.id)).map((x) => {
                  const rooms = roomsOf(x);
                  const hits = filtering ? rooms.filter((r) => (!kind || kindOf(r) === kind) && (!q || roomHit(r))) : [];
                  const off = rooms.filter((r) => r.status !== 'available').length;
                  return (
                    <li key={x.id}>
                      <button type="button" onClick={() => select(x.id)}>
                        <Badge e={x} />
                        <span className={s.resultText}>
                          <strong>{pick(locale, x.name, x.nameAr)}</strong>
                          {hits.length ? <span>{hits.slice(0, 3).map((r) => pick(locale, r.name, r.nameAr)).join(', ')}</span> : rooms.length ? <span>{fill(t.rooms, { n: rooms.length })}</span> : null}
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

/** The number a building has on the map, in its colour from the plan. */
function Badge({ e }: { e: Entry }) {
  const { f } = useI18n();
  return e.place ? (
    <span className={s.number} style={{ '--b': e.place.color } as React.CSSProperties}>{f.number(e.no!)}</span>
  ) : (
    <span className={s.code}>{e.records[0]!.code}</span>
  );
}

function PlaceDetail({ e, rooms, sessions, occupancy, manage, highlight, onBack }: {
  e: Entry; rooms: MapSpace[]; sessions: TimetableSession[]; occupancy: MapOccupancy | null; manage: boolean; highlight: ((x: MapSpace) => boolean) | null; onBack: () => void;
}) {
  const { m, locale } = useI18n();
  const t = m.campusMap;
  const off = rooms.filter((x) => x.status !== 'available').length;
  return (
    <>
      <button type="button" className={cx(ui.btn, ui.ghost, ui.small, s.back)} onClick={onBack}>
        <ArrowLeft size={15} aria-hidden className="flip-rtl" />
        {t.back}
      </button>
      <div className={s.head}>
        <h2>{pick(locale, e.name, e.nameAr)}</h2>
        <Badge e={e} />
        {rooms.length ? <p>{fill(t.rooms, { n: rooms.length })} · {off ? fill(t.someUnavailable, { n: off }) : t.allAvailable}</p> : null}
      </div>
      {e.place ? null : <p className={s.hint}>{t.offPlan}</p>}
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
      {e.records.length === 0 ? <p className={s.hint}>{t.noRecord}</p> : null}
      {e.records.length === 0 && manage ? (
        <div className={s.block2}>
          <p className={s.hint}>{fill(t.addRecord, { code: e.place!.codes[0]! })}</p>
          <Link href="/campus" className={cx(ui.btn, ui.secondary)}>{t.openCampus}</Link>
        </div>
      ) : null}
      {e.records.map((b) => (
        <RecordDetail key={b.id} b={b} titled={e.records.length > 1} rooms={rooms.filter((x) => x.buildingId === b.id)} occupancy={occupancy?.[b.id]} live={!!occupancy} manage={manage} highlight={highlight} />
      ))}
    </>
  );
}

/** What one building record holds: its live count and its rooms, floor by floor. */
function RecordDetail({ b, titled, rooms, occupancy, live, manage, highlight }: {
  b: MapBuilding; titled: boolean; rooms: MapSpace[]; occupancy?: MapOccupancy[string]; live: boolean; manage: boolean; highlight: ((x: MapSpace) => boolean) | null;
}) {
  const { m, f, locale } = useI18n();
  const t = m.campusMap;
  const levels = [...new Set(rooms.map((x) => x.floor))].sort((a, c) => a - c);
  const Level = titled ? 'h4' : 'h3';
  return (
    <section className={s.record}>
      {titled ? <h3 className={s.recordName}>{pick(locale, b.name, b.nameAr)}</h3> : null}
      {occupancy ? (
        <div className={s.occ}>
          <span>{t.occupancy}</span>
          <StatusTag status={occupancy.status} />
          <strong>{occupancy.count === null ? '—' : fill(t.people, { count: f.number(occupancy.count), capacity: f.number(occupancy.capacity) })}</strong>
          <Progress percent={occupancy.percent ?? 0} tone={occupancy.status === 'full' ? 'bad' : occupancy.status === 'near_full' ? 'warn' : undefined} />
        </div>
      ) : null}
      {rooms.length === 0 ? <p className={s.hint}>{t.noRooms}</p> : null}
      {levels.map((level) => (
        <div key={level} className={s.block2}>
          <Level>{level === 0 ? t.ground : fill(t.floor, { n: level })}</Level>
          <ul className={s.rooms}>
            {rooms.filter((x) => x.floor === level).sort((a, c) => a.name.localeCompare(c.name)).map((x) => {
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
    </section>
  );
}
