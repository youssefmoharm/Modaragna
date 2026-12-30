/**
 * Roles and the permission matrix (FR 2.2, 2.3, 2.4, 13.6).
 * This is the single source of truth: services enforce it, the web app uses it
 * only to decide which navigation to show.
 */
export const ROLES = ['student', 'instructor', 'teaching_assistant', 'administrator', 'facility_manager', 'it_administrator'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = {
  /* Accounts, departments and the campus structure belong to the administrator; IT can read accounts (Phase 1 split). */
  'users.manage': ['administrator'],
  'users.read': ['administrator', 'it_administrator'],
  'departments.manage': ['administrator'],
  'courses.assign': ['administrator'],
  'audit.read': ['administrator', 'it_administrator'],
  'campus.read': ['student', 'instructor', 'teaching_assistant', 'administrator', 'facility_manager', 'it_administrator'],
  'campus.manage': ['administrator'],
  'equipment.manage': ['administrator', 'it_administrator'],
  'cameras.manage': ['it_administrator'],
  'occupancy.read': ['administrator', 'facility_manager', 'it_administrator'],
  'twin.read': ['administrator', 'facility_manager'],
  'prediction.read': ['administrator', 'facility_manager'],
  'energy.read': ['facility_manager'],
  'energy.decide': ['facility_manager'],
  'energy.configure': ['facility_manager'],
  'energy.upload': ['facility_manager'],
  'lecture.manage': ['instructor'],
  'minutes.edit': ['instructor'],
  'minutes.read': ['student', 'instructor'],
  'search.ask': ['student'],
  'notifications.own': ['student', 'instructor', 'teaching_assistant', 'administrator', 'facility_manager', 'it_administrator'],
  'reports.read': ['administrator', 'facility_manager', 'it_administrator'],
  'timetable.read': ['student', 'instructor', 'teaching_assistant', 'administrator'],
  'timetable.manage': ['administrator'],
  /* Room change and reservation requests: teaching staff ask, the administrator decides. */
  'requests.submit': ['instructor', 'teaching_assistant'],
  'requests.review': ['administrator'],
  /* Room utilisation and room-level forecasts (phase 4). Headcounts only, never names. */
  'rooms.insight': ['administrator', 'facility_manager'],
  /* Campus operations dashboard (phase 5): the administrator sees everything, IT the same figures for its work. */
  'dashboard.read': ['administrator', 'it_administrator'],
  /* Maintenance: staff report faults; facility managers, IT and the administrator work them. */
  'maintenance.report': ['instructor', 'teaching_assistant', 'administrator', 'facility_manager', 'it_administrator'],
  'maintenance.manage': ['facility_manager', 'it_administrator', 'administrator'],
  /* Who the technicians are: the people who run the facilities and the administrator. */
  'technicians.manage': ['facility_manager', 'administrator'],
  /* Smart alarms: each role works the categories in ALARM_ACCESS; only the administrator changes the rules. */
  'alarms.read': ['administrator', 'facility_manager', 'it_administrator'],
  'alarms.manage': ['administrator', 'facility_manager', 'it_administrator'],
  'alarms.configure': ['administrator'],
  'announcements.manage': ['administrator'],
  'integrations.read': ['administrator', 'it_administrator'],
  /* Administrator assistant (phase 6): answers only from records the asker may already read. */
  'assistant.ask': ['administrator', 'it_administrator'],
  /* Laboratory access (phase 3). Door events are simulated until hardware is integrated. */
  'labaccess.attempt': ['instructor', 'teaching_assistant'],
  'labaccess.request': ['instructor'],
  'labaccess.grant': ['administrator'],
  'labaccess.policy': ['administrator'],
  'labaccess.read': ['administrator', 'it_administrator'],
  'labaccess.simulate': ['it_administrator'],
  'labaccess.readers': ['it_administrator'],
  'incidents.read': ['administrator', 'it_administrator'],
  'incidents.manage': ['it_administrator'],
  'attendance.submit': ['student'],
  'attendance.own': ['student'],
  'attendance.session': ['instructor'],
  /* Attendance of the whole campus, per course and week. Never per student. */
  'attendance.overview': ['administrator'],
  'simulator.control': ['it_administrator'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role | undefined | null, permission: Permission): boolean {
  if (!role) return false;
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

/** Which report types each role may view and export (FR 13.6). */
export const REPORT_TYPES = ['utilization', 'rooms', 'attendance', 'timetable', 'maintenance', 'operations', 'energy', 'prediction_accuracy', 'privacy'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export const REPORT_ACCESS: Record<ReportType, readonly Role[]> = {
  utilization: ['administrator', 'facility_manager'],
  /* Share of teaching time booked and seats filled, per room. Headcounts only. */
  rooms: ['administrator', 'facility_manager'],
  /* Per course, never per student. */
  attendance: ['administrator'],
  timetable: ['administrator'],
  maintenance: ['administrator', 'facility_manager', 'it_administrator'],
  /* Smart alarms, limited to the categories the reader works with. */
  operations: ['administrator', 'facility_manager', 'it_administrator'],
  energy: ['administrator', 'facility_manager'],
  prediction_accuracy: ['administrator', 'facility_manager'],
  privacy: ['it_administrator'],
};
export function canViewReport(role: Role | undefined | null, type: ReportType): boolean {
  return !!role && REPORT_ACCESS[type].includes(role);
}
