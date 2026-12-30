import { describe, expect, it } from 'vitest';
import { compareRequests, priorityScore } from '@modaragna/contracts';
import { recommend, type CandidateRoom, type RecommendNeed } from '../src/recommend.js';
import { campusToday, nextDateOn } from '../src/requests.js';

describe('request priority', () => {
  const base = { emergency: false, expectedSize: 30, currentCapacity: 30, currentRoomProblem: false, purpose: 'lecture' as const, hoursUntilNeeded: 500 };
  it('adds up the published factors and explains each one', () => {
    const p = priorityScore({ ...base, emergency: true, expectedSize: 45, currentCapacity: 30, purpose: 'exam', hoursUntilNeeded: 20 });
    // 40 emergency + min(25, 50 × 0.5) capacity + 15 exam + 15 within 48 hours
    expect(p.score).toBe(40 + 25 + 15 + 15);
    expect(p.parts.map((x) => x.factor)).toEqual(['emergency', 'capacity', 'current_room', 'academic', 'time']);
    expect(p.parts.find((x) => x.factor === 'capacity')!.detail).toMatchObject({ expected: 45, capacity: 30, ratio: 1.5 });
  });
  it('caps the capacity points and gives none without a current room', () => {
    expect(priorityScore({ ...base, expectedSize: 300 }).parts[1]!.points).toBe(25);
    expect(priorityScore({ ...base, currentCapacity: null }).parts[1]!.points).toBe(0);
    expect(priorityScore({ ...base, expectedSize: 20 }).parts[1]!.points).toBe(0);
  });
  it('scores time sensitivity in steps', () => {
    expect(priorityScore({ ...base, hoursUntilNeeded: 48 }).parts[4]!.points).toBe(15);
    expect(priorityScore({ ...base, hoursUntilNeeded: 100 }).parts[4]!.points).toBe(8);
    expect(priorityScore({ ...base, hoursUntilNeeded: 24 * 8 }).parts[4]!.points).toBe(0);
  });
  it('breaks ties by submission time, then by sequence number', () => {
    const t = '2026-12-01T10:00:00Z';
    const rows = [
      { priority: 30, createdAt: t, seq: 7 },
      { priority: 30, createdAt: t, seq: 3 },
      { priority: 30, createdAt: '2026-12-01T09:59:59Z', seq: 9 },
      { priority: 45, createdAt: '2026-12-02T00:00:00Z', seq: 10 },
    ];
    expect(rows.sort(compareRequests).map((r) => r.seq)).toEqual([10, 9, 3, 7]);
  });
});

describe('room recommendation', () => {
  const room = (over: Partial<CandidateRoom>): CandidateRoom => ({
    id: over.name ?? 'x', name: 'x', nameAr: null, kind: 'classroom', capacity: 40, status: 'available', restricted: false,
    buildingId: 'b1', buildingCode: 'ENG', effectiveDepartmentId: 'cse', equipment: [], ...over,
  });
  const need = (over: Partial<RecommendNeed> = {}): RecommendNeed => ({
    expectedSize: 35, roomKind: 'any', equipment: [], preferredBuildingId: null, requestedRoomId: null, requesterRole: 'instructor',
    requesterDepartmentId: 'cse', busyRoomIds: new Set(), excludeRoomIds: new Set(), ...over,
  });
  it('prefers the room that is just big enough, and says why others were left out', () => {
    const rooms = [
      room({ name: 'Hall', capacity: 200 }),
      room({ name: 'Fits', capacity: 40 }),
      room({ name: 'Small', capacity: 20 }),
      room({ name: 'Closed', capacity: 40, status: 'unavailable' }),
      room({ name: 'Busy', capacity: 40 }),
      room({ name: 'Lobby', kind: 'shared_area', capacity: 300 }),
    ];
    const r = recommend(rooms, need({ busyRoomIds: new Set(['Busy']) }));
    expect(r.items.map((x) => x.name)).toEqual(['Fits', 'Hall']);
    expect(r.items[0]!.reasons[0]).toEqual({ code: 'fit', params: { seats: 40, people: 35, percent: 88 } });
    expect(r.excluded).toEqual({ too_small: 1, unavailable: 1, busy: 1 });
    expect(r.considered).toBe(5);
  });
  it('keeps restricted labs to their department and away from teaching assistants', () => {
    const lab = room({ name: 'Lab', kind: 'laboratory', restricted: true, effectiveDepartmentId: 'cse' });
    expect(recommend([lab], need()).items).toHaveLength(1);
    expect(recommend([lab], need({ requesterDepartmentId: 'sci' })).excluded).toEqual({ restricted_lab: 1 });
    expect(recommend([lab], need({ requesterRole: 'teaching_assistant' })).excluded).toEqual({ restricted_lab: 1 });
  });
  it('needs every piece of equipment asked for, and favours the preferred building', () => {
    const a = room({ name: 'A', equipment: [{ code: 'projector', quantity: 1 }] });
    const b = room({ name: 'B', buildingId: 'b2', buildingCode: 'SCI', equipment: [{ code: 'projector', quantity: 1 }] });
    const c = room({ name: 'C' });
    const r = recommend([a, b, c], need({ equipment: ['projector'], preferredBuildingId: 'b2' }));
    expect(r.items.map((x) => x.name)).toEqual(['B', 'A']);
    expect(r.excluded).toEqual({ missing_equipment: 1 });
  });
});

describe('campus dates', () => {
  it('finds the next date on a weekday', () => {
    expect(nextDateOn('sun', '2026-12-25')).toBe('2026-12-27'); // a Friday, so Sunday is two days on
    expect(nextDateOn('fri', '2026-12-25')).toBe('2026-12-25');
    expect(campusToday(new Date('2026-12-24T23:30:00Z'), 'Africa/Cairo')).toBe('2026-12-25');
  });
});
