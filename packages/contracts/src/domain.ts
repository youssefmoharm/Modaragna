import { z } from './zod.js';
import { ROLES } from './roles.js';

/* ---------- shared primitives ---------- */
export const uuid = z.uuid();
export const isoDate = z.iso.date();
export const isoDateTime = z.iso.datetime({ offset: true });
/** People paste emails with stray spaces or capitals; normalise before checking the format. */
export const universityEmail = z.preprocess((v) => (typeof v === 'string' ? v.trim().toLowerCase() : v), z.email().max(254));

/* ---------- users (FR1, FR2) ---------- */
export const roleSchema = z.enum(ROLES);
export const PASSWORD_RULES = { min: 10, max: 128 } as const;
export const passwordSchema = z
  .string()
  .min(PASSWORD_RULES.min, 'password_too_short')
  .max(PASSWORD_RULES.max, 'password_too_long')
  .refine((v) => /[A-Za-z]/.test(v) && /[0-9]/.test(v), 'password_needs_letter_and_digit');

export const loginRequest = z.object({ email: universityEmail, password: z.string().min(1).max(PASSWORD_RULES.max) });
export const resetRequest = z.object({ email: universityEmail });
export const resetConfirm = z.object({ token: z.string().min(20).max(200), password: passwordSchema });
export const changePasswordRequest = z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema });

/**
 * An access card number as readers and spreadsheets write it: letters and digits, in any case, with
 * spaces, colons or dashes between them. Stored one way, so "04:a2:1b:9c" and "04A21B9C" are the same card.
 */
export const cardNumber = z
  .string()
  .max(64)
  .transform((v) => v.replace(/[\s:-]/g, '').toUpperCase())
  .pipe(z.string().regex(/^[0-9A-Z]{4,32}$/, 'invalid_card_number'));

export const createUserRequest = z.object({
  email: universityEmail,
  fullName: z.string().trim().min(2).max(120),
  fullNameAr: z.string().trim().max(120).optional().nullable(),
  role: roleSchema,
  studentNumber: z.string().trim().max(32).optional().nullable(),
  cardNumber: cardNumber.optional().nullable(),
  departmentId: z.uuid().optional().nullable(),
});
export const updateUserRequest = createUserRequest.partial().extend({ active: z.boolean().optional() });

export const LOCKOUT = { attempts: 5, minutes: 15 } as const;
export const SESSION_IDLE_MINUTES = 30;

/* ---------- campus (FR3) ---------- */
export const SPACE_KINDS = ['classroom', 'laboratory', 'shared_area'] as const;
export const spaceKind = z.enum(SPACE_KINDS);
export const SPACE_STATUSES = ['available', 'unavailable'] as const;
export const SHARED_AREA_TYPES = ['library', 'corridor', 'cafeteria', 'lounge', 'entrance', 'waiting_area', 'other'] as const;
export const CAMERA_PURPOSES = ['occupancy', 'attendance'] as const;
export const cameraPurpose = z.enum(CAMERA_PURPOSES);

export const buildingInput = z.object({
  name: z.string().trim().min(1).max(80),
  nameAr: z.string().trim().max(80).optional().nullable(),
  code: z.string().trim().min(1).max(12),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  /** Position on the campus plan, 0..1000 units. */
  planX: z.number().min(0).max(1000),
  planY: z.number().min(0).max(1000),
  planW: z.number().min(10).max(400),
  planH: z.number().min(10).max(400),
  /** The department that owns the building; null for shared buildings (library, administration). */
  departmentId: uuid.optional().nullable(),
  /** Opening hours; null means the building has none, left out means they stay as they are. */
  hours: z
    .object({ days: z.array(z.enum(['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'])).min(1).max(7), opens: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time_format'), closes: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time_format') })
    .refine((h) => h.opens < h.closes, { message: 'end_before_start', path: ['closes'] })
    .optional()
    .nullable(),
});
export const spaceInput = z
  .object({
    buildingId: uuid,
    name: z.string().trim().min(1).max(80),
    nameAr: z.string().trim().max(80).optional().nullable(),
    kind: spaceKind,
    areaType: z.enum(SHARED_AREA_TYPES).optional().nullable(),
    floor: z.number().int().min(-5).max(60),
    capacity: z.number().int().min(1).max(5000),
    /** Defaults to the building's department. */
    departmentId: uuid.optional().nullable(),
    /** Only laboratories can be restricted: entry then follows the lab's access policies. */
    restricted: z.boolean().optional(),
    status: z.enum(SPACE_STATUSES).optional(),
    unavailableReason: z.string().trim().max(200).optional().nullable(),
  })
  .refine((s) => s.kind !== 'shared_area' || !!s.areaType, { message: 'area_type_required', path: ['areaType'] })
  .refine((s) => !s.restricted || s.kind === 'laboratory', { message: 'only_labs_restricted', path: ['restricted'] })
  .refine((s) => s.status !== 'unavailable' || !!s.unavailableReason, { message: 'reason_required', path: ['unavailableReason'] });

/* ---------- departments and equipment (Phase 1) ---------- */
export const departmentInput = z.object({
  code: z.string().trim().min(2).max(12).regex(/^[A-Z0-9-]+$/, 'code_format'),
  name: z.string().trim().min(2).max(120),
  nameAr: z.string().trim().max(120).optional().nullable(),
});
export const equipmentInput = z.object({
  code: z.string().trim().min(2).max(32).regex(/^[a-z0-9_-]+$/, 'code_format'),
  name: z.string().trim().min(2).max(80),
  nameAr: z.string().trim().max(80).optional().nullable(),
});
export const spaceEquipmentInput = z.object({
  items: z.array(z.object({ equipmentId: uuid, quantity: z.number().int().min(1).max(500) })).max(50),
});
export const cameraInput = z
  .object({
    spaceId: uuid,
    label: z.string().trim().min(1).max(60),
    purpose: cameraPurpose,
    streamUrl: z.string().trim().max(300).optional().nullable(),
  });

/* ---------- occupancy / twin (FR4, FR5) ---------- */
export const AREA_STATUSES = ['unavailable', 'empty', 'normal', 'near_full', 'full'] as const;
export type AreaStatus = (typeof AREA_STATUSES)[number];
export const COUNT_INTERVAL_SECONDS = 60;
export const OFFLINE_UNAVAILABLE_MINUTES = 3;
export const OFFLINE_ALERT_MINUTES = 10;
export const UNDERUSED_RATIO = 0.3;

/** Status thresholds used everywhere a count is shown against capacity (FR 5.2). */
export function areaStatus(count: number | null, capacity: number): AreaStatus {
  if (count === null) return 'unavailable';
  if (count <= 0) return 'empty';
  const r = count / capacity;
  if (r > 1) return 'full';
  if (r >= 0.85) return 'near_full';
  return 'normal';
}

/* ---------- prediction (FR6) ---------- */
export const LOW_CONFIDENCE_DAYS = 14;

/* ---------- energy (FR7) ---------- */
export const RECOMMENDATION_KINDS = ['reduce_cooling_lighting', 'prepare_additional_cooling'] as const;
export const RECOMMENDATION_STATUSES = ['open', 'accepted', 'dismissed'] as const;
export const thresholdsInput = z
  .object({ lowPercent: z.number().int().min(1).max(99), highPercent: z.number().int().min(1).max(100) })
  .refine((t) => t.lowPercent < t.highPercent, { message: 'low_must_be_below_high', path: ['lowPercent'] });

/* ---------- lectures (FR8, FR9, FR10) ---------- */
/** Recordings, and slides as PDF. */
export const RECORDING_FORMATS = ['mp3', 'mp4', 'wav', 'm4a', 'pdf'] as const;
export const MAX_RECORDING_BYTES = 2 * 1024 * 1024 * 1024;
/** Slides are read in memory. */
export const MAX_SLIDES_BYTES = 100 * 1024 * 1024;
export const RECORDING_STATUSES = ['uploaded', 'processing', 'ready', 'failed'] as const;
export type RecordingStatus = (typeof RECORDING_STATUSES)[number];
export const MIN_QUIZ_QUESTIONS = 5;

export const quizQuestion = z.object({
  question: z.string().min(1).max(500),
  options: z.array(z.string().min(1).max(200)).min(2).max(6),
  answerIndex: z.number().int().min(0),
});
export const minutesContent = z.object({
  summary: z.string().min(1).max(20000),
  keyConcepts: z.array(z.string().min(1).max(300)).max(50),
  actionItems: z.array(z.string().min(1).max(300)).max(50),
  quiz: z.array(quizQuestion).min(MIN_QUIZ_QUESTIONS).max(30),
});
export type MinutesContent = z.infer<typeof minutesContent>;

export const askRequest = z.object({ question: z.string().trim().min(3).max(500), courseId: uuid.optional() });
export const NO_ANSWER = 'no_answer_found';

/* ---------- notifications (FR12) ---------- */
export const NOTIFICATION_TYPES = [
  'camera_offline',
  'minutes_ready',
  'energy_recommendation',
  'occupancy_forecast_high',
  'timetable_change',
  'room_request',
  'lab_access_alert',
  'lab_access_grant',
  'maintenance',
  'pattern_alert',
  'smart_alarm',
  'announcement',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export const NOTIFICATION_RETENTION_DAYS = 30;

/* ---------- timetable (FR14) ---------- */
export const WEEKDAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'] as const;
export const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time_format');
export const sessionInput = z
  .object({
    courseId: uuid,
    instructorId: uuid,
    roomId: uuid,
    weekday: z.enum(WEEKDAYS),
    startTime: timeOfDay,
    endTime: timeOfDay,
  })
  .refine((s) => s.startTime < s.endTime, { message: 'end_before_start', path: ['endTime'] });
export const simulationInput = z
  .object({ sessionId: uuid, roomId: uuid, weekday: z.enum(WEEKDAYS), startTime: timeOfDay, endTime: timeOfDay })
  .refine((s) => s.startTime < s.endTime, { message: 'end_before_start', path: ['endTime'] });

/** Calls off one date of a weekly class. The weekly class itself stays. */
export const cancellationInput = z.object({ date: z.iso.date(), reason: z.string().trim().min(5, 'reason_required').max(500) });

/* ---------- attendance (FR15) ---------- */
export const ATTENDANCE_METHODS = ['face_recognition', 'qr_code', 'instructor_correction'] as const;
export const ATTENDANCE_STATUSES = ['present', 'late', 'absent'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
/** Checking in later than this after the start counts as late. ATTENDANCE_LATE_MINUTES changes it. */
export const LATE_AFTER_MINUTES = 15;
export const QR_ROTATION_SECONDS = 30;
/** A code stays valid for one extra rotation so a student scanning at the boundary is not refused. */
export const QR_GRACE_SECONDS = 30;
export const submitQrRequest = z.object({ sessionOccurrenceId: uuid, code: z.string().trim().min(6).max(200) });
export const correctionRequest = z.object({
  status: z.enum(ATTENDANCE_STATUSES),
  reason: z.string().trim().min(5, 'reason_required').max(500),
});
export const ATTENDANCE_FAILURES = [
  'not_enrolled',
  'expired_code',
  'invalid_code',
  'wrong_session',
  'duplicate',
  'session_not_open',
  'camera_room',
] as const;

/** Which notification types each role can receive (drives the settings page, FR 12.3). */
export const NOTIFICATION_TYPES_BY_ROLE: Record<(typeof ROLES)[number], readonly NotificationType[]> = {
  student: ['timetable_change', 'announcement'],
  instructor: ['minutes_ready', 'timetable_change', 'room_request', 'lab_access_grant', 'maintenance', 'announcement'],
  teaching_assistant: ['timetable_change', 'room_request', 'lab_access_grant', 'maintenance', 'announcement'],
  administrator: ['smart_alarm', 'occupancy_forecast_high', 'room_request', 'lab_access_grant', 'maintenance', 'pattern_alert', 'announcement'],
  facility_manager: ['smart_alarm', 'energy_recommendation', 'occupancy_forecast_high', 'maintenance', 'pattern_alert', 'announcement'],
  it_administrator: ['smart_alarm', 'camera_offline', 'lab_access_alert', 'maintenance', 'pattern_alert', 'announcement'],
};

/* ---------- laboratory access (smart campus phase 3) ---------- */
export const LAB_DENIAL_RULES = ['inactive_account', 'lab_unavailable', 'outside_hours', 'ta_needs_grant', 'other_department', 'role_not_permitted'] as const;
export const labPolicyInput = z
  .object({
    accessDays: z.array(z.enum(['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'])).min(1).max(7),
    openTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time_format'),
    closeTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, 'time_format'),
  })
  .refine((p) => p.openTime < p.closeTime, { message: 'end_before_start', path: ['closeTime'] });
export const labGrantInput = z
  .object({
    spaceId: uuid,
    userId: uuid,
    reason: z.string().trim().min(5, 'reason_required').max(1000),
    validFrom: z.iso.datetime({ offset: true }).optional().nullable(),
    /** Leave empty for permanent access. */
    validUntil: z.iso.datetime({ offset: true }).optional().nullable(),
  })
  .refine((g) => !g.validUntil || !g.validFrom || g.validUntil > g.validFrom, { message: 'end_before_start', path: ['validUntil'] });
export const labGrantRequestInput = z.object({ spaceId: uuid, reason: z.string().trim().min(10, 'reason_required').max(1000) });
export const labGrantDecisionInput = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve'), validUntil: z.iso.datetime({ offset: true }).optional().nullable(), note: z.string().trim().max(1000).optional().nullable() }),
  z.object({ decision: z.literal('reject'), note: z.string().trim().min(5, 'reason_required').max(1000) }),
]);
export const incidentActionInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('note'), text: z.string().trim().min(3).max(2000) }),
  z.object({ action: z.literal('acknowledged'), text: z.string().trim().max(2000).optional().nullable() }),
  z.object({ action: z.literal('investigating'), text: z.string().trim().max(2000).optional().nullable() }),
  z.object({ action: z.literal('resolved'), text: z.string().trim().min(5, 'reason_required').max(2000) }),
  z.object({ action: z.literal('reopened'), text: z.string().trim().max(2000).optional().nullable() }),
]);
