import { describe, expect, it } from 'vitest';
import { PARKING_ROWS, placeOf, PLACES, VIEW } from './site';

describe('the campus site plan', () => {
  it('names the 20 places on the plan once each, in both languages', () => {
    expect(PLACES).toHaveLength(20);
    for (const key of ['key', 'name', 'nameAr', 'short', 'shortAr'] as const) expect(new Set(PLACES.map((p) => p[key])).size).toBe(20);
  });

  it('gives every building code to one place only', () => {
    const codes = PLACES.flatMap((p) => p.codes);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('links the buildings that have rooms to their place on the plan', () => {
    expect(placeOf('ENG')?.key).toBe('engineering-1');
    expect(placeOf('SCI')?.key).toBe('sciences');
    expect(placeOf('ADM')?.key).toBe('management');
    expect(placeOf('LIB')).toBe(placeOf('STU'));
    expect(placeOf('NOPE')).toBeUndefined();
  });

  it('splits a shared place so that every roof belongs to exactly one record', () => {
    for (const p of PLACES.filter((x) => x.parts)) expect(Object.values(p.parts!).flat().sort()).toEqual(p.roofs.map((_, i) => i));
  });

  it('keeps every outline whole and inside the drawing', () => {
    const inside = ([x, y]: readonly [number, number]) => x > VIEW.x && x < VIEW.x + VIEW.w && y > VIEW.y && y < VIEW.y + VIEW.h;
    for (const p of PLACES) {
      expect(p.roofs.length).toBeGreaterThan(0);
      for (const r of p.roofs) for (const o of [r.outline, ...r.courts]) expect(o.length >= 3 && o.every(inside)).toBe(true);
    }
    expect(PARKING_ROWS.length % 2).toBe(0);
  });
});
