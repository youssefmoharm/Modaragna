/**
 * Geometry of the lecture hall: curved rows of seats around a stage at (0, 0), seen from above.
 * "Modaragna" means "our lecture hall", so this shape carries the product's figures: a seat is
 * always one thing that can be counted, and a lit seat is one that is taken, attended or working.
 */
export type Seat = { d: string; row: number; angle: number };
export type Row = { r: number; n: number };

const point = (r: number, a: number) => `${(r * Math.cos(a)).toFixed(1)} ${(r * Math.sin(a)).toFixed(1)}`;

/** One seat as a slice of its row. `depth` is front to back; a 4 wide stroke of the same colour rounds the corners. */
export function seatShape(r: number, from: number, to: number, depth: number, gap: number) {
  const inner = r - depth / 2 + 2;
  const outer = r + depth / 2 - 2;
  const trim = (at: number) => Math.min((gap / 2 + 2) / at, (to - from) / 2.4);
  return `M${point(inner, from + trim(inner))}L${point(outer, from + trim(outer))}A${outer} ${outer} 0 0 1 ${point(outer, to - trim(outer))}L${point(inner, to - trim(inner))}A${inner} ${inner} 0 0 0 ${point(inner, from + trim(inner))}Z`;
}

/** Seats of every row, spread over the half circle, front row first and from left to right. */
export function seatsOf(rows: Row[], depth: number, gap = 4): Seat[][] {
  return rows.map(({ r, n }, row) =>
    Array.from({ length: n }, (_, i) => {
      const from = Math.PI + (Math.PI * i) / n;
      const to = Math.PI + (Math.PI * (i + 1)) / n;
      return { d: seatShape(r, from, to, depth, gap), row, angle: (from + to) / 2 };
    }),
  );
}

/** Shares n seats out over rows by the length of each row, so seats are about the same width everywhere. */
function share(radii: number[], n: number): Row[] {
  const sum = radii.reduce((a, r) => a + r, 0);
  let left = n;
  return radii.map((r, i) => {
    const take = i === radii.length - 1 ? left : Math.min(left, Math.round((n * r) / sum));
    left -= take;
    return { r, n: take };
  });
}

/** As many rows as it takes for n seats to come out close to square. */
export function hallRows(n: number, first: number, pitch: number): Row[] {
  const radii = (k: number) => Array.from({ length: k }, (_, i) => first + i * pitch);
  const width = (k: number) => (radii(k).reduce((a, r) => a + r, 0) * Math.PI) / n;
  let k = 1;
  while (width(k) < pitch * 0.72) k++;
  return share(radii(k), n).filter((x) => x.n > 0);
}

/** Seats for each value when a whole is drawn as `size` seats: whole seats that add up, and at least one for anything that exists. */
export function deal(values: number[], size: number): number[] {
  const total = values.reduce((a, b) => a + b, 0);
  const exact = values.map((v) => (v / total) * size);
  const seats = exact.map((x, i) => Math.max(values[i]! > 0 ? 1 : 0, Math.floor(x)));
  let left = size - seats.reduce((a, b) => a + b, 0);
  const byRest = exact.map((x, i) => ({ i, rest: x - Math.floor(x) })).sort((a, b) => b.rest - a.rest);
  for (const { i } of byRest) {
    if (left <= 0) break;
    if (values[i]! > 0) {
      seats[i]!++;
      left--;
    }
  }
  while (left < 0) {
    seats[seats.indexOf(Math.max(...seats))]!--;
    left++;
  }
  return seats;
}
