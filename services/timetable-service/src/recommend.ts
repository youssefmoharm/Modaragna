/**
 * Room recommendation for a request. Deterministic rules, not a model: every room is either ruled
 * out for a stated reason or ranked by a published score, so the administrator and the requester
 * can see exactly why a room was or was not suggested.
 *
 * Ranking (higher is better):
 *   fit       60 × (people ÷ seats): a room that is just big enough beats a hall that is mostly empty
 *   building  +15 in the preferred building, +5 in a building of the requester's department
 *   asked     +20 for the room the requester asked for
 */
export type CandidateRoom = {
  id: string;
  name: string;
  nameAr: string | null;
  kind: string;
  capacity: number;
  status: string;
  restricted: boolean;
  buildingId: string;
  buildingCode: string;
  effectiveDepartmentId: string | null;
  equipment: { code: string; quantity: number }[];
};

export type RecommendNeed = {
  expectedSize: number;
  roomKind: 'classroom' | 'laboratory' | 'any';
  equipment: string[];
  preferredBuildingId: string | null;
  requestedRoomId: string | null;
  requesterRole: string;
  requesterDepartmentId: string | null;
  /** Rooms already taken at the requested time (weekly classes and bookings), and the current room. */
  busyRoomIds: Set<string>;
  excludeRoomIds: Set<string>;
};

export type Exclusion =
  | 'not_a_teaching_room'
  | 'current_room'
  | 'unavailable'
  | 'wrong_kind'
  | 'too_small'
  | 'missing_equipment'
  | 'restricted_lab'
  | 'busy';

export type Recommendation = {
  roomId: string;
  name: string;
  nameAr: string | null;
  building: string;
  capacity: number;
  kind: string;
  score: number;
  reasons: { code: string; params: Record<string, string | number> }[];
};

/** Why a room cannot be used for this need, or null when it can. Checked in a fixed order. */
export function exclusionOf(room: CandidateRoom, need: RecommendNeed): Exclusion | null {
  if (room.kind !== 'classroom' && room.kind !== 'laboratory') return 'not_a_teaching_room';
  if (need.excludeRoomIds.has(room.id)) return 'current_room';
  if (room.status !== 'available') return 'unavailable';
  if (need.roomKind !== 'any' && room.kind !== need.roomKind) return 'wrong_kind';
  if (room.capacity < need.expectedSize) return 'too_small';
  const have = new Set(room.equipment.filter((e) => e.quantity > 0).map((e) => e.code));
  if (need.equipment.some((code) => !have.has(code))) return 'missing_equipment';
  if (room.kind === 'laboratory' && room.restricted) {
    // A restricted lab is for its own department's instructors only. Teaching assistants need an
    // explicit grant from the administrator, which room requests cannot give.
    if (need.requesterRole !== 'instructor' || !need.requesterDepartmentId || need.requesterDepartmentId !== room.effectiveDepartmentId)
      return 'restricted_lab';
  }
  if (need.busyRoomIds.has(room.id)) return 'busy';
  return null;
}

export function recommend(rooms: CandidateRoom[], need: RecommendNeed, limit = 5) {
  const excluded: Partial<Record<Exclusion, number>> = {};
  const ranked: Recommendation[] = [];
  for (const room of rooms) {
    const why = exclusionOf(room, need);
    if (why) {
      if (why !== 'not_a_teaching_room') excluded[why] = (excluded[why] ?? 0) + 1;
      continue;
    }
    const fill = need.expectedSize / room.capacity;
    const reasons: Recommendation['reasons'] = [
      { code: 'fit', params: { seats: room.capacity, people: need.expectedSize, percent: Math.round(fill * 100) } },
    ];
    let score = Math.round(60 * fill);
    if (need.requestedRoomId === room.id) {
      score += 20;
      reasons.push({ code: 'asked_for', params: {} });
    }
    if (need.preferredBuildingId && room.buildingId === need.preferredBuildingId) {
      score += 15;
      reasons.push({ code: 'preferred_building', params: { building: room.buildingCode } });
    } else if (need.requesterDepartmentId && room.effectiveDepartmentId === need.requesterDepartmentId) {
      score += 5;
      reasons.push({ code: 'department_building', params: { building: room.buildingCode } });
    }
    if (need.equipment.length) reasons.push({ code: 'has_equipment', params: { items: need.equipment.join(', ') } });
    reasons.push({ code: 'free', params: {} });
    ranked.push({ roomId: room.id, name: room.name, nameAr: room.nameAr, building: room.buildingCode, capacity: room.capacity, kind: room.kind, score, reasons });
  }
  // Ties go to the smaller room, then the name, so the list never reorders between calls.
  ranked.sort((a, b) => b.score - a.score || a.capacity - b.capacity || `${a.building} ${a.name}`.localeCompare(`${b.building} ${b.name}`));
  return { items: ranked.slice(0, limit), considered: rooms.filter((r) => r.kind === 'classroom' || r.kind === 'laboratory').length, excluded };
}
