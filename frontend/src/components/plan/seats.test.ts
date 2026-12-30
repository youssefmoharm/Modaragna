import { describe, expect, it } from 'vitest';
import { deal, hallRows, seatsOf } from './seats';

describe('the hall of seats', () => {
  it('draws exactly one seat for every thing counted, whatever the number', () => {
    for (let n = 1; n <= 400; n++) {
      const rows = hallRows(n, 66, 23);
      expect(seatsOf(rows, 19).flat()).toHaveLength(n);
      expect(rows.every((r) => r.n > 0)).toBe(true);
    }
  });

  it('shares out a scaled hall so the seats add up and nothing that exists disappears', () => {
    expect(deal([800, 200], 100)).toEqual([80, 20]);
    expect(deal([997, 1, 1, 1, 0], 100)).toEqual([97, 1, 1, 1, 0]);
    for (const values of [[1, 1, 1], [333, 333, 334], [5000, 3, 2, 1], [170, 0]]) {
      const seats = deal(values, 100);
      expect(seats.reduce((a, b) => a + b, 0)).toBe(100);
      values.forEach((v, i) => expect(seats[i]! > 0).toBe(v > 0));
    }
  });
});
