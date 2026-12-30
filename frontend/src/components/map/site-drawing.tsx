import { DRIVES, EDGE, HEDGES, LAWNS, PARKING_ROWS, PAVING, POOLS, PUBLIC_ROADS, ROUNDABOUT, UNNAMED, WATER, type Place, type Point, type Roof } from './site';
import s from './site.module.css';

/** How tall every building is drawn. The plan gives no heights, so they are all the same. */
const RISE = 3.4;
const d = (p: readonly Point[]) => `M${p.map(([x, y]) => `${x},${y}`).join(' ')}Z`;
const rows = PARKING_ROWS.flatMap((p, i) => (i % 2 ? [] : [[p, PARKING_ROWS[i + 1]!] as const]));

/** Single trees along the drives and around the courts, on fixed spots so the server and the browser agree. */
const TREES: Point[] = [
  [417, 282], [422, 281], [427, 280], [434, 278], [439, 277], [444, 275], [380, 393], [462, 312], [470, 306], [448, 322], [436, 338], [428, 342],
  [342, 324], [345, 332], [380, 318], [384, 324], [354, 322], [430, 398], [434, 392], [456, 402], [462, 410], [428, 408], [452, 410], [466, 268], [460, 276],
  [396, 108], [400, 116], [398, 126], [368, 138], [369, 148], [368, 156], [453, 145], [462, 144], [458, 152], [450, 215], [458, 226], [462, 212],
  [522, 178], [532, 181], [581, 246], [586, 216], [590, 208], [334, 170], [336, 180], [338, 190], [340, 200], [342, 208], [330, 160], [410, 172], [414, 188], [418, 204], [352, 168], [355, 180],
];

/** Everything on the site plan that is not a named building: roads, parking, paving, gardens and water. */
export function SiteGround({ flat = false }: { /** Only the ground inside the campus, without the public roads. */ flat?: boolean }) {
  return (
    <g>
      {flat ? null : <PublicRoads />}
      <path d={EDGE} className={s.site} />
      {HEDGES.map((p) => <path key={p} d={p} className={s.hedge} />)}
      {rows.map(([a, b], i) => <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className={s.bay} />)}
      {DRIVES.map((p) => <path key={p} d={p} className={s.drive} />)}
      <defs>
        <pattern id="paving" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-14)">
          <rect width="7" height="7" className={s.paving} />
          <path d="M0,0H7M0,0V7" className={s.joint} />
        </pattern>
      </defs>
      {PAVING.map((p) => <path key={p} d={p} fill="url(#paving)" />)}
      {LAWNS.map((p) => <path key={p} d={p} className={s.lawn} />)}
      <polygon points="531,231 548,246 532,262 516,246" className={s.court} />
      <path d="M424,199 L432,199 438,228" className={s.path} />
      <circle cx={433} cy={230} r={6.5} className={s.court} />
      {WATER.map((p) => <path key={p} d={p} className={s.water} />)}
      {POOLS.map((p) => <ellipse key={p.x} cx={p.x} cy={p.y} rx={p.rx} ry={p.ry} transform={`rotate(${p.turn} ${p.x} ${p.y})`} className={s.water} />)}
      <polygon points={UNNAMED.pitch} className={s.pitch} />
      <polygon points={UNNAMED.courts} className={s.sportCourt} />
      <polyline points={UNNAMED.courtLine} className={s.courtLine} />
      {rows.map(([a, b], i) => <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className={s.treeRow} />)}
      {TREES.map(([x, y]) => (
        <g key={`${x}-${y}`}>
          <circle cx={x + 0.8} cy={y + 1.1} r={2.3} className={s.shadow} />
          <circle cx={x} cy={y} r={2.3} className={s.tree} />
        </g>
      ))}
      {flat ? null : <Solid roofs={[{ outline: UNNAMED.block.split(' ').map((p) => p.split(',').map(Number) as unknown as Point), courts: [] }]} color="#ffb868" />}
    </g>
  );
}

function PublicRoads() {
  return (
    <>
      <rect x={-2000} y={-2000} width={5000} height={5000} className={s.ground} />
      {PUBLIC_ROADS.map((p) => <path key={p} d={p} className={s.publicRoad} />)}
      {PUBLIC_ROADS.map((p) => <path key={p} d={p} className={s.lane} />)}
      <path d={EDGE} className={s.ringOuter} />
      <path d={EDGE} className={s.ringMedian} />
      <path d={EDGE} className={s.ringInner} />
      <circle cx={ROUNDABOUT[0]} cy={ROUNDABOUT[1]} r={20} className={s.roundabout} />
      <circle cx={ROUNDABOUT[0]} cy={ROUNDABOUT[1]} r={11.5} className={s.island} />
    </>
  );
}

function walls(ring: readonly Point[]) {
  return ring.map(([x, y], i) => {
    const [u, v] = ring[(i + 1) % ring.length]!;
    return `M${x},${y} L${u},${v} L${u},${v + RISE} L${x},${y + RISE}Z`;
  }).join('');
}

function Solid({ roofs, color }: { roofs: readonly Roof[]; color: string }) {
  const tint = (r: Roof) => (r.color ? ({ '--b': r.color } as React.CSSProperties) : undefined);
  return (
    <g style={{ '--b': color } as React.CSSProperties}>
      {roofs.map((r, i) => <path key={i} d={d(r.outline)} transform={`translate(4 ${RISE + 2.5})`} className={s.shadow} />)}
      {roofs.map((r, i) => <path key={i} d={walls(r.outline)} style={tint(r)} className={s.wall} />)}
      {roofs.map((r, i) => (
        <g key={i} style={tint(r)}>
          {r.courts.map((c, k) => <path key={k} d={d(c)} className={s.void} />)}
          {r.courts.map((c, k) => <path key={k} d={walls(c.slice(0, 2))} className={s.wall} />)}
          <path d={[r.outline, ...r.courts].map(d).join(' ')} fillRule="evenodd" className={s.roof} />
        </g>
      ))}
    </g>
  );
}

/** One named building, in its shape and colour from the site plan. */
export function SiteBuilding({ place, selected = false, dim = false, onSelect }: { place: Place; selected?: boolean; dim?: boolean; onSelect?: () => void }) {
  return (
    <g className={s.building} data-selected={selected} data-dim={dim} data-place={place.key} onClick={onSelect}>
      <path d={place.roofs.map((r) => d(r.outline)).join(' ')} className={s.halo} />
      <Solid roofs={place.roofs} color={place.color} />
      {place.key === 'theater' ? <path d="M374,126 L396,122 M375,130 L397,126 M376,134 L399,130 M377,138 L400,134 M384,120 L388,139" className={s.seats} /> : null}
    </g>
  );
}
