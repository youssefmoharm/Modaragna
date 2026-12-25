import type { Role } from '@modaragna/contracts';
import type { Messages } from '@/i18n/en';

export type NavKey = keyof Messages['nav'];
export type NavGroup = { label: NavKey; items: { href: string; label: NavKey; icon: string }[] };

/**
 * What each role sees in the navigation. Access itself is enforced by the services.
 * On phones the first five items become the tab bar, so everyday screens come first.
 */
export function navFor(role: Role): NavGroup[] {
  const account: NavGroup = {
    label: 'groupAccount',
    items: [
      { href: '/notifications', label: 'notifications', icon: 'bell' },
      { href: '/settings', label: 'settings', icon: 'settings' },
    ],
  };
  switch (role) {
    case 'student':
      return [
        {
          label: 'groupLearning',
          items: [
            { href: '/today', label: 'today', icon: 'sun' },
            { href: '/timetable', label: 'timetable', icon: 'calendar' },
            { href: '/lectures', label: 'lectures', icon: 'book' },
            { href: '/ask', label: 'ask', icon: 'message' },
            { href: '/attendance', label: 'attendance', icon: 'check' },
          ],
        },
        account,
      ];
    case 'instructor':
      return [
        {
          label: 'groupLearning',
          items: [
            { href: '/overview', label: 'overview', icon: 'home' },
            { href: '/teaching', label: 'teaching', icon: 'qr' },
            { href: '/lectures', label: 'recordings', icon: 'mic' },
            { href: '/timetable', label: 'timetable', icon: 'calendar' },
            { href: '/requests', label: 'requests', icon: 'inbox' },
            { href: '/lab-access', label: 'labAccess', icon: 'flask' },
            { href: '/maintenance', label: 'maintenance', icon: 'hammer' },
          ],
        },
        account,
      ];
    case 'teaching_assistant':
      return [
        {
          label: 'groupLearning',
          items: [
            { href: '/overview', label: 'overview', icon: 'home' },
            { href: '/timetable', label: 'myClasses', icon: 'calendar' },
            { href: '/requests', label: 'requests', icon: 'inbox' },
            { href: '/lab-access', label: 'labAccess', icon: 'flask' },
            { href: '/maintenance', label: 'maintenance', icon: 'hammer' },
          ],
        },
        account,
      ];
    case 'administrator':
      return [
        {
          label: 'groupCampus',
          items: [
            { href: '/dashboard', label: 'dashboard', icon: 'gauge' },
            { href: '/twin', label: 'twin', icon: 'map' },
            { href: '/timetable', label: 'timetable', icon: 'calendar' },
            { href: '/requests', label: 'requests', icon: 'inbox' },
            { href: '/incidents', label: 'incidents', icon: 'siren' },
            { href: '/lab-access', label: 'labAccess', icon: 'flask' },
            { href: '/rooms', label: 'roomInsight', icon: 'chart' },
            { href: '/maintenance', label: 'maintenance', icon: 'hammer' },
            { href: '/assistant', label: 'assistant', icon: 'message' },
            { href: '/patterns', label: 'patterns', icon: 'activity' },
            { href: '/reports', label: 'reports', icon: 'file' },
          ],
        },
        {
          label: 'groupAdmin',
          items: [
            { href: '/users', label: 'users', icon: 'users' },
            { href: '/departments', label: 'departments', icon: 'layers' },
            { href: '/courses', label: 'courses', icon: 'book' },
            { href: '/campus', label: 'campus', icon: 'building' },
            { href: '/equipment', label: 'equipment', icon: 'wrench' },
            { href: '/audit', label: 'audit', icon: 'shield' },
          ],
        },
        account,
      ];
    case 'facility_manager':
      return [
        {
          label: 'groupCampus',
          items: [
            { href: '/twin', label: 'twin', icon: 'map' },
            { href: '/energy', label: 'energy', icon: 'zap' },
            { href: '/rooms', label: 'roomInsight', icon: 'chart' },
            { href: '/maintenance', label: 'maintenance', icon: 'hammer' },
            { href: '/reports', label: 'reports', icon: 'file' },
          ],
        },
        account,
      ];
    case 'it_administrator':
      return [
        {
          label: 'groupIt',
          items: [
            { href: '/dashboard', label: 'dashboard', icon: 'gauge' },
            { href: '/incidents', label: 'incidents', icon: 'siren' },
            { href: '/maintenance', label: 'maintenance', icon: 'hammer' },
            { href: '/lab-access', label: 'labAccess', icon: 'flask' },
            { href: '/campus/cameras', label: 'cameras', icon: 'camera' },
            { href: '/equipment', label: 'equipment', icon: 'wrench' },
            { href: '/users', label: 'users', icon: 'users' },
            { href: '/audit', label: 'audit', icon: 'shield' },
            { href: '/assistant', label: 'assistant', icon: 'message' },
            { href: '/patterns', label: 'patterns', icon: 'activity' },
            { href: '/reports', label: 'reports', icon: 'file' },
          ],
        },
        account,
      ];
  }
}
