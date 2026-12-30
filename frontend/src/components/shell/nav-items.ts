import type { Role } from '@modaragna/contracts';
import type { Messages } from '@/i18n/en';

export type NavKey = keyof Messages['nav'];
export type NavItem = { href: string; label: NavKey; icon: string };
export type NavGroup = { label: NavKey; items: NavItem[] };

const I = {
  today: { href: '/today', label: 'today', icon: 'home' },
  overview: { href: '/overview', label: 'overview', icon: 'home' },
  dashboard: { href: '/dashboard', label: 'dashboard', icon: 'home' },
  timetable: { href: '/timetable', label: 'timetable', icon: 'calendar' },
  myClasses: { href: '/timetable', label: 'myClasses', icon: 'calendar' },
  lectures: { href: '/lectures', label: 'lectures', icon: 'book' },
  recordings: { href: '/lectures', label: 'recordings', icon: 'mic' },
  ask: { href: '/ask', label: 'ask', icon: 'message' },
  attendance: { href: '/attendance', label: 'attendance', icon: 'check' },
  teaching: { href: '/teaching', label: 'teaching', icon: 'qr' },
  requests: { href: '/requests', label: 'requests', icon: 'inbox' },
  map: { href: '/map', label: 'map', icon: 'map' },
  twin: { href: '/twin', label: 'twin', icon: 'gauge' },
  rooms: { href: '/rooms', label: 'roomInsight', icon: 'chart' },
  campus: { href: '/campus', label: 'campus', icon: 'building' },
  cameras: { href: '/campus/cameras', label: 'cameras', icon: 'camera' },
  equipment: { href: '/equipment', label: 'equipment', icon: 'wrench' },
  maintenance: { href: '/maintenance', label: 'maintenance', icon: 'hammer' },
  energy: { href: '/energy', label: 'energy', icon: 'zap' },
  labAccess: { href: '/lab-access', label: 'labAccess', icon: 'flask' },
  incidents: { href: '/incidents', label: 'incidents', icon: 'siren' },
  patterns: { href: '/patterns', label: 'patterns', icon: 'activity' },
  assistant: { href: '/assistant', label: 'assistant', icon: 'message' },
  reports: { href: '/reports', label: 'reports', icon: 'file' },
  users: { href: '/users', label: 'users', icon: 'users' },
  departments: { href: '/departments', label: 'departments', icon: 'layers' },
  courses: { href: '/courses', label: 'courses', icon: 'book' },
  audit: { href: '/audit', label: 'audit', icon: 'shield' },
  notifications: { href: '/notifications', label: 'notifications', icon: 'bell' },
  settings: { href: '/settings', label: 'settings', icon: 'settings' },
} as const satisfies Record<string, NavItem>;

const ACCOUNT: NavGroup = { label: 'groupAccount', items: [I.notifications, I.settings] };

/** What each role sees in the navigation. Access itself is enforced by the services. */
const NAV: Record<Role, NavGroup[]> = {
  student: [
    { label: 'groupLearning', items: [I.today, I.timetable, I.lectures, I.ask, I.attendance] },
    { label: 'groupCampus', items: [I.map] },
  ],
  instructor: [
    { label: 'groupTeaching', items: [I.overview, I.teaching, I.timetable, I.recordings] },
    { label: 'groupServices', items: [I.map, I.requests, I.labAccess, I.maintenance] },
  ],
  teaching_assistant: [
    { label: 'groupTeaching', items: [I.overview, I.myClasses] },
    { label: 'groupServices', items: [I.map, I.requests, I.labAccess, I.maintenance] },
  ],
  administrator: [
    { label: 'groupMonitor', items: [I.dashboard, I.twin, I.map, I.rooms] },
    { label: 'groupAcademic', items: [I.timetable, I.courses, I.departments, I.requests] },
    { label: 'groupFacilities', items: [I.campus, I.equipment, I.maintenance] },
    { label: 'groupSecurity', items: [I.labAccess, I.incidents, I.patterns] },
    { label: 'groupAdmin', items: [I.users, I.audit, I.reports, I.assistant] },
  ],
  facility_manager: [
    { label: 'groupMonitor', items: [I.overview, I.twin, I.map, I.rooms] },
    { label: 'groupFacilities', items: [I.maintenance, I.energy, I.reports] },
  ],
  it_administrator: [
    { label: 'groupMonitor', items: [I.dashboard, I.map, I.patterns, I.reports] },
    { label: 'groupIt', items: [I.cameras, I.equipment, I.maintenance, I.assistant] },
    { label: 'groupSecurity', items: [I.users, I.labAccess, I.incidents, I.audit] },
  ],
};

export const navFor = (role: Role): NavGroup[] => [...NAV[role], ACCOUNT];

/** The everyday screens in the phone tab bar. The menu still holds everything. */
const TABS: Record<Role, NavItem[]> = {
  student: [I.today, I.timetable, I.attendance, I.lectures, I.map],
  instructor: [I.overview, I.teaching, I.timetable, I.recordings, I.requests],
  teaching_assistant: [I.overview, I.myClasses, I.requests, I.labAccess, I.map],
  administrator: [I.dashboard, I.twin, I.timetable, I.requests, I.incidents],
  facility_manager: [I.overview, I.twin, I.map, I.maintenance, I.energy],
  it_administrator: [I.dashboard, I.incidents, I.maintenance, I.cameras, I.users],
};
export const tabsFor = (role: Role): NavItem[] => TABS[role];

/** Names for the screens that open from a list, used at the end of the breadcrumb trail. */
export const DETAIL_CRUMB: [RegExp, NavKey][] = [
  [/^\/twin\/.+/, 'crumbBuilding'],
  [/^\/users\/.+/, 'crumbPerson'],
  [/^\/reports\/.+/, 'crumbReport'],
  [/^\/teaching\/.+/, 'crumbSession'],
  [/^\/lectures\/minutes\/.+/, 'crumbMinutes'],
  [/^\/lectures\/recordings\/.+/, 'crumbRecording'],
  [/^\/attendance\/scan/, 'crumbScan'],
];
