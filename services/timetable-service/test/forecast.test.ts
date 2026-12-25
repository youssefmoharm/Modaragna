import { describe, expect, it } from 'vitest';
import { backtest, expectedAttendance, openMinutes, teachingOverlap, verdict } from '../src/forecast.js';

describe('room-level forecast', () => {
  it('averages the last four meetings of the same class, capped at enrolment', () => {
    expect(expectedAttendance([30, 32, 34, 36, 90], 50)).toEqual({ expected: 33, basis: 'history', samples: 4, low: 30, high: 36 });
    expect(expectedAttendance([60, 62], 55).expected).toBe(55);
  });
  it('falls back to enrolment with fewer than two meetings, and says so', () => {
    expect(expectedAttendance([12], 40)).toMatchObject({ expected: 40, basis: 'enrolment', samples: 1 });
    expect(expectedAttendance([], null)).toMatchObject({ expected: 0, basis: 'enrolment' });
  });
  it('flags over capacity and tight rooms', () => {
    expect(verdict(31, 30)).toBe('over');
    expect(verdict(27, 30)).toBe('tight');
    expect(verdict(20, 30)).toBe('ok');
  });
  it('counts only the teaching day, without Fridays', () => {
    expect(openMinutes('2027-01-02', '2027-01-08')).toBe(6 * 720); // Sat to Fri
    expect(teachingOverlap(450, 540)).toBe(60);
    expect(teachingOverlap(1170, 1260)).toBe(30);
  });
  it('back-tests the method on each class’s latest meeting', () => {
    expect(backtest([[40, 30, 30], [10, 10], [20, 22, 18, 20, 20]])).toEqual({ mae: 5, classes: 2 });
    expect(backtest([[1]])).toEqual({ mae: null, classes: 0 });
  });
});
