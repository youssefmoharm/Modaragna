/**
 * Room change and reservation requests (smart campus phase 2).
 *
 * The priority score is a fixed, published formula rather than a model, so every number can be
 * explained to the person who asked and checked by the administrator who decides:
 *
 *   score = 40·E + min(25, 50·(r − 1)⁺) + 15·C + A + T
 *
 *   E  1 when the requester marks it an emergency (the reason is required and shown to the reviewer)
 *   r  expected people ÷ capacity of the current room (no current room, no capacity points)
 *   C  1 when the current room is unavailable or double-booked
 *   A  academic importance: exam 15, laboratory session 10, lecture 8, other 3
 *   T  time sensitivity: needed within 48 hours 15, within 7 days 8, later 0
 *
 * Equal scores are served first come, first served (submission time), then by a database
 * sequence number, which never repeats, so the order is always the same and always fair.
 */
import { z } from './zod.js';
import { timeOfDay, uuid, WEEKDAYS } from './domain.js';

export const REQUEST_KINDS = ['one_off', 'permanent'] as const;
export const REQUEST_REASONS = ['too_small', 'room_unavailable', 'change_room', 'specific_room', 'equipment', 'other'] as const;
export const REQUEST_PURPOSES = ['exam', 'lab', 'lecture', 'other'] as const;
export const REQUEST_ROOM_KINDS = ['classroom', 'laboratory', 'any'] as const;
export const REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'alternative_offered', 'cancelled'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const roomRequestInput = z
  .object({
    kind: z.enum(REQUEST_KINDS),
    /** The weekly class this is about. Required for a permanent move; optional for a one-off booking. */
    sessionId: uuid.optional().nullable(),
    courseId: uuid,
    /** A one-off booking is for one date; a permanent move keeps the class's weekday and time unless changed. */
    date: z.iso.date().optional().nullable(),
    weekday: z.enum(WEEKDAYS).optional().nullable(),
    startTime: timeOfDay,
    endTime: timeOfDay,
    expectedSize: z.number().int().min(1).max(2000),
    roomKind: z.enum(REQUEST_ROOM_KINDS),
    requestedRoomId: uuid.optional().nullable(),
    preferredBuildingId: uuid.optional().nullable(),
    equipment: z.array(z.string().regex(/^[a-z0-9_-]+$/)).max(10).default([]),
    reasonCategory: z.enum(REQUEST_REASONS),
    purpose: z.enum(REQUEST_PURPOSES),
    emergency: z.boolean().default(false),
    reason: z.string().trim().min(10, 'reason_required').max(1000),
    notes: z.string().trim().max(1000).optional().nullable(),
  })
  .refine((r) => r.startTime < r.endTime, { message: 'end_before_start', path: ['endTime'] })
  .refine((r) => r.kind !== 'one_off' || !!r.date, { message: 'date_required', path: ['date'] })
  .refine((r) => r.kind !== 'permanent' || !!r.sessionId, { message: 'session_required', path: ['sessionId'] });
export type RoomRequestInput = z.infer<typeof roomRequestInput>;

export const requestDecisionInput = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve'), roomId: uuid, note: z.string().trim().max(1000).optional().nullable() }),
  z.object({ decision: z.literal('reject'), note: z.string().trim().min(5, 'reason_required').max(1000) }),
  z.object({ decision: z.literal('offer_alternative'), roomId: uuid, note: z.string().trim().max(1000).optional().nullable() }),
]);

export const ACADEMIC_POINTS: Record<(typeof REQUEST_PURPOSES)[number], number> = { exam: 15, lab: 10, lecture: 8, other: 3 };

export type PriorityInput = {
  emergency: boolean;
  expectedSize: number;
  currentCapacity: number | null;
  currentRoomProblem: boolean;
  purpose: (typeof REQUEST_PURPOSES)[number];
  hoursUntilNeeded: number;
};
export type PriorityPart = { factor: 'emergency' | 'capacity' | 'current_room' | 'academic' | 'time'; points: number; detail: Record<string, number | string | boolean | null> };
export type Priority = { score: number; parts: PriorityPart[] };

export function priorityScore(p: PriorityInput): Priority {
  const ratio = p.currentCapacity && p.currentCapacity > 0 ? p.expectedSize / p.currentCapacity : null;
  const capacity = ratio === null ? 0 : Math.min(25, Math.round(Math.max(0, 50 * (ratio - 1))));
  const time = p.hoursUntilNeeded <= 48 ? 15 : p.hoursUntilNeeded <= 24 * 7 ? 8 : 0;
  const parts: PriorityPart[] = [
    { factor: 'emergency', points: p.emergency ? 40 : 0, detail: { emergency: p.emergency } },
    { factor: 'capacity', points: capacity, detail: { expected: p.expectedSize, capacity: p.currentCapacity, ratio: ratio === null ? null : Math.round(ratio * 100) / 100 } },
    { factor: 'current_room', points: p.currentRoomProblem ? 15 : 0, detail: { problem: p.currentRoomProblem } },
    { factor: 'academic', points: ACADEMIC_POINTS[p.purpose], detail: { purpose: p.purpose } },
    { factor: 'time', points: time, detail: { hours: Math.max(0, Math.round(p.hoursUntilNeeded)) } },
  ];
  return { score: parts.reduce((a, x) => a + x.points, 0), parts };
}

/** The order the review queue uses: higher score first, then earlier submission, then sequence. */
export function compareRequests(a: { priority: number; createdAt: string | Date; seq: number }, b: { priority: number; createdAt: string | Date; seq: number }) {
  if (a.priority !== b.priority) return b.priority - a.priority;
  const t = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  return t !== 0 ? t : a.seq - b.seq;
}
