/**
 * Smart Alarm: the events services report, the rules that turn them into alarms, and who may act.
 *
 * A service reports what happened as an event; it never decides who is told. The notification service
 * owns the alarms: it checks that the event comes from the right service, applies the rule below (an
 * administrator can change the settings of a rule), joins repeats into one alarm, tells the responsible
 * roles, escalates when nobody answers, and keeps the history.
 */
import { z } from './zod.js';
import { uuid } from './domain.js';
import type { Role } from './roles.js';
import type { ServiceName } from './services.js';

export const ALARM_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type AlarmSeverity = (typeof ALARM_SEVERITIES)[number];
export const severityRank = (s: AlarmSeverity): number => ALARM_SEVERITIES.indexOf(s);

export const ALARM_CATEGORIES = ['timetable', 'room', 'occupancy', 'maintenance', 'lab_access', 'system'] as const;
export type AlarmCategory = (typeof ALARM_CATEGORIES)[number];

export const ALARM_STATUSES = ['detected', 'active', 'acknowledged', 'investigating', 'resolved', 'closed'] as const;
export type AlarmStatus = (typeof ALARM_STATUSES)[number];
export const OPEN_ALARM_STATUSES = ['detected', 'active', 'acknowledged', 'investigating'] as const;
export const isOpenAlarm = (s: AlarmStatus): boolean => (OPEN_ALARM_STATUSES as readonly string[]).includes(s);

/** Staff see and work the alarms of their own field. The administrator sees all of them. */
export const ALARM_ACCESS: Partial<Record<Role, readonly AlarmCategory[]>> = {
  administrator: ALARM_CATEGORIES,
  facility_manager: ['occupancy', 'maintenance', 'room'],
  it_administrator: ['lab_access', 'system', 'occupancy', 'maintenance'],
};
export const alarmCategoriesFor = (role: Role): readonly AlarmCategory[] => ALARM_ACCESS[role] ?? [];
export const ALARM_TEAMS = ['administrator', 'facility_manager', 'it_administrator'] as const;
export type AlarmTeam = (typeof ALARM_TEAMS)[number];

export type AlarmRule = {
  /** The only service allowed to report this event. */
  source: ServiceName;
  category: AlarmCategory;
  severity: AlarmSeverity;
  /** true: the reporting service grades it (an emergency ticket and a high-priority one are the same event). */
  gradedBySource?: boolean;
  /** For events that carry a number: the value at which each severity starts. Below the lowest there is no alarm. */
  thresholds?: Partial<Record<AlarmSeverity, number>>;
  roles: readonly AlarmTeam[];
  /** Minutes without an acknowledgement before it goes to `escalateTo`. null: never. */
  escalateAfterMinutes: number | null;
  escalateTo: readonly AlarmTeam[];
  /** For news rather than problems: resolved by itself after this many hours. */
  autoResolveHours?: number;
};

const team = (...r: AlarmTeam[]) => r;
export const ALARM_RULES = {
  'timetable.session_changed': { source: 'timetable', category: 'timetable', severity: 'low', roles: team(), escalateAfterMinutes: null, escalateTo: team(), autoResolveHours: 24 },
  'timetable.session_cancelled': { source: 'timetable', category: 'timetable', severity: 'medium', roles: team(), escalateAfterMinutes: null, escalateTo: team(), autoResolveHours: 24 },
  'timetable.room_unavailable': { source: 'timetable', category: 'timetable', severity: 'high', roles: team('administrator'), escalateAfterMinutes: 120, escalateTo: team('administrator') },
  'timetable.over_capacity': { source: 'timetable', category: 'room', severity: 'medium', roles: team('administrator'), escalateAfterMinutes: null, escalateTo: team() },
  'room.booking_conflicts': { source: 'timetable', category: 'room', severity: 'medium', thresholds: { medium: 3, high: 6 }, roles: team('administrator'), escalateAfterMinutes: null, escalateTo: team() },
  'room.unauthorised_request': { source: 'timetable', category: 'room', severity: 'low', thresholds: { low: 1, medium: 3 }, roles: team('administrator'), escalateAfterMinutes: null, escalateTo: team(), autoResolveHours: 72 },
  'occupancy.over_threshold': { source: 'occupancy', category: 'occupancy', severity: 'high', thresholds: { medium: 90, high: 100, critical: 120 }, roles: team('facility_manager'), escalateAfterMinutes: 15, escalateTo: team('administrator') },
  'occupancy.unusual': { source: 'occupancy', category: 'occupancy', severity: 'medium', roles: team('facility_manager'), escalateAfterMinutes: null, escalateTo: team() },
  'occupancy.sensor_offline': { source: 'occupancy', category: 'occupancy', severity: 'medium', roles: team('it_administrator'), escalateAfterMinutes: 240, escalateTo: team('administrator') },
  'maintenance.urgent': { source: 'campus', category: 'maintenance', severity: 'high', gradedBySource: true, roles: team('facility_manager', 'it_administrator'), escalateAfterMinutes: 30, escalateTo: team('administrator') },
  'maintenance.overdue': { source: 'campus', category: 'maintenance', severity: 'high', gradedBySource: true, roles: team('facility_manager'), escalateAfterMinutes: 240, escalateTo: team('administrator') },
  'maintenance.repeat_fault': { source: 'campus', category: 'maintenance', severity: 'medium', roles: team('facility_manager', 'it_administrator', 'administrator'), escalateAfterMinutes: null, escalateTo: team() },
  'lab.incident': { source: 'campus', category: 'lab_access', severity: 'medium', gradedBySource: true, roles: team('it_administrator'), escalateAfterMinutes: 60, escalateTo: team('administrator') },
  'lab.grant_expiring': { source: 'campus', category: 'lab_access', severity: 'low', roles: team('administrator'), escalateAfterMinutes: null, escalateTo: team() },
  'system.service_down': { source: 'notification', category: 'system', severity: 'critical', roles: team('it_administrator'), escalateAfterMinutes: 10, escalateTo: team('administrator') },
  'system.events_stuck': { source: 'notification', category: 'system', severity: 'high', roles: team('it_administrator'), escalateAfterMinutes: 60, escalateTo: team('administrator') },
  'system.email_failing': { source: 'notification', category: 'system', severity: 'high', roles: team('it_administrator'), escalateAfterMinutes: 120, escalateTo: team('administrator') },
  'system.processing_failed': { source: 'minutes', category: 'system', severity: 'medium', roles: team('it_administrator'), escalateAfterMinutes: null, escalateTo: team(), autoResolveHours: 72 },
} as const satisfies Record<string, AlarmRule>;
export type AlarmEventType = keyof typeof ALARM_RULES;
export const ALARM_EVENT_TYPES = Object.keys(ALARM_RULES) as [AlarmEventType, ...AlarmEventType[]];

/** Escalation goes out at most this many times, so an ignored alarm cannot message people for ever. */
export const MAX_ESCALATIONS = 2;
/** The same condition coming back within this time continues the old alarm instead of starting a new one. */
export const ALARM_FLAP_MINUTES = 10;

const param = z.union([z.string().max(400), z.number()]);
export const domainEvent = z.object({
  /** Chosen by the sender and kept on every retry: the same event is counted once. */
  id: uuid,
  type: z.enum(ALARM_EVENT_TYPES),
  /** `cleared` says the condition is over; the open alarm is resolved by the system. */
  phase: z.enum(['raised', 'cleared']).default('raised'),
  occurredAt: z.iso.datetime({ offset: true }),
  /** Names the condition, for example one area or one ticket. One open alarm per type and key. */
  key: z.string().min(1).max(200),
  severity: z.enum(ALARM_SEVERITIES).optional(),
  value: z.number().optional(),
  params: z.record(z.string(), param).default({}),
  buildingId: uuid.optional().nullable(),
  spaceId: uuid.optional().nullable(),
  place: z.string().max(200).optional().nullable(),
  placeAr: z.string().max(200).optional().nullable(),
  link: z.string().max(300).startsWith('/').optional().nullable(),
  /** From a simulated source, which every screen then says. */
  simulated: z.boolean().default(false),
  /** Roles the service has already told directly, so the alarm does not tell them twice. */
  informed: z.array(z.enum(ALARM_TEAMS)).default([]),
});
export type DomainEvent = z.infer<typeof domainEvent>;
export type DomainEventInput = Omit<z.input<typeof domainEvent>, 'id' | 'occurredAt'> & { id?: string; occurredAt?: string };

const text = (min: number) => z.string().trim().min(min, 'reason_required').max(2000);
export const alarmActionInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('acknowledge'), text: z.string().trim().max(2000).optional().nullable() }),
  z.object({ action: z.literal('investigate'), text: z.string().trim().max(2000).optional().nullable() }),
  z.object({ action: z.literal('note'), text: text(3) }),
  z.object({ action: z.literal('assign'), team: z.enum(ALARM_TEAMS), userId: uuid.optional().nullable(), text: z.string().trim().max(2000).optional().nullable() }),
  z.object({ action: z.literal('escalate'), severity: z.enum(ALARM_SEVERITIES), text: text(5) }),
  z.object({ action: z.literal('resolve'), text: text(5) }),
  z.object({ action: z.literal('close'), text: z.string().trim().max(2000).optional().nullable() }),
  z.object({ action: z.literal('reopen'), text: text(5) }),
]);
export type AlarmAction = z.infer<typeof alarmActionInput>;

/** Where each action may start from and where it leads. `null` keeps the status. */
export const ALARM_ACTIONS: Record<AlarmAction['action'], { from: readonly AlarmStatus[]; to: AlarmStatus | null }> = {
  acknowledge: { from: ['detected', 'active'], to: 'acknowledged' },
  investigate: { from: ['acknowledged'], to: 'investigating' },
  note: { from: ALARM_STATUSES, to: null },
  assign: { from: OPEN_ALARM_STATUSES, to: null },
  escalate: { from: OPEN_ALARM_STATUSES, to: null },
  resolve: { from: ['acknowledged', 'investigating'], to: 'resolved' },
  close: { from: ['resolved'], to: 'closed' },
  reopen: { from: ['resolved'], to: 'investigating' },
};

export const alarmRuleInput = z
  .object({
    enabled: z.boolean(),
    severity: z.enum(ALARM_SEVERITIES),
    thresholds: z.partialRecord(z.enum(ALARM_SEVERITIES), z.number().min(0).max(1000)).optional().nullable(),
    roles: z.array(z.enum(ALARM_TEAMS)).max(3),
    escalateAfterMinutes: z.number().int().min(1).max(10080).nullable(),
    escalateTo: z.array(z.enum(ALARM_TEAMS)).max(3),
  })
  .refine((r) => r.escalateAfterMinutes === null || r.escalateTo.length > 0, { message: 'escalation_needs_role', path: ['escalateTo'] })
  .refine((r) => {
    const t = ALARM_SEVERITIES.flatMap((s) => (r.thresholds?.[s] === undefined ? [] : [r.thresholds[s]!]));
    return t.every((v, i) => i === 0 || v > t[i - 1]!);
  }, { message: 'thresholds_must_rise', path: ['thresholds'] });
export type AlarmRuleSettings = z.infer<typeof alarmRuleInput>;

/** The severity a number stands for, or null when it is below every threshold. */
export function severityFor(value: number, thresholds: Partial<Record<AlarmSeverity, number>>): AlarmSeverity | null {
  let hit: AlarmSeverity | null = null;
  for (const s of ALARM_SEVERITIES) if (thresholds[s] !== undefined && value >= thresholds[s]!) hit = s;
  return hit;
}

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time_format');
/** Personal settings. Critical alarms ignore all of them. */
export const alertSettingsInput = z
  .object({
    minSeverity: z.enum(['low', 'medium', 'high']),
    mutedCategories: z.array(z.enum(ALARM_CATEGORIES)).max(ALARM_CATEGORIES.length),
    quietFrom: clock.nullable(),
    quietTo: clock.nullable(),
  })
  .refine((s) => (s.quietFrom === null) === (s.quietTo === null) && (s.quietFrom === null || s.quietFrom !== s.quietTo), { message: 'quiet_hours_pair', path: ['quietTo'] });
export type AlertSettings = z.infer<typeof alertSettingsInput>;

/** Minutes until quiet hours end, or 0 outside them. The range may cross midnight. */
export function quietMinutesLeft(nowMin: number, from: string | null, to: string | null): number {
  if (!from || !to) return 0;
  const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const [a, b] = [min(from), min(to)];
  const inside = a < b ? nowMin >= a && nowMin < b : nowMin >= a || nowMin < b;
  return inside ? (b - nowMin + 1440) % 1440 : 0;
}

/* ---------- announcements ---------- */
export const announcementInput = z
  .object({
    title: z.string().trim().min(3).max(140),
    titleAr: z.string().trim().max(140).optional().nullable(),
    body: z.string().trim().min(5).max(4000),
    bodyAr: z.string().trim().max(4000).optional().nullable(),
    /** Empty means everyone. */
    audience: z.array(z.enum(['student', 'instructor', 'teaching_assistant', 'administrator', 'facility_manager', 'it_administrator'])).max(6),
    important: z.boolean().default(false),
    expiresOn: z.iso.date().optional().nullable(),
  });

/* ---------- integrations ---------- */
export const INTEGRATION_STATES = ['connected', 'simulated', 'not_configured', 'unavailable'] as const;
export type IntegrationState = (typeof INTEGRATION_STATES)[number];
export type Integration = { key: string; state: IntegrationState; checkedAt: string; detail?: Record<string, string | number> };
