import type { Role } from '@modaragna/contracts';

/** The order of the role cards on the sign-in page, and of the blocks of seats in the hall beside them. */
export const DEMO_ROLES = ['student', 'instructor', 'teaching_assistant', 'administrator', 'facility_manager', 'it_administrator'] as const satisfies readonly Role[];
