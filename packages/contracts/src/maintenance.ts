/**
 * Maintenance: categories, workflow, priority and deadlines.
 *
 * The person who reports a fault answers three plain questions; the backend turns the answers into a
 * score with a fixed, published formula, so a priority can always be explained:
 *
 *   score = S + min(20, people ÷ 5) + D + R + U
 *
 *   S  safety impact: danger 60, possible risk 20, none 0
 *   D  disruption: work stopped 25, partly affected 10, none 0
 *   R  where it is: laboratory 10, classroom 8, shared area 5
 *   U  urgency: a class is booked in the room within 24 hours 10
 *
 *   emergency  any danger, or 75 and more
 *   high       45 and more
 *   medium     20 and more
 *   low        below 20
 */
import { z } from './zod.js';
import { uuid } from './domain.js';

export const MAINTENANCE_CATEGORIES = ['electrical', 'air_conditioning', 'furniture', 'classroom_equipment', 'network', 'plumbing', 'lab_equipment', 'general'] as const;
export type MaintenanceCategory = (typeof MAINTENANCE_CATEGORIES)[number];
export const MAINTENANCE_PRIORITIES = ['low', 'medium', 'high', 'emergency'] as const;
export type MaintenancePriority = (typeof MAINTENANCE_PRIORITIES)[number];
export const MAINTENANCE_STATUSES = ['reported', 'reviewed', 'assigned', 'in_progress', 'resolved', 'closed'] as const;
export type MaintenanceStatus = (typeof MAINTENANCE_STATUSES)[number];
export const SAFETY_IMPACTS = ['none', 'possible', 'danger'] as const;
export const DISRUPTIONS = ['none', 'partial', 'stopped'] as const;

/** The only moves the backend accepts. Reopening sends a ticket back to be reviewed again. */
export const MAINTENANCE_TRANSITIONS: Record<MaintenanceStatus, readonly MaintenanceStatus[]> = {
  reported: ['reviewed'],
  reviewed: ['assigned'],
  assigned: ['in_progress'],
  in_progress: ['resolved'],
  resolved: ['closed', 'reviewed'],
  closed: ['reviewed'],
};
export const canMoveTicket = (from: MaintenanceStatus, to: MaintenanceStatus): boolean => MAINTENANCE_TRANSITIONS[from].includes(to);
export const isOpenTicket = (s: MaintenanceStatus): boolean => s !== 'resolved' && s !== 'closed';

/** Hours to a fix, counted from the report (or from reopening). */
export const MAINTENANCE_TARGET_HOURS: Record<MaintenancePriority, number> = { emergency: 4, high: 24, medium: 72, low: 168 };
/** A reminder goes out when this share of the time is left. */
export const MAINTENANCE_WARN_SHARE = 0.25;

export type MaintenanceImpact = {
  safety: (typeof SAFETY_IMPACTS)[number];
  affectedPeople: number;
  disruption: (typeof DISRUPTIONS)[number];
  spaceKind: string;
  classWithinDay: boolean;
};
export type MaintenanceScorePart = { factor: 'safety' | 'people' | 'disruption' | 'place' | 'urgency'; points: number };

export function maintenanceScore(i: MaintenanceImpact): { score: number; priority: MaintenancePriority; parts: MaintenanceScorePart[] } {
  const parts: MaintenanceScorePart[] = [
    { factor: 'safety', points: { danger: 60, possible: 20, none: 0 }[i.safety] },
    { factor: 'people', points: Math.min(20, Math.floor(Math.max(0, i.affectedPeople) / 5)) },
    { factor: 'disruption', points: { stopped: 25, partial: 10, none: 0 }[i.disruption] },
    { factor: 'place', points: i.spaceKind === 'laboratory' ? 10 : i.spaceKind === 'classroom' ? 8 : 5 },
    { factor: 'urgency', points: i.classWithinDay ? 10 : 0 },
  ];
  const score = parts.reduce((a, p) => a + p.points, 0);
  const priority = i.safety === 'danger' || score >= 75 ? 'emergency' : score >= 45 ? 'high' : score >= 20 ? 'medium' : 'low';
  return { score, priority, parts };
}

export const maintenanceInput = z.object({
  spaceId: uuid,
  equipmentId: uuid.optional().nullable(),
  title: z.string().trim().min(3).max(140),
  description: z.string().trim().min(5).max(2000),
  category: z.enum(MAINTENANCE_CATEGORIES),
  safety: z.enum(SAFETY_IMPACTS).default('none'),
  affectedPeople: z.number().int().min(0).max(20000).default(0),
  disruption: z.enum(DISRUPTIONS).default('none'),
});

const reason = (min: number, max = 2000) => z.string().trim().min(min, 'reason_required').max(max);
export const maintenanceActionInput = z.discriminatedUnion('action', [
  /** Reviewing may correct the priority; a change needs a reason, because deadlines follow from it. */
  z.object({ action: z.literal('review'), priority: z.enum(MAINTENANCE_PRIORITIES).optional(), category: z.enum(MAINTENANCE_CATEGORIES).optional(), text: z.string().trim().max(2000).optional().nullable() }),
  z.object({ action: z.literal('assign'), technicianId: uuid, text: z.string().trim().max(2000).optional().nullable() }),
  z.object({ action: z.literal('start'), text: z.string().trim().max(2000).optional().nullable() }),
  z.object({ action: z.literal('resolve'), text: reason(5) }),
  z.object({ action: z.literal('close'), text: z.string().trim().max(2000).optional().nullable() }),
  z.object({ action: z.literal('reopen'), text: reason(5) }),
  z.object({ action: z.literal('prioritise'), priority: z.enum(MAINTENANCE_PRIORITIES), text: reason(5) }),
  z.object({ action: z.literal('comment'), text: reason(2), internal: z.boolean().default(false) }),
]);
export type MaintenanceAction = z.infer<typeof maintenanceActionInput>;

export const technicianInput = z.object({
  fullName: z.string().trim().min(2).max(120),
  fullNameAr: z.string().trim().max(120).optional().nullable(),
  trade: z.enum(MAINTENANCE_CATEGORIES),
  phone: z.string().trim().max(40).regex(/^[+\d\s()-]*$/, 'phone_format').optional().nullable(),
  /** A staff account, when the technician has one: they are then told in the app. */
  userId: uuid.optional().nullable(),
  active: z.boolean().default(true),
});

export const MAINTENANCE_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_MAINTENANCE_PHOTO_BYTES = 3 * 1024 * 1024;
export const MAX_MAINTENANCE_PHOTOS = 4;

/** A fault reported this many times for one room and item within REPEAT_FAULT_DAYS raises a repeat-fault alert. */
export const REPEAT_FAULT_COUNT = 3;
export const REPEAT_FAULT_DAYS = 30;
export const maintenanceReference = (n: number): string => `MT-${String(n).padStart(5, '0')}`;
