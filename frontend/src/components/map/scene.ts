/**
 * Works out the parts of the campus drawing that are not buildings: the ring road, the walks and the trees.
 * They follow from where the buildings stand, so the map still makes sense after an administrator moves one.
 */
export type Plot = { id: string; planX: number; planY: number; planW: number; planH: number };
export type Walk = { x1: number; y1: number; x2: number; y2: number };
export type Tree = { x: number; y: number; r: number; dark: boolean };
export type Scene = { box: { x: number; y: number; w: number; h: number }; ring: { x: number; y: number; w: number; h: number }; spine: number; walks: Walk[]; trees: Tree[] };

const MARGIN = 58;

export function sceneOf(plots: Plot[]): Scene {
  const x0 = Math.min(...plots.map((b) => b.planX));
  const y0 = Math.min(...plots.map((b) => b.planY));
  const x1 = Math.max(...plots.map((b) => b.planX + b.planW));
  const y1 = Math.max(...plots.map((b) => b.planY + b.planH));
  const ring = { x: x0 - MARGIN, y: y0 - MARGIN - 20, w: x1 - x0 + 2 * MARGIN, h: y1 - y0 + 2 * MARGIN + 20 };
  const box = { x: ring.x - 50, y: ring.y - 45, w: ring.w + 100, h: ring.h + 90 };

  // The main walk crosses the campus where the fewest buildings are in the way, as near the middle as possible.
  const middle = (y0 + y1) / 2;
  let spine = middle;
  let best = Infinity;
  for (let y = y0 + 20; y <= y1 - 20; y += 10) {
    const blocked = plots.filter((b) => y > b.planY - 24 && y < b.planY + b.planH + 24).length;
    const score = blocked * 1000 + Math.abs(y - middle);
    if (score < best) {
      best = score;
      spine = y;
    }
  }
  const walks: Walk[] = [{ x1: ring.x, y1: spine, x2: ring.x + ring.w, y2: spine }];
  for (const b of plots) {
    const cx = b.planX + b.planW / 2;
    if (spine > b.planY && spine < b.planY + b.planH) continue;
    walks.push({ x1: cx, y1: spine > b.planY ? b.planY + b.planH : b.planY, x2: cx, y2: spine });
  }

  // Trees stand on a loose grid, and only where nothing else is. The jitter is worked out, not random, so the server and the browser agree.
  const trees: Tree[] = [];
  const far = (v: number, lo: number, hi: number) => Math.max(lo - v, 0, v - hi);
  let n = 0;
  for (let gy = box.y + 18; gy < box.y + box.h; gy += 38)
    for (let gx = box.x + 18; gx < box.x + box.w; gx += 38) {
      n++;
      const j = (n * 7919) % 101;
      if (j % 3 === 0) continue;
      const x = gx + (j % 17) - 8;
      const y = gy + (j % 13) - 6;
      const r = 8 + (j % 6);
      const nearBuilding = plots.some((b) => Math.hypot(far(x, b.planX, b.planX + b.planW), far(y, b.planY - 52, b.planY + b.planH)) < 24);
      const nearWalk = walks.some((w) => Math.hypot(far(x, Math.min(w.x1, w.x2), Math.max(w.x1, w.x2)), far(y, Math.min(w.y1, w.y2), Math.max(w.y1, w.y2))) < 22);
      const inside = x > ring.x && x < ring.x + ring.w && y > ring.y && y < ring.y + ring.h;
      const edge = inside ? Math.min(x - ring.x, ring.x + ring.w - x, y - ring.y, ring.y + ring.h - y) : Math.hypot(far(x, ring.x, ring.x + ring.w), far(y, ring.y, ring.y + ring.h));
      if (nearBuilding || nearWalk || edge < 26) continue;
      trees.push({ x, y, r, dark: j % 2 === 0 });
    }
  return { box, ring, spine, walks, trees };
}
