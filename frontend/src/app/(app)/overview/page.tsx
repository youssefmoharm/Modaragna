import type { Metadata } from 'next';
import { requireRole } from '@/lib/session';
import { FacilityHome } from '@/components/home/facility-home';
import { InstructorHome } from '@/components/home/instructor-home';
import { TaHome } from '@/components/home/ta-home';

export const metadata: Metadata = { title: 'Overview' };

/** The start page of instructors, teaching assistants and the facility manager. Each has its own. */
export default async function OverviewPage() {
  const me = await requireRole('instructor', 'teaching_assistant', 'facility_manager');
  if (me.role === 'facility_manager') return <FacilityHome />;
  return me.role === 'instructor' ? <InstructorHome /> : <TaHome />;
}
