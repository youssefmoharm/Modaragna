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
  alarms: { href: '/alarms', label: 'alarms', icon: 'alert' },
  integrations: { href: '/integrations', label: 'integrations', icon: 'plug' },
  announcements: { href: '/announcements', label: 'announcements', icon: 'megaphone' },
  technicians: { href: '/maintenance/technicians', label: 'technicians', icon: 'hardhat' },
  reports: { href: '/reports', label: 'reports', icon: 'file' },
  users: { href: '/users', label: 'users', icon: 'users' },
  departments: { href: '/departments', label: 'departments', icon: 'layers' },
  courses: { href: '/courses', label: 'courses', icon: 'book' },
  audit: { href: '/audit', label: 'audit', icon: 'shield' },
  notifications: { href: '/notifications', label: 'notifications', icon: 'bell' },
  settings: { href: '/settings', label: 'settings', icon: 'settings' },
} as const satisfies Record<string, NavItem>;

const ACCOUNT: NavGroup = { label: 'groupSettings', items: [I.notifications, I.settings] };

/** What each role sees in the navigation. Access itself is enforced by the services. */
const NAV: Record<Role, NavGroup[]> = {
  student: [
    { label: 'groupOverview', items: [I.today, I.timetable] },
    { label: 'groupAttendance', items: [I.attendance, I.lectures, I.ask] },
    { label: 'groupBuildings', items: [I.map] },
  ],
  instructor: [
    { label: 'groupOverview', items: [I.overview, I.timetable] },
    { label: 'groupAttendance', items: [I.teaching, I.recordings] },
    { label: 'groupOperations', items: [I.requests, I.labAccess, I.maintenance] },
    { label: 'groupBuildings', items: [I.map] },
  ],
  teaching_assistant: [
    { label: 'groupOverview', items: [I.overview, I.myClasses] },
    { label: 'groupOperations', items: [I.requests, I.labAccess, I.maintenance] },
    { label: 'groupBuildings', items: [I.map] },
  ],
  administrator: [
    { label: 'groupOverview', items: [I.dashboard, I.alarms] },
    { label: 'groupAcademic', items: [I.timetable, I.courses, I.departments] },
    { label: 'groupOperations', items: [I.requests, I.maintenance, I.labAccess, I.incidents] },
    { label: 'groupBuildings', items: [I.twin, I.map, I.campus, I.equipment] },
    { label: 'groupReports', items: [I.reports, I.rooms, I.patterns, I.assistant] },
    { label: 'groupAdmin', items: [I.users, I.announcements, I.integrations, I.audit] },
  ],
  facility_manager: [
    { label: 'groupOverview', items: [I.overview, I.alarms] },
    { label: 'groupBuildings', items: [I.twin, I.map] },
    { label: 'groupOperations', items: [I.maintenance, I.technicians, I.energy] },
    { label: 'groupReports', items: [I.reports, I.rooms] },
  ],
  it_administrator: [
    { label: 'groupOverview', items: [I.dashboard, I.alarms] },
    { label: 'groupIt', items: [I.integrations, I.cameras, I.equipment, I.map] },
    { label: 'groupOperations', items: [I.maintenance, I.labAccess, I.incidents] },
    { label: 'groupReports', items: [I.reports, I.patterns, I.assistant] },
    { label: 'groupAdmin', items: [I.users, I.audit] },
  ],
};

export const navFor = (role: Role): NavGroup[] => [...NAV[role], ACCOUNT];

/** The everyday screens in the phone tab bar. The menu still holds everything. */
const TABS: Record<Role, NavItem[]> = {
  student: [I.today, I.timetable, I.attendance, I.lectures, I.map],
  instructor: [I.overview, I.teaching, I.timetable, I.recordings, I.requests],
  teaching_assistant: [I.overview, I.myClasses, I.requests, I.labAccess, I.map],
  administrator: [I.dashboard, I.alarms, I.timetable, I.requests, I.maintenance],
  facility_manager: [I.overview, I.alarms, I.maintenance, I.twin, I.energy],
  it_administrator: [I.dashboard, I.alarms, I.incidents, I.maintenance, I.integrations],
};
export const tabsFor = (role: Role): NavItem[] => TABS[role];

/** Names for the screens that open from a list, used at the end of the breadcrumb trail. */
export const DETAIL_CRUMB: [RegExp, NavKey][] = [
  [/^\/twin\/.+/, 'crumbBuilding'],
  [/^\/users\/.+/, 'crumbPerson'],
  [/^\/reports\/.+/, 'crumbReport'],
  [/^\/teaching\/courses\/.+/, 'crumbCourse'],
  [/^\/teaching\/.+/, 'crumbSession'],
  [/^\/timetable\/changes/, 'crumbChanges'],
  [/^\/alarms\/rules/, 'crumbRules'],
  [/^\/alarms\/.+/, 'crumbAlarm'],
  [/^\/maintenance\/analytics/, 'crumbAnalytics'],
  [/^\/maintenance\/technicians/, 'crumbTechnicians'],
  [/^\/maintenance\/.+/, 'crumbFault'],
  [/^\/lectures\/minutes\/.+/, 'crumbMinutes'],
  [/^\/lectures\/recordings\/.+/, 'crumbRecording'],
  [/^\/attendance\/scan/, 'crumbScan'],
];
